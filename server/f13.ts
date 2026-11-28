import fs from "node:fs/promises";
import path from "node:path";
import { saveVisit, visitDir } from "./store.js";
import { Drawing, Photo, PhotoTriage, Visit } from "./types.js";

/**
 * F13 Espresso: turns a site-visit photo into a clean, labelled vector drawing.
 * The drawing's labels are real <text> elements, so the UI can highlight the risky parts
 * (wooden meter board, screw-in fuses, fibre-cement roof…) and link them to flags.
 */

const BASE = process.env.F13_BASE_URL || "https://ls-espresso-openai-yezmxbhcwq-ew.a.run.app/v1";
const key = () => process.env.F13_API_KEY || process.env.ESPRESSO_API_KEY || "";
export const f13Enabled = () => !!key();

const MAX_IMAGE = 5 * 1024 * 1024;
const OK_MIME = /^image\/(jpeg|png|webp)$/;

/* ---------- SVG hygiene: we inline the SVG to highlight labels, so strip anything active ---------- */

export function sanitizeSvg(svg: string): string {
  const start = svg.indexOf("<svg");
  const end = svg.lastIndexOf("</svg>");
  if (start < 0 || end < start) throw new Error("F13 did not return an SVG");
  return svg
    .slice(start, end + 6)
    .replace(/<script[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, "")
    .replace(/<\/?(script|foreignObject|iframe|object|embed|set|animate\w*)\b[^>]*>/gi, "")
    // "/" separates attributes like whitespace does (<svg/onload=…>)
    // Event handlers inside any tag, also right after a quote (<image href="#x"onerror=…>).
    .replace(/<[^>]+>/g, (tag) => tag.replace(/(^|[\s"'/])on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "$1 "))
    .replace(/[\s/](?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*'|(?![#"'])[^\s>]+)/gi, " ");
}

const labelsOf = (svg: string) =>
  [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
    .map((m) => m[1].replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim())
    .filter(Boolean);

/* Words that make a label worth a red marker even when the risk text words it differently. */
const DANGER = /\b(wood\w*|fuses?|fusing|asbestos|fib(re|er)\w*|corrugat\w*|cement|crack\w*|rust\w*|corro\w*|damag\w*|old|outdated|screw-in|ceramic|cloth|mou?ld\w*|leak\w*|brittle|pen|unfused)\b/i;
const STOP = new Set(["with", "from", "that", "this", "unit", "part", "side", "front", "back", "panel", "housing", "cover", "pipe", "cable", "electrical", "screw", "component", "terminal", "wire", "bracket", "clip"]);

/* F13 and Gemini name the same part differently: "breaker" in the drawing, "fuse" in the risk. */
const SYNONYMS: Record<string, string[]> = {
  breaker: ["fuse", "fusing"],
  fuse: ["fusing", "breaker"],
  board: ["wooden", "panel"],
  tile: ["tiles", "roof covering"],
  roof: ["fibre cement", "asbestos", "eternit"],
  sheet: ["corrugated", "fibre cement"],
  tank: ["cylinder", "storage"],
  boiler: ["heater", "burner"],
};

/**
 * A label is risky only when the part itself is the problem:
 *  (a) the label names a hazard ("wooden board", "fuse holder") and the risk talks about it, or
 *  (b) its head noun ("breaker" in "circuit breaker") is in a risk sentence that names a hazard, or
 *  (c) a synonym of the head noun is itself a hazard word in a risk ("roof" -> "asbestos").
 * "meter dial" stays clean even though the risk says "old meter cabinet".
 */
function riskyLabels(labels: string[], t?: PhotoTriage): { label: string; risk: string }[] {
  const risks = (t?.risks ?? []).map((r) => ({ r, low: r.toLowerCase() }));
  if (!risks.length) return [];
  const stem = (w: string) => w.replace(/(es|s)$/, "");
  const out: { label: string; risk: string }[] = [];
  for (const label of new Set(labels)) {
    const words = label.toLowerCase().split(/[^a-zäöüß-]+/).filter((w) => w.length > 2);
    const head = stem(words.at(-1) ?? "");
    if (!head || STOP.has(head)) continue;
    const terms = words.filter((w) => !STOP.has(w)).map(stem);
    const dangerSyn = (SYNONYMS[head] ?? []).filter((x) => DANGER.test(x));
    const hit = risks.find(
      ({ low }) =>
        (DANGER.test(label) && terms.some((w) => low.includes(w))) ||
        (low.includes(head) && DANGER.test(low)) ||
        dangerSyn.some((x) => low.includes(x)),
    );
    if (hit) out.push({ label, risk: hit.r });
  }
  return out;
}

/* ---------- the call ---------- */

async function callF13(photo: Photo, t?: PhotoTriage): Promise<string> {
  const buf = await fs.readFile(photo.path);
  if (buf.length > MAX_IMAGE) throw new Error("Photo is over 5 MB, F13 accepts up to 5 MB");
  if (!OK_MIME.test(photo.mimeType)) throw new Error(`F13 cannot read ${photo.mimeType} photos`);
  // A short hint of what the photo shows makes the labels better ("meter cabinet", not "box").
  const hint = t ? `${t.category.replace(/_/g, " ")}: ${t.description.split(/(?<=\.)\s/)[0]}`.slice(0, 400) : "part of a house, seen on a solar site visit";

  let lastErr: Error = new Error("F13 failed");
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "espresso",
        labels: true,
        language: process.env.F13_LANGUAGE || "en",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: hint },
              { type: "image_url", image_url: { url: `data:${photo.mimeType};base64,${buf.toString("base64")}` } },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(300_000),
    });
    const body = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; error?: { code?: string; message?: string } };
    if (res.ok && body.choices?.[0]?.message?.content) return body.choices[0].message.content;
    lastErr = new Error(`F13 ${res.status} ${body.error?.code ?? ""}: ${body.error?.message ?? res.statusText}`.trim());
    // 429 / 502 / 504 are worth another go, everything else is not.
    if (![429, 502, 504].includes(res.status)) break;
    const wait = Number(res.headers.get("retry-after") ?? 0) * 1000 || 1500 * (attempt + 1);
    await new Promise((r) => setTimeout(r, wait));
  }
  throw lastErr;
}

/* ---------- queue: F13 allows 2 requests per second per account; keep 2 in flight ---------- */

const MAX_IN_FLIGHT = 2;
let inFlight = 0;
let lastStart = 0;
const queue: (() => Promise<void>)[] = [];
const queued = new Set<string>();

function pump() {
  while (inFlight < MAX_IN_FLIGHT && queue.length) {
    const job = queue.shift()!;
    inFlight++;
    const delay = Math.max(0, lastStart + 600 - Date.now());
    lastStart = Date.now() + delay;
    setTimeout(() => job().finally(() => (inFlight--, pump())), delay);
  }
}

export const drawingPath = (v: Visit, file: string) => path.join(visitDir(v.id), "drawings", file + ".svg");

/** Queue a drawing for one photo, unless it is done, running, or F13 is not configured. */
export function queueDrawing(v: Visit, file: string, force = false) {
  if (!f13Enabled()) return;
  const photo = v.photos.find((p) => p.file === file);
  if (!photo) return;
  const drawings = (v.drawings ??= {});
  const id = `${v.id}/${file}`;
  if (queued.has(id)) return;
  // "pending" without a queued job is left over from a restart: draw it again instead of waiting forever.
  const stale = drawings[file]?.status === "pending";
  if (!force && drawings[file] && drawings[file].status !== "error" && !stale) return;
  queued.add(id);
  drawings[file] = { status: "pending" };
  queue.push(async () => {
    const t0 = Date.now();
    try {
      const svg = sanitizeSvg(await callF13(photo, v.triage[file]));
      await fs.mkdir(path.dirname(drawingPath(v, file)), { recursive: true });
      await fs.writeFile(drawingPath(v, file), svg);
      const labels = labelsOf(svg);
      drawings[file] = { status: "done", labels, risky: riskyLabels(labels, v.triage[file]), ms: Date.now() - t0 };
      console.log(`[${v.id}] f13: drew ${file} in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${labels.length} labels`);
    } catch (err) {
      drawings[file] = { status: "error", error: (err as Error).message };
      console.log(`[${v.id}] f13: ${file} failed: ${(err as Error).message}`);
    } finally {
      queued.delete(id);
      await saveVisit(v).catch(() => {});
    }
  });
  pump();
}

/** The drawing from disk, with its record restored if visit.json lost it, or null. Never calls F13. */
export async function cachedDrawing(v: Visit, file: string): Promise<(Drawing & { svg: string }) | null> {
  if (v.drawings?.[file]?.status === "pending" && queued.has(`${v.id}/${file}`)) return null;
  let svg: string;
  try {
    svg = await fs.readFile(drawingPath(v, file), "utf8");
  } catch {
    return null;
  }
  const drawings = (v.drawings ??= {});
  const d = drawings[file]?.status === "done" ? drawings[file] : (drawings[file] = { status: "done", labels: labelsOf(svg) });
  d.labels ??= labelsOf(svg);
  d.risky = riskyLabels(d.labels, v.triage[file]); // cheap; picks up new photo risks and matcher changes
  return { ...d, svg };
}

/** After photo triage: draw every photo that has no drawing yet, in the background. */
export async function queueAllDrawings(v: Visit) {
  for (const p of v.photos) if (!(await cachedDrawing(v, p.file))) queueDrawing(v, p.file);
}

/** Re-score the risky labels when triage changed (cheap, no F13 call). */
export function refreshRisky(v: Visit) {
  for (const [file, d] of Object.entries(v.drawings ?? {})) {
    if (d.status === "done" && d.labels) d.risky = riskyLabels(d.labels, v.triage[file]);
  }
}
