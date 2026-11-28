import { quoteIsGrounded } from "../transcript.js";
import { isVisible } from "../checklist.js";
import { Checklist, ChecklistItem, Evidence, Flag, ItemResult, ItemStatus, PhotoTriage, TranscriptSegment, Visit, VisitResult } from "../types.js";

/**
 * Step 4 — deterministic validation and grounding. No LLM here. This is the safety net:
 *  - answers must be exactly one of the item's options (no fuzzy guessing: "unknown" never becomes "No")
 *  - every transcript quote must really exist; every photo must really exist
 *  - answers without surviving evidence are downgraded to needs_human
 *  - photos are sorted into image slots from triage; empty slots become "missing"
 *  - Reonic's show/hide conditions are evaluated on these validated answers, in checklist order
 *  - domain rules add flags even if the model forgot them
 *  - human corrections always win (but must be valid values themselves)
 */
const LOW_CONFIDENCE = 0.55;
const LEVELS = new Set(["high", "medium", "low"]);
const KINDS = new Set(["missing", "conflict", "overlooked", "quality", "risk"]);

/** Compare option texts ignoring case, spacing and dash style ("<5 m" = "< 5 m", "2–3" = "2-3"). */
const canon = (s: string) => s.toLowerCase().replace(/[–—]/g, "-").replace(/\s+/g, "").trim();
const matchOption = (opts: string[], v: unknown) => (typeof v === "string" ? opts.find((o) => canon(o) === canon(v)) : undefined);

const isEmpty = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && v.length === 0);

const asArray = <T>(x: unknown): T[] => (Array.isArray(x) ? (x.filter((e) => e !== null && e !== undefined) as T[]) : []);

/** The question to put to the homeowner for an item the visit did not answer. */
const askFor = (item: ChecklistItem) => {
  const q = item.label.trim().replace(/[:.]$/, "");
  return /\?$/.test(q) ? q : `${q}?`;
};

export function validate(
  checklist: Checklist,
  photos: { file: string }[],
  transcript: TranscriptSegment[],
  triage: Record<string, PhotoTriage>,
  fused: { items: Record<string, ItemResult>; flags: Flag[] },
  overrides: Visit["overrides"],
): VisitResult {
  const files = new Set(photos.map((p) => p.file));
  const raw: Record<string, ItemResult> = {};
  const flags: Flag[] = [];
  const slotFlagged = new Set<string>(); // photos already reported through an image slot

  /* ---------- pass 1: every item on its own ---------- */
  for (const item of checklist.items) {
    if (item.type === "Title" || item.type === "Description") continue;

    if (item.type === "Signature") {
      raw[item.id] = {
        value: null,
        status: "skipped",
        evidence: [],
        note: `Signed by ${item.signer === "Customer" ? "the customer" : item.signer === "User" ? "the consultant" : "a person"} on site, never filled by AI.`,
      };
      continue;
    }

    const human = humanAnswer(item, overrides[item.id], files);
    if (human) {
      raw[item.id] = human;
      continue;
    }

    if (item.type === "Image") {
      const assigned = Object.values(triage)
        .filter((t) => asArray<string>(t.slots).includes(item.id) && files.has(t.file) && t.category !== "error")
        .sort((a, b) => Number(b.quality.usable) - Number(a.quality.usable));
      const usable = assigned.filter((t) => t.quality.usable);
      const issues = [...new Set(assigned.flatMap((t) => asArray<string>(t.quality.issues)))];
      raw[item.id] = {
        value: assigned.map((t) => t.file),
        status: usable.length ? "filled" : assigned.length ? "needs_human" : "missing",
        evidence: assigned.map((t) => ({ type: "photo", file: t.file, detail: t.description })),
        note: !assigned.length
          ? `No photo for "${item.label}" yet. Ask the consultant or homeowner for one.`
          : !usable.length
            ? `Only poor-quality photos (${issues.join(", ") || "unclear"}). Retake recommended.`
            : undefined,
        ask: !assigned.length ? `Could you send a photo of: ${item.label.replace(/[:.]$/, "")}?` : undefined,
        source: "ai",
      };
      continue;
    }

    const r = fused.items[item.id];
    if (!r || isEmpty(r.value) || r.status === "missing") {
      raw[item.id] = {
        value: null,
        status: "missing",
        evidence: [],
        note: r?.note ?? "Not covered by the photos or the conversation.",
        ask: askFor(item),
        source: "ai",
      };
      continue;
    }

    // Ground evidence.
    const evidence: Evidence[] = [];
    let dropped = 0;
    for (const e of asArray<Evidence>(r.evidence)) {
      if (e.type === "photo") {
        if (files.has(e.file)) evidence.push(e);
        else dropped++;
      } else if (e.type === "transcript") {
        const idx = quoteIsGrounded(transcript, Number(e.segment), String(e.quote ?? ""));
        if (idx !== null) evidence.push({ ...e, segment: idx });
        else dropped++;
      }
    }

    // Value must be exactly an allowed option.
    let value = r.value;
    let note = r.note;
    let status: ItemStatus = r.status === "conflict" || r.status === "needs_human" ? r.status : "filled";
    if (item.type === "Radio" && item.options.length) {
      const m = matchOption(item.options, Array.isArray(value) ? value[0] : value);
      if (m) value = m;
      else {
        status = "needs_human";
        note = `The AI suggested "${String(value)}", which is not one of the options. Please choose.`;
        value = null;
      }
    }
    if (item.type === "Checkbox" && item.options.length) {
      const picked = (Array.isArray(value) ? value : [value]).map((v) => matchOption(item.options, v)).filter(Boolean) as string[];
      if (picked.length) value = [...new Set(picked)];
      else {
        status = "needs_human";
        note = "The AI's answer did not match the options. Please choose.";
        value = null;
      }
    }
    if (item.type === "Freetext" && typeof value !== "string") value = Array.isArray(value) ? value.join(", ") : String(value);

    let confidence = typeof r.confidence === "number" ? Math.max(0, Math.min(1, r.confidence)) : 0.5;
    if (dropped) confidence = Math.min(confidence, 0.5);
    if (!evidence.length && status !== "conflict") {
      status = "needs_human";
      note = (note ? note + " " : "") + "No verifiable evidence for this answer.";
    } else if (status === "filled" && confidence < LOW_CONFIDENCE) {
      status = "needs_human";
      note = (note ? note + " " : "") + "Low confidence: please check.";
    }

    raw[item.id] = { value, status, confidence, evidence, note, source: "ai" };
  }

  /* ---------- pass 2: show/hide conditions on validated answers, in checklist order ---------- */
  const byId = new Map(checklist.items.map((i) => [i.id, i]));
  const answers: Record<string, unknown> = {};
  const items: Record<string, ItemResult> = {};
  for (const item of checklist.items) {
    const r = raw[item.id];
    if (!r) continue;
    if (item.conditions?.length && !isVisible(item, answers, byId)) {
      items[item.id] = { value: null, status: "skipped", evidence: [], note: "Hidden: a condition in the checklist does not apply to this house.", hidden: true };
      continue; // hidden items have no answer, so they cannot drive other conditions
    }
    items[item.id] = r;
    // Only confirmed values count for conditions; an unchecked AI guess must not hide questions.
    if (r.status === "filled") answers[item.id] = r.value;
  }

  /* ---------- flags ---------- */
  for (const item of checklist.items) {
    const r = items[item.id];
    if (!r || r.hidden) continue;
    if (item.type === "Image" && (r.status === "missing" || r.status === "needs_human") && r.source !== "human") {
      for (const e of r.evidence) if (e.type === "photo") slotFlagged.add(e.file);
      flags.push({
        level: "medium",
        kind: r.status === "missing" ? "missing" : "quality",
        itemId: item.id,
        text:
          r.status === "missing"
            ? `Missing photo: ${item.label}`
            : `Photo for "${item.label}" is not usable (${r.evidence.map((e) => (e.type === "photo" ? e.file : "")).filter(Boolean).join(", ")}): retake it.`,
        evidence: r.evidence,
      });
    }
    if (r.status === "conflict")
      flags.push({ level: "high", kind: "conflict", itemId: item.id, text: `${item.label}: ${r.note ?? "photo and conversation disagree"}`, evidence: r.evidence });
  }

  // Photo quality issues for photos not already reported through a slot.
  for (const t of Object.values(triage)) {
    if (!files.has(t.file) || slotFlagged.has(t.file)) continue;
    if (t.category === "error") {
      flags.push({ level: "low", kind: "quality", text: `${t.file}: could not be analysed. Re-run to try again.`, evidence: [{ type: "photo", file: t.file }] });
      continue;
    }
    const issues = asArray<string>(t.quality?.issues);
    if (issues.length)
      flags.push({
        level: t.quality.usable ? "low" : "medium",
        kind: "quality",
        text: `${t.file}: ${issues.join(", ")}${t.quality.usable ? "" : " (unusable)"}`,
        evidence: [{ type: "photo", file: t.file }],
      });
  }

  // Domain rules: the critical findings are never dropped. Each rule ignores only sentences that
  // clearly deny its own hazard ("no asbestos", "not a wooden board"), nothing else.
  const RULES: { re: RegExp; neg: RegExp; level: Flag["level"]; text: string }[] = [
    {
      re: /asbest|fibre[- ]cement|fiber[- ]cement|eternit/i,
      neg: /\b(no|not|without|free of)\b\s+(\w+\s+){0,3}(asbest|fibre[- ]cement|fiber[- ]cement|eternit)/i,
      level: "high",
      text: "Possible asbestos roof (corrugated fibre cement). Must be checked before mounting.",
    },
    {
      re: /screw[- ]?in fuse|ceramic fuse|diazed|wooden (mounting )?board|ferraris|rotary meter|outdated meter cabinet/i,
      neg: /\b(no|not|without|instead of)\b\s+(\w+\s+){0,3}(screw|ceramic|diazed|wooden|ferraris|rotary|outdated)/i,
      level: "high",
      text: "Outdated meter cabinet: replacement likely needed before PV / heat pump.",
    },
    {
      re: /no (separate |dedicated )?(hot water |storage )?tank|without (a )?(hot water |storage )?tank|combi(nation)? boiler|instantaneous/i,
      neg: /\bnot (a )?combi/i,
      level: "medium",
      text: "No hot water tank: a heat pump will need a new tank.",
    },
  ];
  const risks = Object.values(triage)
    .filter((t) => files.has(t.file))
    .flatMap((t) => asArray<string>(t.risks).map((txt) => ({ txt: String(txt), file: t.file })));
  for (const rule of RULES) {
    const hits = risks.filter((r) => rule.re.test(r.txt) && !rule.neg.test(r.txt));
    if (hits.length)
      flags.push({ level: rule.level, kind: "risk", text: rule.text, evidence: [...new Set(hits.map((h) => h.file))].map((file) => ({ type: "photo", file })) });
  }

  // Model flags: well-formed only, and never about items that are hidden, settled by a human, or already answered.
  const ruleHit = (txt: string) => RULES.some((r) => r.re.test(txt) && !r.neg.test(txt) && flags.some((f) => f.text === r.text));
  for (const f of asArray<Flag>(fused.flags)) {
    if (typeof f.text !== "string" || !f.text.trim()) continue;
    const target = f.itemId ? items[f.itemId] : undefined;
    if (target && (target.hidden || target.source === "human" || (f.kind === "missing" && target.status === "filled"))) continue;
    if (f.kind === "conflict" || ruleHit(f.text) || /photo quality|blurry/i.test(f.text)) continue;
    flags.push({
      ...f,
      level: LEVELS.has(f.level) ? f.level : "medium",
      kind: KINDS.has(f.kind) ? f.kind : "overlooked",
    });
  }

  const missingQ = checklist.items.filter((i) => items[i.id]?.status === "missing" && i.type !== "Image");
  if (missingQ.length)
    flags.push({
      level: "low",
      kind: "missing",
      text: `${missingQ.length} question${missingQ.length > 1 ? "s" : ""} not answered by the photos or the conversation: ask the homeowner.`,
    });

  return { items, flags: dedupe(flags) };
}

/** A human correction, if it is a valid answer for this item. Empty corrections mean "let the AI decide". */
function humanAnswer(item: ChecklistItem, o: Visit["overrides"][string] | undefined, files: Set<string>): ItemResult | null {
  if (!o || isEmpty(o.value)) return null;
  let value: unknown = o.value;
  if (item.type === "Radio") value = matchOption(item.options, Array.isArray(value) ? value[0] : value);
  else if (item.type === "Checkbox") {
    const picked = (Array.isArray(value) ? value : [value]).map((v) => matchOption(item.options, v)).filter(Boolean);
    value = picked.length ? [...new Set(picked)] : undefined;
  } else if (item.type === "Image") {
    const kept = (Array.isArray(value) ? value : [value]).filter((f) => typeof f === "string" && files.has(f));
    value = kept.length ? kept : undefined;
  } else if (item.type === "Freetext") value = String(value).slice(0, 4000);
  if (isEmpty(value)) return null;
  return {
    value,
    status: "filled",
    confidence: 1,
    source: "human",
    evidence: [{ type: "human", detail: typeof o.note === "string" && o.note ? o.note : "Confirmed by you" }],
  };
}

function dedupe(flags: Flag[]): Flag[] {
  const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
  const seen = new Set<string>();
  return flags
    .filter((f) => {
      const k = `${f.kind}|${f.itemId ?? ""}|${f.text.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => (order[a.level] ?? 1) - (order[b.level] ?? 1));
}
