import { quoteIsGrounded } from "../transcript.js";
import { isVisible } from "../checklist.js";
import { Checklist, Evidence, Flag, ItemResult, PhotoTriage, TranscriptSegment, Visit, VisitResult } from "../types.js";

/**
 * Step 4 — deterministic validation and grounding. No LLM here. This is the safety net:
 *  - answers must be valid options for the item
 *  - every transcript quote must really exist; every photo must really exist
 *  - answers without surviving evidence are downgraded to needs_human
 *  - photos are sorted into image slots from triage; empty slots become "missing"
 *  - domain rules add flags even if the model forgot them
 *  - human overrides always win
 */
const LOW_CONFIDENCE = 0.55;

const eq = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const matchOption = (opts: string[], v: unknown) =>
  typeof v === "string" ? opts.find((o) => eq(o, v)) ?? opts.find((o) => o.toLowerCase().includes(v.toLowerCase()) || v.toLowerCase().includes(o.toLowerCase())) : undefined;

export function validate(
  checklist: Checklist,
  photos: { file: string }[],
  transcript: TranscriptSegment[],
  triage: Record<string, PhotoTriage>,
  fused: { items: Record<string, ItemResult>; flags: Flag[] },
  overrides: Visit["overrides"],
): VisitResult {
  const files = new Set(photos.map((p) => p.file));
  const items: Record<string, ItemResult> = {};
  const flags: Flag[] = [];

  // Answers known so far (human corrections win), used to evaluate Reonic's show/hide conditions.
  const byId = new Map(checklist.items.map((i) => [i.id, i]));
  const answers: Record<string, unknown> = {};
  for (const i of checklist.items) answers[i.id] = overrides[i.id]?.value ?? fused.items[i.id]?.value;

  for (const item of checklist.items) {
    if (item.type === "Title" || item.type === "Description") continue;

    if (item.conditions?.length && !isVisible(item, answers, byId)) {
      items[item.id] = { value: null, status: "skipped", evidence: [], note: "Hidden by a condition in the checklist, so not filled out." };
      continue;
    }

    if (item.type === "Signature") {
      items[item.id] = {
        value: null,
        status: "skipped",
        evidence: [],
        note: `Signed by ${item.signer === "Customer" ? "the customer" : item.signer === "User" ? "the consultant" : "a person"} on site, never filled by AI.`,
      };
      continue;
    }

    if (overrides[item.id]) {
      items[item.id] = {
        value: overrides[item.id].value,
        status: "filled",
        confidence: 1,
        source: "human",
        evidence: [{ type: "human", detail: overrides[item.id].note ?? "Corrected by user" }],
      };
      continue;
    }

    if (item.type === "Image") {
      const assigned = Object.values(triage)
        .filter((t) => t.slots.includes(item.id) && files.has(t.file))
        .sort((a, b) => Number(b.quality.usable) - Number(a.quality.usable));
      const usable = assigned.filter((t) => t.quality.usable);
      items[item.id] = {
        value: assigned.map((t) => t.file),
        status: usable.length ? "filled" : assigned.length ? "needs_human" : "missing",
        evidence: assigned.map((t) => ({ type: "photo", file: t.file, detail: t.description })),
        note: !assigned.length
          ? `No photo for "${item.label}". Ask the consultant or homeowner for one.`
          : !usable.length
            ? `Only poor-quality photos (${assigned.flatMap((t) => t.quality.issues).join(", ")}). Retake recommended.`
            : undefined,
        source: "ai",
      };
      if (!usable.length)
        flags.push({
          level: "medium",
          kind: assigned.length ? "quality" : "missing",
          itemId: item.id,
          text: assigned.length ? `Photo for "${item.label}" is not usable: retake it.` : `Missing photo: ${item.label}`,
        });
      continue;
    }

    const r = fused.items[item.id];
    if (!r || r.value === null || r.value === undefined || (Array.isArray(r.value) && !r.value.length) || r.status === "missing") {
      items[item.id] = { value: null, status: "missing", evidence: [], note: r?.note ?? "No evidence in photos or conversation.", source: "ai" };
      continue;
    }

    // Ground evidence.
    const evidence: Evidence[] = [];
    let dropped = 0;
    for (const e of r.evidence ?? []) {
      if (e.type === "photo") {
        if (files.has(e.file)) evidence.push(e);
        else dropped++;
      } else if (e.type === "transcript") {
        const idx = quoteIsGrounded(transcript, Number(e.segment), e.quote ?? "");
        if (idx !== null) evidence.push({ ...e, segment: idx });
        else dropped++;
      }
    }

    // Validate value against options.
    let value = r.value;
    let note = r.note;
    let status = r.status ?? "filled";
    if (item.type === "Radio" && item.options.length) {
      const m = matchOption(item.options, Array.isArray(value) ? value[0] : value);
      if (m) value = m;
      else {
        status = "needs_human";
        note = `Model answered "${value}", which is not an allowed option.`;
      }
    }
    if (item.type === "Checkbox" && item.options.length) {
      const arr = (Array.isArray(value) ? value : [value]).map((v) => matchOption(item.options, v)).filter(Boolean) as string[];
      if (arr.length) value = [...new Set(arr)];
      else status = "needs_human";
    }

    let confidence = typeof r.confidence === "number" ? r.confidence : 0.5;
    if (dropped) confidence = Math.min(confidence, 0.5);
    if (!evidence.length && status !== "conflict") {
      status = "needs_human";
      note = (note ? note + " " : "") + "Answer had no verifiable evidence.";
    } else if (status === "filled" && confidence < LOW_CONFIDENCE) {
      status = "needs_human";
      note = (note ? note + " " : "") + "Low confidence: please check.";
    }

    items[item.id] = { value, status, confidence, evidence, note, source: "ai" };
    if (status === "conflict")
      flags.push({ level: "high", kind: "conflict", itemId: item.id, text: `${item.label}: ${note ?? "photo and conversation disagree"}`, evidence });
  }

  // Photo quality issues (stretch goal) for photos not already reported via slots.
  for (const t of Object.values(triage)) {
    if (!files.has(t.file)) continue;
    if (t.quality.issues.length)
      flags.push({
        level: t.quality.usable ? "low" : "medium",
        kind: "quality",
        text: `${t.file}: ${t.quality.issues.join(", ")}${t.quality.usable ? "" : " (unusable)"}`,
        evidence: [{ type: "photo", file: t.file }],
      });
  }

  // Risks seen in photos + domain rules. Rules guarantee the critical ones are never dropped.
  const RULES: { re: RegExp; level: Flag["level"]; text: string }[] = [
    { re: /asbest|fibre cement|fiber cement|eternit/i, level: "high", text: "Possible asbestos roof (corrugated fibre cement). Must be checked before mounting." },
    // Only strong, visible signals of an old cabinet. "Replacement may be needed" alone is not enough:
    // the clean-house test case showed that wording appears for modern cabinets too.
    { re: /screw[- ]?in fuse|ceramic fuse|diazed|wooden (mounting )?board|ferraris|rotary meter|outdated meter cabinet/i, level: "high", text: "Outdated meter cabinet: replacement likely needed before PV / heat pump." },
    { re: /no (hot water )?tank|combi boiler|instantaneous/i, level: "medium", text: "No hot water tank: a heat pump will need a new tank." },
  ];
  const riskTexts = Object.values(triage)
    .filter((t) => files.has(t.file))
    // Only reported risks (not neutral observations), and never sentences that negate the problem
    // ("no replacement needed", "not asbestos") — the clean-house test case caught that false alarm.
    .flatMap((t) => t.risks.map((txt) => ({ txt, file: t.file })))
    .filter((r) => !/\b(no|not|without|none|n't)\b[^.]{0,40}(replace|asbest|outdated|old|tank)/i.test(r.txt));
  for (const rule of RULES) {
    const hits = riskTexts.filter((r) => rule.re.test(r.txt));
    if (hits.length)
      flags.push({ level: rule.level, kind: "risk", text: rule.text, evidence: [...new Set(hits.map((h) => h.file))].map((file) => ({ type: "photo", file })) });
  }
  // Other per-photo risks are not pushed raw: the cross-check step (fuse) already merges them into
  // de-duplicated flags. They stay visible on each photo card in the UI.

  // Model flags (overlooked items, etc.). Drop ones about items a human already settled.
  const ruleHit = (txt: string) => RULES.some((r) => r.re.test(txt) && flags.some((f) => f.text === r.text));
  for (const f of fused.flags ?? [])
    if (!(f.itemId && overrides[f.itemId]) && f.kind !== "conflict" && !ruleHit(f.text) && !/photo quality|blurry/i.test(f.text))
      flags.push({ ...f, level: f.level ?? "medium", kind: f.kind ?? "overlooked" });

  // Missing required info summary for image slots handled above; answerable missing items:
  const missingQ = checklist.items.filter((i) => items[i.id]?.status === "missing" && i.type !== "Image");
  if (missingQ.length)
    flags.push({ level: "low", kind: "missing", text: `${missingQ.length} questions not answered by photos or conversation: ask the homeowner.` });

  return { items, flags: dedupe(flags) };
}

function dedupe(flags: Flag[]): Flag[] {
  const order = { high: 0, medium: 1, low: 2 };
  const seen = new Set<string>();
  return flags
    .filter((f) => {
      const k = f.text.toLowerCase().replace(/[^a-z]/g, "").slice(0, 50);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => order[a.level] - order[b.level]);
}

