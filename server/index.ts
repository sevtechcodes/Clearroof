import "./env.js";
import express from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { normalizeChecklist } from "./checklist.js";
import { normalizeTranscript } from "./transcript.js";
import { getVisit, listVisits, saveVisit, syncSampleData, visitDir } from "./store.js";
import { authEnabled, authRouter, requireAuth, userOf, visitOwnership } from "./auth.js";
import { conversationText, deleteConversation, listConversations, readConversation, saveConversation, validName } from "./conversations.js";
import { runPipeline } from "./pipeline/run.js";
import { Photo, Visit } from "./types.js";
import { speak, transcribe } from "./voice.js";
import { askText, briefing } from "./briefing.js";
import { parseEmail } from "./email.js";
import { ChecklistEntry, deleteSaved, listSaved, preview, readSaved, saveChecklist, summarize, validChecklistFile } from "./checklists.js";
import { dropLiveSession, LIVE_SPEAKER, liveAppend, liveCheck, liveSession, liveState, validSession } from "./live.js";
import { cachedDrawing, f13Enabled, queueAllDrawings, queueDrawing } from "./f13.js";

const app = express();
app.disable("x-powered-by");
// Behind Cloud Run's proxy: rate limits must see the visitor's IP, not the proxy's.
app.set("trust proxy", 1);
// "/API/samples" must not reach "/api/samples" (the guards in auth.ts compare lower-case too).
app.set("case sensitive routing", true);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // Google Sign-In (Google Identity Services) loads its script, button iframe and styles from accounts.google.com.
        scriptSrc: ["'self'", "https://accounts.google.com/gsi/client"],
        frameSrc: ["https://accounts.google.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com/gsi/style"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'", "https://accounts.google.com/gsi/"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
  }),
);
app.use(express.json({ limit: "1mb" }));
// Sign in with Google (active when GOOGLE_CLIENT_ID is set): every /api route needs a session,
// and each visit is only visible to the person who created it.
app.use(authRouter);
app.use(requireAuth);
app.use(visitOwnership);
// Endpoints that trigger paid AI calls (Gemini / Gradium / Tavily) are rate limited per IP.
const aiLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false });
// A manual F13 retry (?retry=1) is a paid call: limited like the AI endpoints. Normal polling is not.
// Live check: one short recording every few seconds while the consultant talks.
const liveLimiter = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: "draft-7", legacyHeaders: false });
const drawRetryLimiter = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });
const retryGuard = (req: express.Request, res: express.Response, next: express.NextFunction) =>
  req.query.retry === "1" ? drawRetryLimiter(req, res, next) : next();
app.use("/api", rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: "draft-7", legacyHeaders: false }));
// Photos are shrunk in the browser (~0.5 MB each). Cloud Run caps a request at 32 MB, so we refuse
// bigger batches early with a clear message instead of an opaque proxy error.
const MAX_REQUEST = 30 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 40 } });
const sizeGuard = (req: express.Request, res: express.Response, next: express.NextFunction) =>
  Number(req.headers["content-length"] ?? 0) > MAX_REQUEST
    ? res.status(413).json({ error: "Too much at once (max 30 MB). Add the photos in smaller batches with “Add photo”." })
    : next();

/* ---------- sample data from the Reonic challenge folder ---------- */

const DATA_DIR = path.resolve("data");
// HEIC is not listed: browsers cannot display it. The UI converts photos to JPEG before upload where it can.
const IMG_EXT = /\.(jpe?g|png|webp)$/i;
const MIME: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp" };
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

/**
 * A single path segment we are willing to serve: letters, digits, "_", "-", "." only,
 * never "..", never a slash. Returns null for anything else.
 */
const safeSegment = (raw: unknown): string | null => {
  const s = String(raw ?? "");
  if (!/^[\w][\w.-]{0,127}$/.test(s) || s.includes("..")) return null;
  return path.basename(s);
};

/** Resolve a path inside data/ from untrusted input: every segment is validated, result must stay inside data/. */
const safeData = (rel: string) => {
  const parts = String(rel).split("/").map(safeSegment);
  if (!parts.length || parts.some((x) => x === null)) throw new Error("Invalid path");
  const p = path.join(DATA_DIR, ...(parts as string[]));
  if (!p.startsWith(DATA_DIR + path.sep)) throw new Error("Invalid path");
  return p;
};

app.get("/api/samples", async (_req, res) => res.json(await samples()));
/* ---------- checklist library ---------- */

/** The app's own checklists, one entry per distinct file content (copies in every test case are listed once). */
async function sampleChecklists(): Promise<(ChecklistEntry & { file: string })[]> {
  const files = (await samples()).checklists.sort((a, b) => Number(/^reonic\/checklist\//.test(b)) - Number(/^reonic\/checklist\//.test(a)));
  const seen = new Set<string>();
  const out: (ChecklistEntry & { file: string })[] = [];
  for (const file of files) {
    try {
      const text = await fs.readFile(safeData(file), "utf8");
      const hash = crypto.createHash("sha1").update(text).digest("hex");
      if (seen.has(hash)) continue;
      seen.add(hash);
      const reonic = file.startsWith("reonic/");
      const name = reonic ? "Reonic example checklist" : /^cases\//.test(file) ? "ClearRoof test checklist (short)" : path.basename(file, ".json");
      out.push({ id: `sample:${file}`, file, name, source: reonic ? "reonic" : "test", ...summarize(normalizeChecklist(JSON.parse(text), name)) });
    } catch {
      /* skip unreadable sample */
    }
  }
  return out;
}

app.get("/api/checklists", async (req, res) => {
  const [samplesList, mine] = await Promise.all([sampleChecklists(), listSaved(userOf(req))]);
  res.json([...samplesList.map(({ file: _f, ...e }) => e), ...mine]);
});

/** Sections and questions of one checklist, for the library preview. */
app.get("/api/checklists/preview", async (req, res) => {
  const id = String(req.query.id ?? "");
  let raw: unknown, name = "checklist";
  if (id.startsWith("sample:")) {
    const s = (await sampleChecklists()).find((x) => x.id === id);
    if (!s) return res.status(404).json({ error: "Not found" });
    raw = JSON.parse(await fs.readFile(safeData(s.file), "utf8"));
    name = s.name;
  } else if (id.startsWith("mine:")) {
    const saved = await readSaved(userOf(req), id.slice(5));
    if (!saved) return res.status(404).json({ error: "Not found" });
    raw = saved.raw;
    name = saved.name;
  } else return res.status(400).json({ error: "Invalid id" });
  const c = normalizeChecklist(raw, name);
  res.json({ id, name, ...summarize(c), sections: preview(c) });
});

/** Upload a checklist (JSON text) into the person's library. */
app.post("/api/checklists", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text : "";
  if (!text.trim()) return res.status(400).json({ error: "The file is empty." });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return res.status(400).json({ error: "This is not a JSON file. Upload the checklist as .json." });
  }
  try {
    res.json(await saveChecklist(userOf(req), String(req.body?.name ?? ""), raw));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/checklists/:file", async (req, res) => {
  if (!validChecklistFile(req.params.file)) return res.status(400).json({ error: "Invalid name" });
  await deleteSaved(userOf(req), req.params.file);
  res.json({ ok: true });
});

app.get("/api/data/*splat", (req, res) => {
  const splat = (req.params as { splat: string[] | string }).splat;
  const parts = (Array.isArray(splat) ? splat : String(splat).split("/")).map(safeSegment);
  if (!parts.length || parts.some((x) => x === null)) return res.status(400).end();
  const rel = (parts as string[]).join("/");
  if (!IMG_EXT.test(rel)) return res.status(404).end();
  res.sendFile(rel, { root: DATA_DIR, dotfiles: "deny" });
});

/* ---------- visits ---------- */

/** Visit ids are generated by us: "2026-11-28-16-41-bc6891". Anything else is rejected before touching the disk. */
const visitId = (raw: unknown) => {
  const id = String(raw ?? "");
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{2}-[0-9]{2}-[a-f0-9]{6}$/.test(id) ? id : "invalid";
};

const safeName = (n: string) => n.replace(/[^\w.\-]+/g, "_").slice(0, 120);

async function addPhotos(v: Visit, uploaded: Express.Multer.File[], sampleImages: string[]) {
  const dir = path.join(visitDir(v.id), "photos");
  await fs.mkdir(dir, { recursive: true });
  const existing = new Set(v.photos.map((p) => p.file));
  const added: Photo[] = [];
  for (const f of uploaded) {
    if (!IMG_EXT.test(f.originalname)) continue;
    // Always a servable name: "<nn>_<slug>.<ext>" (starts with a digit, short, no dots or dashes up front).
    const ext = (f.originalname.match(IMG_EXT)?.[0] ?? ".jpg").toLowerCase();
    const slug = safeName(f.originalname.replace(IMG_EXT, "")).replace(/^[^A-Za-z0-9]+/, "").replace(/\./g, "_").slice(0, 48) || "photo";
    let n = v.photos.length + added.length + 1;
    let name = `${String(n).padStart(2, "0")}_${slug}${ext}`;
    while (existing.has(name)) name = `${String(++n).padStart(2, "0")}_${slug}${ext}`;
    await fs.writeFile(path.join(dir, name), f.buffer);
    added.push({ file: name, mimeType: f.mimetype || mimeOf(name), path: path.join(dir, name) });
    existing.add(name);
  }
  const offered = sampleImages.length ? new Set((await samples()).images) : new Set<string>();
  for (const rel of sampleImages) {
    if (!offered.has(rel)) continue; // only photos from the app's own library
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

/** Visit name from user input: plain text, one line, max 120 characters. */
const cleanName = (raw: unknown): string | undefined => {
  const n = String(raw ?? "").replace(/[\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return n || undefined;
};

/** My visits: newest first. With sign-in on, only the signed-in person's visits. */
app.get("/api/visits", async (req, res) => {
  res.json(await listVisits(authEnabled() ? userOf(req) : null));
});

/** Rename a visit (customer / address). Ownership is enforced by visitOwnership. */
app.patch("/api/visits/:id", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  v.name = cleanName(req.body?.name);
  await saveVisit(v);
  res.json({ ok: true, name: v.name ?? null });
});

/** Create a visit: checklist (sample path or uploaded JSON), transcript (sample path, text or file), photos. */
app.post("/api/visits", aiLimiter, sizeGuard, upload.fields([{ name: "photos" }, { name: "checklistFile", maxCount: 1 }, { name: "transcriptFile", maxCount: 1 }]), async (req, res) => {
  try {
    const files = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
    const body = req.body as Record<string, string>;

    let checklistRaw: unknown;
    let checklistName = "checklist";
    if (files.checklistFile?.[0]) {
      checklistRaw = JSON.parse(files.checklistFile[0].buffer.toString("utf8"));
      checklistName = files.checklistFile[0].originalname;
    } else if (body.checklist?.startsWith("mine:")) {
      const saved = await readSaved(userOf(req), body.checklist.slice(5));
      if (!saved) return res.status(400).json({ error: "That saved checklist was not found." });
      checklistRaw = saved.raw;
      checklistName = saved.name;
    } else if (body.checklist) {
      // Only checklists the app offers (not arbitrary files under data/, e.g. test answers).
      if (!(await samples()).checklists.includes(body.checklist)) return res.status(400).json({ error: "Unknown checklist." });
      checklistRaw = JSON.parse(await fs.readFile(safeData(body.checklist), "utf8"));
      checklistName = path.basename(body.checklist);
    } else return res.status(400).json({ error: "Choose a checklist." });

    let transcriptRaw = body.transcriptText ?? "";
    if (files.transcriptFile?.[0]) transcriptRaw = files.transcriptFile[0].buffer.toString("utf8");
    else if (body.conversation) {
      const c = validName(body.conversation) ? await readConversation(userOf(req), body.conversation) : null;
      if (!c) return res.status(400).json({ error: "That saved conversation was not found." });
      transcriptRaw = conversationText(c);
    } else if (body.transcript) {
      if (!(await samples()).transcripts.includes(body.transcript)) return res.status(400).json({ error: "Unknown sample conversation." });
      transcriptRaw = await fs.readFile(safeData(body.transcript), "utf8");
    }

    const checklist = normalizeChecklist(checklistRaw, checklistName);
    if (!checklist.items.length) return res.status(400).json({ error: "No checklist items found in that file." });

    const v: Visit = {
      id: new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-") + "-" + crypto.randomBytes(3).toString("hex"),
      name: cleanName(body.name),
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

/** The checklist state an approval refers to: every answer, its status and the open findings. */
function fingerprint(v: Visit): string {
  const items = Object.entries(v.result?.items ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => [k, r.status, r.value]);
  return crypto.createHash("sha256").update(JSON.stringify([items, (v.result?.flags ?? []).map((f) => f.text)])).digest("hex").slice(0, 16);
}
const approvalState = (v: Visit) => {
  const now = v.result ? fingerprint(v) : "";
  return (v.approvals ?? []).map(({ role, name, at, fingerprint: fp }) => ({ role, name, at, valid: fp === now }));
};

app.get("/api/visits/:id", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  // Visits analysed before F13 was set up have no drawings yet: draw them in the background now,
  // so a photo's drawing is usually ready by the time someone opens it.
  if (f13Enabled() && v.result && v.status !== "running" && v.photos.some((p) => !v.drawings?.[p.file])) void queueAllDrawings(v);
  const { approvals: _a, ...rest } = v;
  res.json({ ...rest, approvals: approvalState(v), photos: v.photos.map(({ file, mimeType }) => ({ file, mimeType })) });
});

/** Final review: the consultant or the planner approves the report as it is now. Any later change voids it. */
app.post("/api/visits/:id/approve", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (!v.result || v.status === "running") return res.status(409).json({ error: "Wait until the checklist is up to date." });
  const role = req.body?.role;
  if (role !== "consultant" && role !== "planner") return res.status(400).json({ error: "Invalid role" });
  const name = String(req.body?.name ?? "").replace(/[^\p{L}\p{N} .,'-]/gu, "").trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: "Please enter your name." });
  v.approvals = [...(v.approvals ?? []).filter((a) => a.role !== role), { role, name, account: userOf(req) || undefined, at: new Date().toISOString(), fingerprint: fingerprint(v) }];
  await saveVisit(v);
  res.json({ approvals: approvalState(v) });
});

app.delete("/api/visits/:id/approve/:role", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  v.approvals = (v.approvals ?? []).filter((a) => a.role !== req.params.role);
  await saveVisit(v);
  res.json({ approvals: approvalState(v) });
});

app.get("/api/visits/:id/photos/:file", async (req, res) => {
  const file = safeSegment(req.params.file);
  if (!file) return res.status(400).end();
  const v = await getVisit(visitId(req.params.id));
  if (!v || !v.photos.some((x) => x.file === file)) return res.status(404).end();
  res.sendFile(file, { root: path.join(visitDir(v.id), "photos"), dotfiles: "deny" });
});

/** Add photos to an existing visit: only the new photos are triaged, then re-fill. */
app.post("/api/visits/:id/photos", aiLimiter, sizeGuard, upload.array("photos"), async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  const added = await addPhotos(v, (req.files as Express.Multer.File[]) ?? [], parseList(req.body?.sampleImages));
  runPipeline(v, { reextract: false });
  res.json({ added: added.map((a) => a.file) });
});

/** Correct a field. Human value becomes ground truth; the cross-check re-runs around it. */
app.patch("/api/visits/:id/items/:itemId", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  const itemId = String(req.params.itemId);
  // Only real checklist item ids are accepted (blocks "__proto__" & co.).
  if (!v.checklist.items.some((i) => i.id === itemId && i.type !== "Title" && i.type !== "Description"))
    return res.status(400).json({ error: "Unknown checklist item" });
  const { value, note, clear } = req.body ?? {};
  if (note !== undefined && typeof note !== "string") return res.status(400).json({ error: "Invalid note" });
  if (clear) delete v.overrides[itemId];
  else v.overrides[itemId] = { value, note };
  runPipeline(v, { reextract: false });
  res.json({ ok: true });
});

/* ---------- saved conversations (per person, shown in the Conversation dropdown) ---------- */

app.get("/api/conversations", async (req, res) => res.json(await listConversations(userOf(req))));

/** Save pasted text as a conversation JSON. */
app.post("/api/conversations", async (req, res) => {
  const { name, text } = (req.body ?? {}) as { name?: string; text?: string };
  if (typeof text !== "string" || !text.trim()) return res.status(400).json({ error: "Nothing to save: the conversation is empty." });
  if (text.length > 500_000) return res.status(413).json({ error: "That conversation is too long to save." });
  try {
    res.json(await saveConversation(userOf(req), { name: String(name || "pasted-conversation"), source: "paste", text }));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/conversations/:name", async (req, res) => {
  if (!validName(req.params.name)) return res.status(400).json({ error: "Invalid name" });
  await deleteConversation(userOf(req), req.params.name);
  res.json({ ok: true });
});

/**
 * Speech-to-text for the new-visit form: a browser recording or an uploaded audio/video file (sent as WAV).
 * The text is saved as a conversation named after the media file, e.g. interview.m4a -> interview.json.
 */
app.post("/api/transcribe", aiLimiter, express.raw({ type: ["audio/*", "application/octet-stream"], limit: "60mb" }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "No audio received" });
  const media = String(req.query.name ?? "recording").slice(0, 200);
  const source = req.query.source === "upload" ? "upload" : "recording";
  try {
    const text = await transcribe(req.body, String(req.headers["content-type"] ?? "audio/wav"), String(req.query.lang ?? "en"), 300_000);
    if (!text) return res.status(422).json({ error: "No speech recognised in that recording." });
    const conversation = await saveConversation(userOf(req), { name: media, source, media, text: `Speaker: ${text}` });
    res.json({ text, conversation });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

/** On-site voice note (Gradium STT): transcribe, append to the conversation, re-run. */
/**
 * Gradium "talks back": the open points of a visit (or of some of its items, e.g. one zone),
 * read aloud as WAV. The text is composed by the server from the visit's results, never sent by
 * the client, so the paid voice API cannot be used for arbitrary text.
 */
app.post("/api/visits/:id/speak", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (!v.result) return res.status(409).json({ error: "The checklist is not filled yet." });
  if (!process.env.GRADIUM_API_KEY) return res.status(503).json({ error: "Voice is not configured." });
  const known = new Set(v.checklist.items.map((i) => i.id));
  const ids = Array.isArray(req.body?.itemIds) ? req.body.itemIds.filter((x: unknown) => typeof x === "string" && known.has(x)).slice(0, 200) : undefined;
  // mode "ask": one open question (voice interview); otherwise the briefing of what is still open.
  const text =
    req.body?.mode === "ask" && ids?.length === 1
      ? askText(v, ids[0], Number(req.body?.n) || undefined, Number(req.body?.total) || undefined)
      : briefing(v, ids);
  if (!text) return res.status(400).json({ error: "Nothing to read." });
  try {
    const wav = await speak(text);
    res.setHeader("Content-Type", "audio/wav");
    res.setHeader("X-Briefing-Text", encodeURIComponent(text).slice(0, 4000));
    res.send(wav);
  } catch (err) {
    console.error(`[${v.id}] speak failed:`, (err as Error).message);
    res.status(502).json({ error: "Could not create the audio. Try again." });
  }
});

/** Voice interview, step 1: transcribe one spoken answer (nothing is stored yet). */
app.post("/api/visits/:id/listen", aiLimiter, express.raw({ type: ["audio/*", "application/octet-stream"], limit: "10mb" }), async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "No audio received" });
  try {
    const text = await transcribe(req.body, String(req.headers["content-type"] ?? "audio/wav"), String(req.query.lang ?? "en"));
    if (!text) return res.status(422).json({ error: "No speech recognised. Try again a bit closer to the mic." });
    res.json({ text });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

/**
 * Voice interview, step 2: the answers become part of the conversation ("ClearRoof asked" /
 * "Homeowner (voice answer)"), so the checklist fills them with the spoken words as evidence.
 */
app.post("/api/visits/:id/interview", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "The checklist is being updated. Try again when it is done." });
  const list = Array.isArray(req.body?.answers) ? req.body.answers.slice(0, 30) : [];
  const known = new Map(v.checklist.items.map((i) => [i.id, i]));
  let index = v.transcript.reduce((m, s) => Math.max(m, s.index), -1) + 1;
  const time = new Date().toTimeString().slice(0, 8);
  let added = 0;
  for (const a of list) {
    const item = known.get(String(a?.itemId ?? ""));
    const text = String(a?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
    if (!item || !text) continue;
    const q = askText(v, item.id) ?? item.label;
    v.transcript.push({ index: index++, speaker: "Consultant (ClearRoof asked)", time, text: q });
    v.transcript.push({ index: index++, speaker: "Homeowner (voice answer)", time, text });
    added++;
  }
  if (!added) return res.status(400).json({ error: "No answers to save." });
  runPipeline(v, { reextract: true });
  res.json({ ok: true, added });
});

/**
 * Emails as a source: a pasted email or .eml file becomes conversation lines ("Email from …").
 * Answers from it need a verbatim quote from the email, like any other conversation line.
 */
app.post("/api/visits/:id/email", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "The checklist is being updated. Try again when it is done." });
  const raw = typeof req.body?.text === "string" ? req.body.text.slice(0, 200_000) : "";
  const mail = parseEmail(raw);
  if (!mail.paragraphs.length) return res.status(400).json({ error: "No email text found." });
  const who = String(req.body?.from ?? "").trim() || mail.from;
  const speaker = `Email from ${who ? who.replace(/[^\p{L}\p{N} .,'@-]/gu, "").slice(0, 60) : "the homeowner"}`;
  let index = v.transcript.reduce((m, x) => Math.max(m, x.index), -1) + 1;
  const time = new Date().toTimeString().slice(0, 8);
  if (mail.subject) v.transcript.push({ index: index++, speaker, time, text: `Subject: ${mail.subject.slice(0, 300)}` });
  for (const p of mail.paragraphs) v.transcript.push({ index: index++, speaker, time, text: p });
  runPipeline(v, { reextract: true });
  res.json({ ok: true, lines: mail.paragraphs.length + (mail.subject ? 1 : 0), from: who ?? null, subject: mail.subject ?? null });
});

/** Live check, step 1: one short recording → transcribed → checked against the checklist in the background. */
app.post("/api/visits/:id/live/:session/audio", liveLimiter, express.raw({ type: ["audio/*", "application/octet-stream"], limit: "5mb" }), async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (!v.result) return res.status(409).json({ error: "The checklist is not filled yet." });
  if (!process.env.GRADIUM_API_KEY) return res.status(503).json({ error: "Voice is not configured." });
  const sid = String(req.params.session);
  if (!validSession(sid)) return res.status(400).json({ error: "Invalid session" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "No audio received." });
  const s = liveSession(v.id, sid, true)!;
  try {
    const text = await transcribe(req.body, "audio/wav", "en");
    if (text && text.length > 1 && !liveAppend(s, text.slice(0, 2000))) return res.status(413).json({ error: "The live check is full. Add it to the visit and start a new one." });
    if (text) void liveCheck(v, s);
    res.json({ text, ...liveState(s) });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

/** Live check: current transcript and checked suggestions (polled by the browser). */
app.get("/api/visits/:id/live/:session", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  const s = liveSession(v.id, String(req.params.session));
  if (!s) return res.json({ segments: [], suggestions: [], checking: false, checkedUpTo: 0 });
  res.json(liveState(s));
});

/** Live check, last step: the spoken lines join the conversation and the full pipeline validates them. */
app.post("/api/visits/:id/live/:session/commit", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "The checklist is being updated. Try again when it is done." });
  const sid = String(req.params.session);
  const s = validSession(sid) ? liveSession(v.id, sid) : undefined;
  if (!s?.segs.length) return res.status(400).json({ error: "Nothing was recorded." });
  let index = v.transcript.reduce((m, x) => Math.max(m, x.index), -1) + 1;
  const time = new Date().toTimeString().slice(0, 8);
  for (const seg of s.segs) v.transcript.push({ index: index++, speaker: LIVE_SPEAKER, time, text: seg.text });
  const added = s.segs.length;
  dropLiveSession(v.id, sid);
  runPipeline(v, { reextract: true });
  res.json({ ok: true, added });
});

app.delete("/api/visits/:id/live/:session", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  dropLiveSession(v.id, String(req.params.session));
  res.json({ ok: true });
});

app.post("/api/visits/:id/voice", aiLimiter, express.raw({ type: ["audio/*", "application/octet-stream"], limit: "25mb" }), async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "Pipeline is running" });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "No audio received." });
  try {
    const text = await transcribe(req.body as Buffer, String(req.headers["content-type"] ?? "audio/wav"), String(req.query.lang ?? "en"));
    if (!text) return res.status(422).json({ error: "No speech recognised. Try again a bit closer to the mic." });
    const index = v.transcript.reduce((m, s) => Math.max(m, s.index), -1) + 1;
    v.transcript.push({ index, speaker: "Consultant (voice note)", time: new Date().toTimeString().slice(0, 8), text });
    (v.voiceNotes ??= []).push({ at: new Date().toISOString(), text, segments: [index] });
    runPipeline(v, { reextract: true });
    res.json({ text, segment: index });
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
});

/** F13 drawing of a photo: the sanitised SVG when ready, else its status (and it gets queued). */
app.get("/api/visits/:id/drawings/:file", retryGuard, async (req, res) => {
  const file = safeSegment(req.params.file);
  if (!file) return res.status(400).end();
  const v = await getVisit(visitId(req.params.id));
  if (!v || !v.photos.some((x) => x.file === file)) return res.status(404).json({ error: "Not found" });
  // A drawing on disk is served even without a key (keys expire after 48 h; the demo must not).
  const cached = await cachedDrawing(v, file);
  if (cached && req.query.retry !== "1") return res.json(cached);
  if (!f13Enabled()) return res.status(503).json({ error: "F13 is not configured (F13_API_KEY)." });
  const d = v.drawings?.[file];
  // First look queues it; a failed drawing is only retried when the user asks (?retry=1).
  if (!d || d.status === "done" || req.query.retry === "1") queueDrawing(v, file, true);
  res.json(v.drawings?.[file] ?? { status: "pending" });
});

app.get("/api/features", (_req, res) =>
  res.json({ f13: f13Enabled(), voice: !!process.env.GRADIUM_API_KEY, research: !!process.env.TAVILY_API_KEY, model: process.env.GEMINI_MODEL || "gemini-4-neon" }),
);

/** Re-run everything from scratch (keeps overrides). */
app.post("/api/visits/:id/rerun", aiLimiter, async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  if (!v) return res.status(404).json({ error: "Not found" });
  if (v.status === "running") return res.status(409).json({ error: "The checklist is being updated. Try again when it is done." });
  v.triage = {};
  v.claims = [];
  runPipeline(v);
  res.json({ ok: true });
});

/* ---------- static frontend in production ---------- */
if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.resolve("dist")));
  app.get("/{*splat}", (_req, res) => res.sendFile("index.html", { root: path.resolve("dist") }));
}

// Private sample data (e.g. Reonic's) lives in Cloud Storage, never in the repo or the image.
syncSampleData(DATA_DIR).then(
  (n) => n && console.log(`Synced ${n} private sample files from Cloud Storage`),
  (err) => console.error("Sample data sync failed:", (err as Error).message),
);

const port = Number(process.env.PORT ?? 8787);
// Fail closed: a production server never starts without sign-in (a missing GOOGLE_CLIENT_ID would open every route).
if (process.env.NODE_ENV === "production" && !authEnabled() && process.env.ALLOW_OPEN_ACCESS !== "1") {
  console.error("Refusing to start: GOOGLE_CLIENT_ID is not set in production, so there would be no login. Set it, or ALLOW_OPEN_ACCESS=1 on purpose.");
  process.exit(1);
}
app.listen(port, () => console.log(`ClearRoof API on http://localhost:${port} (model: ${process.env.GEMINI_MODEL || "gemini-4-neon"})`));
