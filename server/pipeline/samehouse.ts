import crypto from "node:crypto";
import { generateJson, imagePart } from "../gemini.js";
import { Flag, Visit } from "../types.js";

/**
 * Same-house check: do the outside photos of a visit show the same building?
 * A photo from another house (wrong folder, a neighbour's roof, an old visit) would quietly lead to a
 * wrong plan. One vision call compares the exterior photos side by side; a mismatch is only reported when
 * the model is confident and names concrete, visible differences. Cached per set of photos.
 */
export interface SameHouseResult {
  key: string;
  checked: string[];
  mismatches: { files: string[]; differsFrom: string[]; reason: string; confidence: number }[];
}

const EXTERIOR = /roof|exterior|facade|front|garden|heat_pump_location|outdoor|street|house_view/i;
const MAX_PHOTOS = 10;
const MIN_CONFIDENCE = 0.7;

const SYSTEM = `You check whether site-visit photos of a home show the SAME building.
Compare only visible, stable features: number of floors, roof shape and pitch, roof covering and its colour,
facade material and colour, window layout, dormers, chimneys, balconies, attached garage or extensions, and clearly
visible surroundings. Ignore lighting, weather, season, camera angle, zoom, and parts that are not visible in both photos.
A close-up (e.g. only roof tiles) can only conflict through clearly different material or colour.
Report a photo as showing a different building ONLY if you are confident and can name at least two concrete, visible
differences. When unsure, treat the photos as the same building.
Return JSON: { "mismatches": [ { "photos": [<photo numbers that show another building>], "differsFrom": [<photo numbers of the main building>], "reason": "<the visible differences, short>", "confidence": 0.0-1.0 } ] }
Return { "mismatches": [] } when all photos plausibly show one building.`;

export async function checkSameHouse(v: Visit): Promise<SameHouseResult | undefined> {
  const photos = v.photos
    .map((p, i) => ({ ...p, n: i + 1, t: v.triage[p.file] }))
    .filter((p) => p.t && p.t.category !== "error" && EXTERIOR.test(p.t.category) && p.t.quality?.usable !== false)
    .slice(0, MAX_PHOTOS);
  if (photos.length < 2) return undefined;
  const key = crypto.createHash("sha256").update(photos.map((p) => p.file).sort().join("|")).digest("hex").slice(0, 16);
  if (v.sameHouse?.key === key) return v.sameHouse;

  const parts = [];
  for (const p of photos) {
    parts.push({ text: `Photo ${p.n} (${p.t.category.replace(/_/g, " ")}):` });
    parts.push(await imagePart(p.path, p.mimeType));
  }
  parts.push({ text: `Photos to compare: ${photos.map((p) => p.n).join(", ")}.` });
  const r = await generateJson<{ mismatches?: { photos?: number[]; differsFrom?: number[]; reason?: string; confidence?: number }[] }>(SYSTEM, parts);

  const byN = new Map(photos.map((p) => [p.n, p.file]));
  const mismatches = (Array.isArray(r.mismatches) ? r.mismatches : [])
    .map((m) => ({
      files: (m.photos ?? []).map((n) => byN.get(Number(n))).filter((f): f is string => !!f),
      differsFrom: (m.differsFrom ?? []).map((n) => byN.get(Number(n))).filter((f): f is string => !!f),
      reason: String(m.reason ?? "").trim().slice(0, 300),
      confidence: typeof m.confidence === "number" ? m.confidence : 0,
    }))
    // Not invented: a confident verdict, on photos we actually sent, with a stated reason.
    .filter((m) => m.files.length && m.reason && m.confidence >= MIN_CONFIDENCE && m.files.length < photos.length);
  return { key, checked: photos.map((p) => p.file), mismatches };
}

/** Findings for the planner from the same-house check (photo file names are made readable in the UI). */
export function sameHouseFlags(res: SameHouseResult | undefined): Flag[] {
  return (res?.mismatches ?? []).map((m) => ({
    level: m.confidence >= 0.85 ? "high" : "medium",
    kind: "conflict",
    text: `${m.files.join(", ")} may show a different house${m.differsFrom.length ? ` than ${m.differsFrom.join(", ")}` : ""}: ${m.reason.replace(/\.$/, "")}. Check that ${m.files.length > 1 ? "these photos belong" : "this photo belongs"} to this visit, or retake ${m.files.length > 1 ? "them" : "it"}.`,
    evidence: [...m.files, ...m.differsFrom.slice(0, 2)].map((file) => ({ type: "photo" as const, file })),
  }));
}
