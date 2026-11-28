import { Visit } from "./types.js";

/**
 * The spoken on-site briefing: what is still open on this visit, in plain sentences, short enough to
 * listen to with your hands full. Built only from the visit's own results (never from user text).
 * Optionally limited to some checklist items (e.g. one zone of the house).
 */
export function briefing(v: Visit, itemIds?: string[]): string {
  const res = v.result?.items ?? {};
  const scope = itemIds?.length ? new Set(itemIds) : null;
  const items = v.checklist.items.filter((i) => (!scope || scope.has(i.id)) && res[i.id] && !(res[i.id] as { hidden?: boolean }).hidden);
  const answerable = items.filter((i) => ["Radio", "Checkbox", "Freetext", "Image"].includes(i.type));
  const st = (s: string) => answerable.filter((i) => res[i.id].status === s);
  const clean = (t: string) =>
    t
      .replace(/\b(the |a )?(photos?|image|picture)?\s*\S+\.(jpe?g|png|webp)/gi, " the photo")
      .replace(/\(?(transcript |segment |line )?#\d+(\/#?\d+)*\)?/gi, "")
      .replace(/\s+/g, " ")
      .replace(/\s([,.;:])/g, "$1")
      .trim();
  const short = (t: string, n = 140) => {
    const first = clean(t).split(/(?<=[.!?])\s/)[0];
    return first.length > n ? first.slice(0, n).replace(/\s\S*$/, "") + "…" : first;
  };

  const parts: string[] = [];
  const answered = st("filled").length;
  parts.push(`${v.name ? v.name.split("·")[0].trim() + ". " : ""}${answered} of ${answerable.length} questions are answered.`);

  if (!scope) {
    const critical = (v.result?.flags ?? []).filter((f) => f.level === "high" && f.kind !== "conflict").slice(0, 2);
    if (critical.length) parts.push(`Watch out: ${critical.map((f) => short(f.text.split(":")[0].length < 60 ? f.text.split(":")[0] + "." : f.text, 90)).join(" Also: ")}`);
  }

  const uniq = (xs: string[]) => [...new Set(xs)];
  // "Photos of the roof surfaces: Roof surfaces not to cover" -> "roof surfaces not to cover"
  const photoName = (label: string) => (label.split(":").pop() ?? label).replace(/^Photos? of (the )?/i, "").replace(/[?.]$/, "").trim().toLowerCase();
  const photos = uniq(st("missing").filter((i) => i.type === "Image").map((i) => photoName(i.label))).slice(0, 3);
  const morePhotos = uniq(st("missing").filter((i) => i.type === "Image").map((i) => photoName(i.label))).length - photos.length;
  if (photos.length) parts.push(`Photos still needed: ${photos.join(", ")}${morePhotos > 0 ? `, and ${morePhotos} more` : ""}.`);

  // Questions for the homeowner (not internal checks such as the photo quality checkbox).
  const askable = st("missing").filter((i) => i.type !== "Image" && !/quality check|signature/i.test(i.label));
  const asks = uniq(askable.map((i) => i.label.replace(/[:.?]$/, ""))).slice(0, 3);
  if (asks.length) parts.push(`Please ask the homeowner: ${asks.join("? ")}?${askable.length > asks.length ? ` And ${askable.length - asks.length} more questions.` : ""}`);

  const conflicts = uniq(st("conflict").map((i) => i.label.replace(/[:?]$/, ""))).slice(0, 3);
  if (conflicts.length)
    parts.push(`${conflicts.length === 1 ? "One answer contradicts" : `${conflicts.length} answers contradict`} the photos: ${conflicts.join("; ")}.`);

  const check = st("needs_human").length;
  if (check) parts.push(`${check} answer${check > 1 ? "s need" : " needs"} a quick check.`);

  if (!photos.length && !asks.length && !conflicts.length && !check) parts.push("Nothing is open here. Ready for your signature.");
  return parts.join(" ").slice(0, 1200);
}

/** One open question, spoken on its own in the voice interview. */
export function askText(v: Visit, itemId: string, n?: number, total?: number): string | null {
  const it = v.checklist.items.find((i) => i.id === itemId);
  const r = v.result?.items[itemId] as ({ ask?: string } & Record<string, unknown>) | undefined;
  if (!it || !r) return null;
  const q = (typeof r.ask === "string" && r.ask) || it.label;
  const opts = it.type === "Radio" && it.options.length && it.options.length <= 5 ? ` For example: ${it.options.join(", ")}.` : "";
  return `${n && total ? `Question ${n} of ${total}. ` : ""}${q.replace(/[:.]$/, "")}${/\?$/.test(q) ? "" : "?"}${opts}`.slice(0, 400);
}
