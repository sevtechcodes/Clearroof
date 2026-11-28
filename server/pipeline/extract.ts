import { generateJson } from "../gemini.js";
import { answerable, itemCatalog, sectionGroups } from "../checklist.js";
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
- Speakers may be unnamed ("Speaker 1", "Speaker 2", …). Work out the roles: the consultant asks the questions, measures and
  explains; the homeowner(s) answer. Several family members may speak.
- A later correction beats an earlier guess: a measured value ("seven forty", "the drone says twenty-eight degrees"),
  a nameplate or an invoice beats a homeowner's estimate. Return the corrected value with high confidence and the earlier
  guess as a separate, low-confidence claim.
- Numbers are often spoken as words ("one ninety-two", "seventy-six clear"); write them as numbers with units in Freetext answers.
- Meter numbers are spelled out ("one E S Y, one one six one, …"): join them into one string, e.g. "1ESY1161204937".

Return JSON: { "claims": [ { "itemId": "...", "value": ..., "segment": <segment number>, "quote": "...", "confidence": 0.0-1.0 } ] }`;

export async function extractClaims(checklist: Checklist, transcript: TranscriptSegment[]): Promise<TranscriptClaim[]> {
  if (!transcript.length) return [];
  const text = transcriptText(transcript);
  // One call per group of checklist sections, in parallel (the whole conversation each time).
  const groups = sectionGroups(answerable(checklist));
  const parts = await Promise.all(
    groups.map((g) =>
      generateJson<{ claims: TranscriptClaim[] }>(SYSTEM, [
        { text: `Checklist items:\n${itemCatalog(g)}\n\nTranscript (segments numbered with #):\n${text}` },
      ]).then((r) => {
        const ids = new Set(g.map((i) => i.id));
        return (Array.isArray(r.claims) ? r.claims : []).filter((c) => c && ids.has(c.itemId));
      }),
    ),
  );
  return parts.flat();
}
