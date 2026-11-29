import { Item, ItemResult, Visit } from "./api";

/**
 * Who should answer an open checklist item:
 * - photo: an empty photo slot (take a photo, not a question)
 * - homeowner: something only the homeowner knows or decides
 * - team: decided or measured by the consultant / installer on site
 * - skip: optional notes ("Anything else noticeable?") and internal checks, never asked
 */
export type Asker = "photo" | "homeowner" | "team" | "skip";

const SKIP = /photo quality|anything else|^other\b|^more information|^details of/i;
const TEAM =
  /scaffold|meter cabinet replacement|meter change|control box|apply for a meter|narrowest|passage|wall penetration|how far is the heat pump|neighbouring buildings|tile type|roof pitch|meter cabinet number|meter number|merged|need merging|property type/i;

export function askerOf(item: Item): Asker {
  if (item.type === "Image") return "photo";
  if (item.type === "Signature" || item.type === "Title" || item.type === "Description") return "skip";
  const label = item.label.trim();
  if (SKIP.test(label) && !item.required) return "skip";
  if (SKIP.test(label) && /photo quality/i.test(label)) return "skip";
  if (TEAM.test(label)) return "team";
  return "homeowner";
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();

/** Open items of a visit, sorted by who answers them, with repeated questions (solar and heat pump parts) listed once. */
export function openItems(v: Visit, status: ItemResult["status"][] = ["missing"]) {
  const results = (v.result?.items ?? {}) as Record<string, ItemResult & { ask?: string; hidden?: boolean }>;
  const out: Record<Exclude<Asker, "skip">, { item: Item; text: string }[]> = { photo: [], homeowner: [], team: [] };
  const seen = new Set<string>();
  for (const item of v.checklist.items) {
    const r = results[item.id];
    if (!r || r.hidden || r.source === "human" || !status.includes(r.status)) continue;
    const who = askerOf(item);
    if (who === "skip") continue;
    const text = who === "photo" ? item.label : r.ask || (/\?$/.test(item.label.trim()) ? item.label.trim() : `${item.label.trim().replace(/[:.]$/, "")}?`);
    const key = `${who}:${norm(text)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out[who].push({ item, text: text.replace(/^Photo needed:\s*/i, "") });
  }
  return out;
}
