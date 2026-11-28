import { extractClaims } from "./pipeline/extract.js";
import { matchOption } from "./pipeline/validate.js";
import { quoteIsGrounded } from "./transcript.js";
import { TranscriptSegment, Visit } from "./types.js";

/**
 * Live check: while the consultant talks on site, short recordings are transcribed (Gradium) and
 * checked against the checklist every few seconds. Nothing is invented and nothing is saved yet:
 * a suggestion is shown only when its quote really occurs in what was said and its value is one of
 * the item's options. "Add to the visit" adds the lines to the conversation and runs the full pipeline.
 */
export interface LiveSuggestion {
  itemId: string;
  label: string;
  block: string;
  segment_name: string;
  value: unknown;
  quote: string;
  segment: number;
  /** new = not answered yet · confirms = same as the checklist · differs = the checklist says something else */
  kind: "new" | "confirms" | "differs";
  current?: unknown;
}

interface Session {
  visitId: string;
  segs: TranscriptSegment[];
  suggestions: LiveSuggestion[];
  checking: boolean;
  dirty: boolean;
  checkedUpTo: number;
  touched: number;
  error?: string;
}

const sessions = new Map<string, Session>();
const TTL = 30 * 60_000;
const MAX_SEGMENTS = 240;
export const LIVE_SPEAKER = "Consultant (live check)";

const key = (visitId: string, sid: string) => `${visitId}:${sid}`;
export const validSession = (sid: string) => /^[a-z0-9]{8,32}$/.test(sid);

function sweep() {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.touched > TTL) sessions.delete(k);
}

export function liveSession(visitId: string, sid: string, create = false): Session | undefined {
  sweep();
  let s = sessions.get(key(visitId, sid));
  if (!s && create) sessions.set(key(visitId, sid), (s = { visitId, segs: [], suggestions: [], checking: false, dirty: false, checkedUpTo: 0, touched: Date.now() }));
  if (s) s.touched = Date.now();
  return s;
}

export function dropLiveSession(visitId: string, sid: string) {
  sessions.delete(key(visitId, sid));
}

/** Adds one transcribed chunk. Returns false when the session is full. */
export function liveAppend(s: Session, text: string): boolean {
  if (s.segs.length >= MAX_SEGMENTS) return false;
  s.segs.push({ index: s.segs.length, speaker: LIVE_SPEAKER, text });
  s.dirty = true;
  return true;
}

const same = (a: unknown, b: unknown) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);

/** Runs one check if new speech arrived and none is running; a check that misses new speech runs again. */
export async function liveCheck(v: Visit, s: Session): Promise<void> {
  if (s.checking || !s.dirty || !s.segs.length) return;
  s.checking = true;
  s.dirty = false;
  const upTo = s.segs.length;
  try {
    const items = v.checklist.items.filter((i) => ["Radio", "Checkbox", "Freetext"].includes(i.type));
    const byId = new Map(items.map((i) => [i.id, i]));
    const claims = await extractClaims({ ...v.checklist, items }, s.segs.slice(0, upTo));
    const out = new Map<string, LiveSuggestion>();
    for (const c of claims) {
      const item = byId.get(c.itemId);
      if (!item || typeof c.quote !== "string") continue;
      // Not invented: the quote must be in what was actually said.
      const seg = quoteIsGrounded(s.segs, Number(c.segment), c.quote);
      if (seg === null) continue;
      let value: unknown = c.value;
      if (item.type === "Radio") value = matchOption(item.options, Array.isArray(value) ? value[0] : value);
      else if (item.type === "Checkbox") {
        const picked = (Array.isArray(value) ? value : [value]).map((x) => matchOption(item.options, x)).filter(Boolean);
        value = picked.length ? picked : undefined;
      } else value = typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, 300) : undefined;
      if (value === undefined || value === "") continue;
      if (typeof c.confidence === "number" && c.confidence < 0.4) continue;
      const r = v.result?.items[item.id];
      const answered = r && r.status === "filled" && r.value !== null && r.value !== undefined && r.value !== "";
      const kind = !answered ? "new" : same(r!.value, value) ? "confirms" : "differs";
      // The latest statement about an item wins (a correction later in the conversation).
      const prev = out.get(item.id);
      if (!prev || seg >= prev.segment) out.set(item.id, { itemId: item.id, label: item.label, block: item.block, segment_name: item.segment, value, quote: c.quote, segment: seg, kind, current: answered ? r!.value : undefined });
    }
    s.suggestions = [...out.values()].sort((a, b) => a.segment - b.segment);
    s.checkedUpTo = upTo;
    s.error = undefined;
  } catch (err) {
    s.error = "The live check could not run. It will try again with the next words.";
    s.dirty = true;
    console.error(`[${v.id}] live check failed:`, (err as Error).message);
  } finally {
    s.checking = false;
  }
  if (s.dirty) void liveCheck(v, s);
}

export const liveState = (s: Session) => ({
  segments: s.segs.map((x) => ({ index: x.index, text: x.text })),
  suggestions: s.suggestions,
  checking: s.checking || s.dirty,
  checkedUpTo: s.checkedUpTo,
  error: s.error,
});
