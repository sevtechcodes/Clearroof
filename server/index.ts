import "dotenv/config";
import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { normalizeChecklist } from "./checklist.js";
import { normalizeTranscript } from "./transcript.js";
import { getVisit, saveVisit, visitDir } from "./store.js";
import { runPipeline } from "./pipeline/run.js";
import { Photo, Visit } from "./types.js";
import { transcribe } from "./voice.js";

const app = express();
app.use(express.json({ limit: "5mb" }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 80 } });

/* ---------- sample data from the Reonic challenge folder ---------- */

const DATA_DIR = path.resolve("data");
const IMG_EXT = /\.(jpe?g|png|webp|heic)$/i;
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" };
const mimeOf = (f: string) => MIME[f.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

async function walk(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

async function samples() {
  const files = await walk(DATA_DIR);
  const rel = (p: string) => path.relative(DATA_DIR, p);
  return {
    checklists: files.filter((f) => /checklist/i.test(f) && f.endsWith(".json") && !/schema\.json$/.test(f)).map(rel),
    transcripts: files.filter((f) => /transcript/i.test(f) && /\.(json|txt|md)$/i.test(f)).map(rel),
    images: files.filter((f) => IMG_EXT.test(f)).map(rel),
    cases: files.filter((f) => /cases\/[^/]+\/expected\.json$/.test(rel(f))).map((f) => path.dirname(rel(f))),
  };
}

const safeData = (rel: string) => {
  const p = path.resolve(DATA_DIR, rel);
  if (!p.startsWith(DATA_DIR + path.sep)) throw new Error("Invalid path");
  return p;
};

app.get("/api/samples", async (_req, res) => res.json(await samples()));
app.get("/api/data/*splat", (req, res) => res.sendFile(safeData((req.params as any).splat.join?.("/") ?? (req.params as any).splat)));

/* ---------- visits ---------- */

const safeName = (n: string) => n.replace(/[^\w.\-]+/g, "_").slice(0, 120);

async function addPhotos(v: Visit, uploaded: Express.Multer.File[], sampleImages: string[]) {
  const dir = path.join(visitDir(v.id), "photos");
  await fs.mkdir(dir, { recursive: true });
  const existing = new Set(v.photos.map((p) => p.file));
  const added: Photo[] = [];
  for (const f of uploaded) {
    if (!IMG_EXT.test(f.originalname)) continue;
    let name = safeName(f.originalname);
    while (existing.has(name)) name = "x_" + name;
    await fs.writeFile(path.join(dir, name), f.buffer);
    added.push({ file: name, mimeType: f.mimetype || mimeOf(name), path: path.join(dir, name) });
    existing.add(name);
  }
  for (const rel of sampleImages) {
    const src = safeData(rel);
    const name = safeName(path.basename(rel));
    if (existing.has(name)) continue;
    await fs.copyFile(src, path.join(dir, name));
    added.push({ file: name, mimeType: mimeOf(name), path: path.join(dir, name) });
    existing.add(name);
  }
  v.photos.push(...added);
  return added;
}

const parseList = (x: unknown): string[] => {
  if (!x) return [];
  if (Array.isArray(x)) return x.map(String);
  try {
    const j = JSON.parse(String(x));
    return Array.isArray(j) ? j.map(String) : [String(x)];
  } catch {
    return [String(x)];
  }
};

/** Create a visit: checklist (sample path or uploaded JSON), transcript (sample path, text or file), photos. */
app.post("/api/visits", upload.fields([{ name: "photos" }, { name: "checklistFile", maxCount: 1 }, { name: "transcriptFile", maxCount: 1 }]), async (req, res) => {
  try {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const body = req.body as Record<string, string>;

    let checklistRaw: unknown;
    let checklistName = "checklist";
    if (files.checklistFile?.[0]) {
      checklistRaw = JSON.parse(files.checklistFile[0].buffer.toString("utf8"));
      checklistName = files.checklistFile[0].originalname;
    } else if (body.checklist) {
      checklistRaw = JSON.parse(await fs.readFile(safeData(body.checklist), "utf8"));
      checklistName = path.basename(body.checklist);
    } else return res.status(400).json({ error: "Choose a checklist." });

    let transcriptRaw = body.transcriptText ?? "";
    if (files.transcriptFile?.[0]) transcriptRaw = files.transcriptFile[0].buffer.toString("utf8");
    else if (body.transcript) transcriptRaw = await fs.readFile(safeData(body.transcript), "utf8");

    const checklist = normalizeChecklist(checklistRaw, checklistName);
    if (!checklist.items.length) return res.status(400).json({ error: "No checklist items found in that file." });

    const v: Visit = {
      id: new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-") + "-" + crypto.randomBytes(3).toString("hex"),
      createdAt: new Date().toISOString(),
      checklist,
      photos: [],
      transcript: normalizeTranscript(transcriptRaw),
      triage: {},
      claims: [],
      overrides: {},
      status: "idle",
      log: [],
    };
    await addPhotos(v, files.photos ?? [], parseList(body.sampleImages));
    await saveVisit(v);
    runPipeline(v); // async; client polls
    res.json({ id: v.id });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get("/api/visits/:id", async (req, res) => {
  const v = await getVisit(String(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  res.json({ ...v, photos: v.photos.map(({ file, mimeType }) => ({ file, mimeType })) });
});

app.get("/api/visits/:id/photos/:file", async (req, res) => {
  const v = await getVisit(String(req.params.id));
  const p = v?.photos.find((x) => x.file === req.params.file);
  if (!p) return res.status(404).end();
  res.sendFile(p.path);
});

/** Add photos to an existing visit: only the new photos are triaged, then re-fill. */
app.post("/api/visits/:id/photos", upload.array("photos"), async (req, res) => {
  const v = await getVisit(String(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  const added = await addPhotos(v, (req.files as Express.Multer.File[]) ?? [], parseList(req.body?.sampleImages));
  runPipeline(v, { reextract: false });
  res.json({ added: added.map((a) => a.file) });
});

/** Correct a field. Human value becomes ground truth; the cross-check re-runs around it. */
app.patch("/api/visits/:id/items/:itemId", async (req, res) => {
  const v = await getVisit(String(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  const { value, note, clear } = req.body ?? {};
  if (clear) delete v.overrides[String(req.params.itemId)];
  else v.overrides[String(req.params.itemId)] = { value, note };
  runPipeline(v, { reextract: false });
  res.json({ ok: true });
});

/** On-site voice note (Gradium STT): transcribe, append to the conversation, re-run. */
app.post("/api/visits/:id/voice", express.raw({ type: ["audio/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
  const v = await getVisit(String(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  try {
    const text = await transcribe(req.body as Buffer, String(req.headers["content-type"] ?? "audio/wav"), String(req.query.lang ?? "en"));
    if (!text) return res.status(422).json({ error: "No speech recognised. Try again a bit closer to the mic." });
    const index = (v.transcript.at(-1)?.index ?? -1) + 1;
    v.transcript.push({ index, speaker: "Consultant (voice note)", time: new Date().toTimeString().slice(0, 8), text });
    (v.voiceNotes ??= []).push({ at: new Date().toISOString(), text, segments: [index] });
    runPipeline(v, { reextract: true });
    res.json({ text, segment: index });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

app.get("/api/features", (_req, res) =>
  res.json({ voice: !!process.env.GRADIUM_API_KEY, research: !!process.env.TAVILY_API_KEY, model: process.env.GEMINI_MODEL || "gemini-4-neon" }),
);

/** Re-run everything from scratch (keeps overrides). */
app.post("/api/visits/:id/rerun", async (req, res) => {
  const v = await getVisit(String(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  v.triage = {};
  v.claims = [];
  runPipeline(v);
  res.json({ ok: true });
});

/* ---------- static frontend in production ---------- */
if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.resolve("dist")));
  app.get("/{*splat}", (_req, res) => res.sendFile(path.resolve("dist/index.html")));
}

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`ClearRoof API on http://localhost:${port} (model: ${process.env.GEMINI_MODEL || "gemini-4-neon"})`));
