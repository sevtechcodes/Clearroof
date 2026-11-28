import fs from "node:fs/promises";
import path from "node:path";
import { Storage } from "@google-cloud/storage";
import { Visit } from "./types.js";

/**
 * Visit persistence.
 *
 * Locally: one folder per visit in runs/<id>/ (visit.json + photos + anything else the pipeline writes).
 * On Cloud Run (STORAGE_BUCKET set): the same folder is mirrored to gs://<bucket>/runs/<id>/, because a
 * container's disk is wiped on restart. The local folder stays the working copy, so the pipeline code
 * does not care where it runs; a visit that is not on this container yet is restored from the bucket.
 */

export const RUNS_DIR = path.resolve("runs");
const visits = new Map<string, Visit>();

const BUCKET = process.env.STORAGE_BUCKET || "";
let storage: Storage | null = null;
const bucket = () => {
  if (!BUCKET) return null;
  storage ??= new Storage();
  return storage.bucket(BUCKET);
};

const validId = (id: string) => /^[\w-]{1,64}$/.test(id);

export const visitDir = (id: string) => {
  if (!validId(id)) throw new Error("Invalid visit id");
  return path.join(RUNS_DIR, id);
};

/* ---------- Cloud Storage mirror ---------- */

const uploaded = new Map<string, number>(); // object name -> size already uploaded

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else if (e.isFile() && !e.name.endsWith(".tmp")) out.push(p);
  }
  return out;
}

/** Upload every file of the visit folder that is new or changed (visit.json always). */
async function pushVisit(id: string) {
  const b = bucket();
  if (!b) return;
  const dir = visitDir(id);
  for (const file of await listFiles(dir)) {
    const rel = path.relative(RUNS_DIR, file).split(path.sep).join("/");
    const name = `runs/${rel}`;
    const { size } = await fs.stat(file);
    if (!name.endsWith("/visit.json") && uploaded.get(name) === size) continue;
    await b.upload(file, { destination: name, resumable: false, metadata: { cacheControl: "private, max-age=0" } });
    uploaded.set(name, size);
  }
}

/** Restore a visit folder from the bucket onto this container. */
async function pullVisit(id: string): Promise<boolean> {
  const b = bucket();
  if (!b) return false;
  const [files] = await b.getFiles({ prefix: `runs/${id}/` });
  if (!files.length) return false;
  for (const f of files) {
    const rel = f.name.slice("runs/".length);
    if (rel.split("/").some((seg) => !seg || seg === "." || seg === "..")) continue;
    const dest = path.join(RUNS_DIR, ...rel.split("/"));
    if (!dest.startsWith(RUNS_DIR + path.sep)) continue;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await f.download({ destination: dest });
    uploaded.set(f.name, Number(f.metadata.size ?? 0));
  }
  return true;
}

/**
 * Optional private sample data (e.g. Reonic's example checklist, transcripts and photos) kept in
 * gs://<bucket>/data/ and copied into data/ at startup. It is never part of the public repository or image.
 */
export async function syncSampleData(dataDir: string) {
  const b = bucket();
  if (!b) return 0;
  const [files] = await b.getFiles({ prefix: "data/" });
  let n = 0;
  for (const f of files) {
    const rel = f.name.slice("data/".length);
    if (!rel || rel.endsWith("/") || rel.split("/").some((seg) => !seg || seg === "." || seg === "..")) continue;
    const dest = path.join(dataDir, ...rel.split("/"));
    if (!dest.startsWith(dataDir + path.sep)) continue;
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await f.download({ destination: dest });
    n++;
  }
  return n;
}

/* ---------- ownership (who created a visit) ---------- */

const owners = new Map<string, string>();

/** Record the owner. In memory immediately (the browser polls the visit right away), then on disk + bucket. */
export async function setOwner(id: string, email: string) {
  owners.set(id, email);
  await fs.mkdir(visitDir(id), { recursive: true });
  await fs.writeFile(path.join(visitDir(id), "owner.txt"), email);
  await pushVisit(id);
}

export async function getOwner(id: string): Promise<string | null> {
  if (!validId(id)) return null;
  const known = owners.get(id);
  if (known) return known;
  const file = path.join(visitDir(id), "owner.txt");
  try {
    await fs.access(file);
  } catch {
    if (!(await pullVisit(id).catch(() => false))) return null;
  }
  try {
    const email = (await fs.readFile(file, "utf8")).trim();
    if (email) owners.set(id, email);
    return email || null;
  } catch {
    return null;
  }
}

/* ---------- visit list ("My visits") ---------- */

/** Small per-visit card data, written with every save so the list never loads whole visits. */
export interface VisitSummary {
  id: string;
  name?: string;
  createdAt: string;
  status: Visit["status"];
  checklist: string;
  photos: number;
  cover?: string;
  answered: number; // %
  open: number;
  critical: number;
}

function summarize(v: Visit): VisitSummary {
  const items = Object.values(v.result?.items ?? {}).filter((r) => r.status !== "skipped");
  const filled = items.filter((r) => r.status === "filled").length;
  return {
    id: v.id,
    name: v.name,
    createdAt: v.createdAt,
    status: v.status,
    checklist: v.checklist.name,
    photos: v.photos.length,
    cover: v.photos[0]?.file,
    answered: items.length ? Math.round((filled / items.length) * 100) : 0,
    open: items.filter((r) => r.status === "conflict" || r.status === "needs_human" || r.status === "missing").length,
    critical: (v.result?.flags ?? []).filter((f) => f.level === "high").length,
  };
}

/** Ids of all visits on this container and in the bucket. */
async function allVisitIds(): Promise<string[]> {
  const ids = new Set<string>();
  for (const e of await fs.readdir(RUNS_DIR, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && validId(e.name)) ids.add(e.name);
  const b = bucket();
  if (b) {
    const [, , api] = await b.getFiles({ prefix: "runs/", delimiter: "/", autoPaginate: false, maxResults: 1000 });
    for (const p of ((api as { prefixes?: string[] } | undefined)?.prefixes ?? [])) {
      const id = p.slice("runs/".length).replace(/\/$/, "");
      if (validId(id)) ids.add(id);
    }
  }
  return [...ids];
}

async function readSummary(id: string): Promise<VisitSummary | null> {
  const local = path.join(visitDir(id), "summary.json");
  try {
    return JSON.parse(await fs.readFile(local, "utf8"));
  } catch {
    const b = bucket();
    if (!b) return null;
    try {
      const [buf] = await b.file(`runs/${id}/summary.json`).download();
      await fs.mkdir(visitDir(id), { recursive: true });
      await fs.writeFile(local, buf);
      return JSON.parse(buf.toString("utf8"));
    } catch {
      return null;
    }
  }
}

/** Visits of one person (or all, when sign-in is off), newest first. */
export async function listVisits(owner: string | null): Promise<VisitSummary[]> {
  const out: VisitSummary[] = [];
  for (const id of await allVisitIds()) {
    if (owner !== null && (await getOwner(id).catch(() => null)) !== owner) continue;
    // Older visits have no summary.json yet: build it from the visit itself.
    const s = visits.has(id) ? summarize(visits.get(id)!) : (await readSummary(id)) ?? (await getVisit(id).then((v) => (v ? summarize(v) : null)));
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/* ---------- public API ---------- */

export async function saveVisit(v: Visit) {
  visits.set(v.id, v);
  await fs.mkdir(visitDir(v.id), { recursive: true });
  // Write to a temp file and rename: a crash mid-write can never leave a half-written visit.json.
  const file = path.join(visitDir(v.id), "visit.json");
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(v, null, 2));
  await fs.rename(tmp, file);
  await fs.writeFile(path.join(visitDir(v.id), "summary.json"), JSON.stringify(summarize(v)));
  await pushVisit(v.id).catch((err) => console.error(`[${v.id}] Cloud Storage upload failed:`, (err as Error).message));
}

export async function getVisit(id: string): Promise<Visit | undefined> {
  if (visits.has(id)) return visits.get(id);
  if (!validId(id)) return undefined;
  const file = path.join(visitDir(id), "visit.json");
  try {
    await fs.access(file);
  } catch {
    const restored = await pullVisit(id).catch(() => false);
    if (!restored) return undefined;
  }
  try {
    const v = JSON.parse(await fs.readFile(file, "utf8")) as Visit;
    // Photo paths point at this container's runs/ folder, whatever machine wrote them.
    for (const p of v.photos) p.path = path.join(visitDir(id), "photos", path.basename(p.path));
    if (v.status === "running") v.status = "idle";
    visits.set(id, v);
    return v;
  } catch {
    return undefined;
  }
}
