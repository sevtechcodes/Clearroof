import { generateJson } from "../gemini.js";
import { answerable, itemCatalog } from "../checklist.js";
import { transcriptText } from "../transcript.js";
import { Checklist, TranscriptClaim, TranscriptSegment } from "../types.js";

/**
 * Step 2 — fact extraction from the conversation. Text only, no photos, so the model
 * cannot mix up what was said with what was seen. Every claim must carry a verbatim quote
 * and a segment number; step 4 checks the quote really exists.
 */
const SYSTEM = `You extract answers to an installer's site-visit checklist from a consultant <-> homeowner conversation.
Rules:
- Only answer items the conversation actually addresses. Never guess.
- For Radio items pick exactly one of the given options (verbatim). For Checkbox items return an array of given options. For Freetext return a short string.
- "quote" must be copied VERBATIM from the segment text (a short span, max ~20 words).
- If the homeowner sounds unsure ("I think", "maybe", "not sure"), lower the confidence.
- If the conversation gives two different answers for the same item, return both as separate claims.

Return JSON: { "claims": [ { "itemId": "...", "value": ..., "segment": <segment number>, "quote": "...", "confidence": 0.0-1.0 } ] }`;

export async function extractClaims(checklist: Checklist, transcript: TranscriptSegment[]): Promise<TranscriptClaim[]> {
  if (!transcript.length) return [];
  const r = await generateJson<{ claims: TranscriptClaim[] }>(SYSTEM, [
    {
      text: `Checklist items:\n${itemCatalog(answerable(checklist))}\n\nTranscript (segments numbered with #):\n${transcriptText(transcript)}`,
    },
  ]);
  const ids = new Set(checklist.items.map((i) => i.id));
  return (r.claims ?? []).filter((c) => ids.has(c.itemId));
}
