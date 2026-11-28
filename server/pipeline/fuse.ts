import { generateJson } from "../gemini.js";
import { answerable, itemCatalog } from "../checklist.js";
import { Checklist, Flag, ItemResult, PhotoTriage, TranscriptClaim, Visit } from "../types.js";

/**
 * Step 3 — cross-check and fill. Works only on the *structured* outputs of steps 1 and 2
 * (photo observations + transcript claims) plus any human corrections, never on raw data.
 * That keeps the call small and makes every answer traceable.
 */
const SYSTEM = `You fill an installer's site-visit checklist by cross-checking two evidence sources:
(A) observations from photos (each tied to a file name) and (B) claims from the conversation (each tied to a segment number and quote).
Human corrections are ground truth: copy them and do not contradict them.

Rules:
- A clear photo usually beats a spoken guess; but a photo can show only part of the picture.
- If photo and conversation disagree on an item: status "conflict", give your best value, and explain both sides in "note".
- If nothing supports an item: status "missing", value null. Do NOT invent answers.
- If evidence is weak or ambiguous: status "needs_human".
- Radio: one option verbatim from the list. Checkbox: array of options from the list. Freetext: short string.
- Evidence must only reference photo files and segment numbers/quotes that appear in the inputs.
- Also return "flags": things the planner must know. Especially: outdated meter cabinet, possible asbestos roof, no hot water tank (heat pump needs one), low main fuse, roof obstacles, existing systems, access problems, contradictions.

Return JSON:
{
  "items": { "<itemId>": { "value": ..., "status": "filled|missing|conflict|needs_human", "confidence": 0.0-1.0,
                           "evidence": [ {"type":"photo","file":"...","detail":"..."} | {"type":"transcript","segment":N,"quote":"..."} ],
                           "note": "optional" } },
  "flags": [ { "level": "high|medium|low", "kind": "missing|conflict|overlooked|risk", "text": "...", "itemId": "optional",
              "lookup": "for high/risk flags: a short web search query (English, mention Germany) that would find the rule or guidance behind this flag" } ]
}`;

export async function fuse(
  checklist: Checklist,
  triage: Record<string, PhotoTriage>,
  claims: TranscriptClaim[],
  overrides: Visit["overrides"],
): Promise<{ items: Record<string, ItemResult>; flags: Flag[] }> {
  const photoLines = Object.values(triage)
    .filter((t) => t.quality.usable || t.observations.length)
    .map(
      (t) =>
        `[${t.file}] (${t.category}${t.quality.usable ? "" : ", POOR QUALITY: " + t.quality.issues.join("/")}) ${t.description}\n` +
        t.observations.map((o) => `   - ${o.fact} (conf ${o.confidence})`).join("\n") +
        (t.risks.length ? `\n   risks: ${t.risks.join("; ")}` : ""),
    )
    .join("\n");

  const claimLines = claims
    .map((c) => `- ${c.itemId} = ${JSON.stringify(c.value)} (segment #${c.segment}: "${c.quote}", conf ${c.confidence})`)
    .join("\n");

  const overrideLines = Object.entries(overrides)
    .map(([id, o]) => `- ${id} = ${JSON.stringify(o.value)}${o.note ? ` (${o.note})` : ""}`)
    .join("\n");

  const r = await generateJson<{ items: Record<string, ItemResult>; flags: Flag[] }>(SYSTEM, [
    {
      text:
        `Checklist items to fill:\n${itemCatalog(answerable(checklist))}\n\n` +
        `(A) Photo observations:\n${photoLines || "(no photos)"}\n\n` +
        `(B) Conversation claims:\n${claimLines || "(no transcript claims)"}\n\n` +
        `Human corrections (ground truth):\n${overrideLines || "(none)"}`,
    },
  ]);
  return { items: r.items ?? {}, flags: r.flags ?? [] };
}
