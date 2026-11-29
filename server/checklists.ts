import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { normalizeChecklist } from "./checklist.js";
import { Checklist } from "./types.js";

/**
 * Checklist library: the checklists the app ships (Reonic's example, our short test checklist) plus the
 * checklists each person uploaded, saved so they can be picked again. Uploads are stored like saved
 * conversations: checklists/<user>/<name>.json locally, mirrored to gs://<bucket>/checklists/<user>/ on
 * Cloud Run. <user> is a hash of the signed-in email, so no address ends up in a path.
 */

export interface ChecklistEntry {
  /** "sample:<path under data/>" or "mine:<file>.json" */
  id: string;
  name: string;
  source: "reonic" | "test" | "mine";
  questions: number;
  photoSlots: number;
  sections: number;
  blocks: string[];
  createdAt?: string;
}

interface Saved {
  name: string;
  createdAt: string;
  raw: unknown;
}

const ROOT = path.resolve("checklists");
const BUCKET = process.env.STORAGE_BUCKET || "";
let storage: Storage | null = null;
const bucket = () => (BUCKET ? (storage ??= new Storage()).bucket(BUCKET) : null);
const userKey = (email: string) => (email ? crypto.createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 20) : "local");
const userDir = (email: string) => path.join(ROOT, userKey(email));
export const validChecklistFile = (n: unknown): n is string => typeof n === "string" && /^[\w-]{1,90}\.json$/.test(n);

export function summarize(c: Checklist) {
  const questions = c.items.filter((i) => ["Radio", "Checkbox", "Freetext"].includes(i.type)).length;
  const photoSlots = c.items.filter((i) => i.type === "Image").length;
  const sections = new Set(c.items.map((i) => `${i.block}|${i.segment}`)).size;
  const blocks = [...new Set(c.items.map((i) => i.block).filter(Boolean))];
  return { questions, photoSlots, sections, blocks };
}

/** Sections with their questions, for the library preview. */
export function preview(c: Checklist) {
  const out: { block: string; segment: string; items: { label: string; type: string }[] }[] = [];
  for (const it of c.items) {
    if (it.type === "Title" || it.type === "Description") continue;
    let s = out.at(-1);
    if (!s || s.block !== it.block || s.segment !== it.segment) out.push((s = { block: it.block, segment: it.segment, items: [] }));
    s.items.push({ label: it.label, type: it.type });
  }
  return out;
}

const pulled = new Set<string>();
async function pull(email: string) {
  const b = bucket();
  const key = userKey(email);
  if (!b || pulled.has(key)) return;
  pulled.add(key);
  const [files] = await b.getFiles({ prefix: `checklists/${key}/` });
  await fs.mkdir(userDir(email), { recursive: true });
  for (const f of files) {
    const name = f.name.split("/").pop()!;
    if (validChecklistFile(name)) await f.download({ destination: path.join(userDir(email), name) });
  }
}

export async function readSaved(email: string, file: string): Promise<Saved | null> {
  if (!validChecklistFile(file)) return null;
  await pull(email).catch(() => {});
  try {
    return JSON.parse(await fs.readFile(path.join(userDir(email), file), "utf8"));
  } catch {
    return null;
  }
}

export async function listSaved(email: string): Promise<ChecklistEntry[]> {
  await pull(email).catch((e) => console.warn("checklist pull failed:", e.message));
  const out: ChecklistEntry[] = [];
  for (const f of await fs.readdir(userDir(email)).catch(() => [] as string[])) {
    if (!validChecklistFile(f)) continue;
    try {
      const s = JSON.parse(await fs.readFile(path.join(userDir(email), f), "utf8")) as Saved;
      out.push({ id: `mine:${f}`, name: s.name, source: "mine", createdAt: s.createdAt, ...summarize(normalizeChecklist(s.raw, s.name)) });
    } catch {
      /* skip broken file */
    }
  }
  return out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

/** Validates and saves an uploaded checklist; throws with a readable message when it has no questions. */
export async function saveChecklist(email: string, name: string, raw: unknown): Promise<ChecklistEntry> {
  const display = String(name || "My checklist").replace(/\.json$/i, "").replace(/[^\p{L}\p{N} ._()-]/gu, "").trim().slice(0, 80) || "My checklist";
  const c = normalizeChecklist(raw, display);
  const sum = summarize(c);
  if (!sum.questions && !sum.photoSlots) throw new Error("No questions found. Use Reonic's checklist format (blocks → segments → items) or a list of items.");
  const dir = userDir(email);
  await fs.mkdir(dir, { recursive: true });
  const base = display.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 70) || "checklist";
  let file = `${base}.json`;
  for (let i = 2; await fs.stat(path.join(dir, file)).then(() => true, () => false); i++) file = `${base}-${i}.json`;
  const saved: Saved = { name: display, createdAt: new Date().toISOString(), raw };
  const full = path.join(dir, file);
  await fs.writeFile(full, JSON.stringify(saved));
  await bucket()
    ?.upload(full, { destination: `checklists/${userKey(email)}/${file}`, resumable: false })
    .catch((e) => console.warn("checklist upload failed:", e.message));
  return { id: `mine:${file}`, name: display, source: "mine", createdAt: saved.createdAt, ...sum };
}

export async function deleteSaved(email: string, file: string) {
  if (!validChecklistFile(file)) return;
  await fs.rm(path.join(userDir(email), file), { force: true });
  await bucket()
    ?.file(`checklists/${userKey(email)}/${file}`)
    .delete()
    .catch(() => {});
}
