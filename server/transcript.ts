import { TranscriptSegment } from "./types.js";

/**
 * Accept the transcript as JSON (array of segments, or { segments: [...] }) or as plain text
 * ("[00:01:02] Consultant: ..." / "Consultant: ..." per line). Always returns indexed segments
 * so evidence can point at a segment number.
 */
export function normalizeTranscript(input: string): TranscriptSegment[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const raw = JSON.parse(trimmed);
      const arr: any[] = Array.isArray(raw)
        ? raw
        : raw.segments ?? raw.transcript ?? raw.utterances ?? raw.messages ?? Object.values(raw).find(Array.isArray) ?? [];
      return arr.map((s, i) => ({
        index: typeof s.index === "number" ? s.index : typeof s.id === "number" ? s.id : i,
        speaker: String(s.speaker ?? s.role ?? s.name ?? s.participant ?? "Speaker"),
        time: s.timestamp ?? s.time ?? s.start ?? s.startTime ?? (typeof s.timeSeconds === "number" ? clock(s.timeSeconds) : undefined),
        text: String(s.text ?? s.content ?? s.message ?? s.transcript ?? ""),
      }));
    } catch {
      /* fall through to text parsing */
    }
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // A speaker is a short name or role (max 3 words), e.g. "Consultant:", "Mrs. Fischer:", "Speaker 2:".
  const re = /^(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*)?((?:[A-ZÄÖÜ][\wÄÖÜäöüß.'-]*|Speaker \d+)(?: [A-ZÄÖÜ][\wÄÖÜäöüß.'-]*){0,2}):\s*(.+)$/;
  const segs: TranscriptSegment[] = [];
  for (const line of lines) {
    const m = line.match(re);
    if (m) segs.push({ index: segs.length, time: m[1], speaker: m[2].trim(), text: m[3] });
    else if (segs.length) segs[segs.length - 1].text += " " + line;
    else segs.push({ index: 0, speaker: "Speaker", text: line });
  }
  return segs;
}

const clock = (sec: number) => {
  const t = Math.round(sec);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
  return (h ? `${h}:` : "") + `${String(m).padStart(h ? 2 : 1, "0")}:${String(x).padStart(2, "0")}`;
};

export function transcriptText(segs: TranscriptSegment[]): string {
  return segs.map((s) => `#${s.index} ${s.time ? `[${s.time}] ` : ""}${s.speaker}: ${s.text}`).join("\n");
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();

/**
 * Is this quote really in that segment (or right next to it)? Used to reject invented evidence.
 * Exact match (whole words) within ±2 segments; a slight paraphrase is accepted only within the same
 * window, when it has at least 4 meaningful words and 80 % of them appear as whole words.
 */
export function quoteIsGrounded(segs: TranscriptSegment[], segment: number, quote: string): number | null {
  const q = norm(quote);
  if (!q || q.length < 4) return null; // "ok", "yes" prove nothing
  const near = [segment, segment - 1, segment + 1, segment - 2, segment + 2]
    .map((idx) => segs.find((x) => x.index === idx))
    .filter((s): s is TranscriptSegment => !!s);
  for (const s of near) if (` ${norm(s.text)} `.includes(` ${q} `)) return s.index;
  const words = q.split(" ").filter((w) => w.length > 2);
  if (words.length < 4) return null;
  for (const s of near) {
    const have = new Set(norm(s.text).split(" "));
    const hit = words.filter((w) => have.has(w)).length;
    if (hit / words.length >= 0.8) return s.index;
  }
  return null;
}
