import { Checklist, ChecklistItem, ITEM_TYPES, ItemCondition, ItemType } from "./types.js";

/**
 * Flatten any checklist JSON built from Reonic's building blocks into a list of items.
 * The walker is deliberately generic: it finds every object whose `type` is a known
 * item type and remembers the block/segment titles above it. This is what lets the
 * pipeline work for other checklists built from the same blocks (stretch goal).
 */
export function normalizeChecklist(raw: unknown, name = "checklist"): Checklist {
  if (isReonicChecklist(raw)) return normalizeReonic(raw, name);
  return normalizeGeneric(raw, name);
}

/* ------------------------------------------------------------------ */
/* Reonic's checklist format (see checklist.types.ts from the challenge) */
/* ------------------------------------------------------------------ */

type RPart = { id: string; text?: string; title?: string; description?: string; required?: boolean; maxAttachments?: number };
type RCond = { action: "show" | "hide"; condition: { type: string; filled: boolean; itemId: string; partId: string } };
type RItem = {
  id: string;
  type: string;
  title?: string;
  description?: string;
  required?: boolean;
  parts?: RPart[];
  signingPersonType?: string;
  conditionalAction?: RCond;
};
type RChecklist = {
  name?: string;
  type?: string;
  blocks: { name: string; conditionalAction?: RCond; segments: { name: string; conditionalAction?: RCond; items: RItem[] }[] }[];
};

function isReonicChecklist(raw: unknown): raw is RChecklist {
  const r = raw as RChecklist;
  // Reonic's own field names: blocks/segments have `name`, items have `title`, options live in `parts`.
  return (
    !!r &&
    Array.isArray(r.blocks) &&
    r.blocks.length > 0 &&
    r.blocks.every(
      (b) =>
        typeof b?.name === "string" &&
        Array.isArray(b.segments) &&
        b.segments.every((sg) => typeof sg?.name === "string" && Array.isArray(sg.items) && sg.items.every((it) => typeof it?.id === "string" && "title" in it)),
    )
  );
}

/**
 * Exact mapping of Reonic's format:
 *  - Radio/Checkbox options come from parts[].text (part ids kept for export)
 *  - every Image part is its own upload slot ("Photos of the current heating system" → system + nameplate)
 *  - conditionalAction on block, segment and item is inherited down to each item
 *  - display-only installation items (PlannedLayout, Datasheets, …) are skipped
 */
function normalizeReonic(raw: RChecklist, fallbackName: string): Checklist {
  const items: ChecklistItem[] = [];
  const partText = new Map<string, string>();
  for (const b of raw.blocks) for (const sg of b.segments) for (const it of sg.items) for (const p of it.parts ?? []) if (p.text) partText.set(p.id, p.text);

  const cond = (c: RCond | undefined, level: ItemCondition["level"]): ItemCondition[] =>
    c?.condition?.type === "partFilled"
      ? [{ action: c.action, itemId: c.condition.itemId, partId: c.condition.partId, partText: partText.get(c.condition.partId), filled: c.condition.filled, level }]
      : [];

  for (const b of raw.blocks) {
    for (const sg of b.segments) {
      const inherited = [...cond(b.conditionalAction, "block"), ...cond(sg.conditionalAction, "segment")];
      for (const it of sg.items) {
        const type = ITEM_TYPES.find((t) => t === it.type);
        if (!type) continue; // PlannedLayout, Datasheets, ComponentList, CircuitPlan: nothing to fill
        const conditions = [...inherited, ...cond(it.conditionalAction, "item")];
        const base = { block: b.name, segment: sg.name, conditions: conditions.length ? conditions : undefined };
        if (type === "Image") {
          const parts = it.parts?.length ? it.parts : [{ id: "slot", title: it.title, required: it.required }];
          for (const p of parts) {
            items.push({
              ...base,
              id: `${it.id}__${p.id}`,
              type,
              label: parts.length > 1 && p.title ? `${it.title}: ${p.title}` : it.title ?? p.title ?? "",
              description: [it.description, p.description].filter(Boolean).join(" · ") || undefined,
              options: [],
              required: p.required,
              parentId: it.id,
              partId: p.id,
              maxAttachments: p.maxAttachments,
            });
          }
          continue;
        }
        items.push({
          ...base,
          id: it.id,
          type,
          label: it.title ?? "",
          description: it.description || undefined,
          // Keep options and their Reonic part ids aligned (skip parts without text in both).
          options: (it.parts ?? []).filter((p) => p.text).map((p) => p.text!),
          optionIds: it.parts?.some((p) => p.text) ? it.parts.filter((p) => p.text).map((p) => p.id) : undefined,
          required: it.required,
          signer: it.signingPersonType,
        });
      }
    }
  }
  return { name: raw.name || fallbackName, items };
}

/** Is this item visible, given the answers so far? Implements Reonic's partFilled show/hide rule. */
export function isVisible(item: ChecklistItem, answers: Record<string, unknown>, byId: Map<string, ChecklistItem>): boolean {
  for (const c of item.conditions ?? []) {
    const ref = byId.get(c.itemId);
    let filled: boolean;
    if (!ref && byId.has(`${c.itemId}__${c.partId}`)) {
      // Condition on an Image part: "filled" means the slot has at least one photo.
      const photos = answers[`${c.itemId}__${c.partId}`];
      filled = Array.isArray(photos) && photos.length > 0;
    } else {
      const v = answers[c.itemId];
      const text = c.partText ?? (ref && ref.optionIds ? ref.options[ref.optionIds.indexOf(c.partId)] : undefined);
      filled = text !== undefined && (Array.isArray(v) ? v.includes(text) : v === text);
    }
    const holds = filled === c.filled;
    if (c.action === "show" && !holds) return false;
    if (c.action === "hide" && holds) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Generic fallback: any JSON built from the same building blocks       */
/* ------------------------------------------------------------------ */

function normalizeGeneric(raw: unknown, name: string): Checklist {
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();

  const labelOf = (n: Record<string, unknown>): string =>
    String(n.label ?? n.title ?? n.name ?? n.question ?? n.text ?? n.heading ?? "").trim();

  const optionsOf = (n: Record<string, unknown>): string[] => {
    const raw = n.options ?? n.choices ?? n.values ?? n.answers ?? n.parts;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((o) =>
        typeof o === "string" ? o : String((o as any)?.label ?? (o as any)?.value ?? (o as any)?.name ?? (o as any)?.text ?? ""),
      )
      .filter(Boolean);
  };

  const slug = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "item";

  const walk = (node: unknown, path: string[], depth: number) => {
    if (Array.isArray(node)) {
      node.forEach((c) => walk(c, path, depth));
      return;
    }
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    const type = typeof n.type === "string" ? (n.type as string) : undefined;
    const match = type && ITEM_TYPES.find((t) => t.toLowerCase() === type.toLowerCase());

    if (match) {
      const label = labelOf(n);
      let id = String(n.id ?? n.key ?? n.slug ?? slug(`${path.at(-1) ?? ""}_${label}`));
      while (seen.has(id)) id += "_";
      seen.add(id);
      items.push({
        id,
        type: match as ItemType,
        label,
        block: path[0] ?? "",
        segment: path.at(-1) ?? "",
        options: optionsOf(n),
        description: typeof n.description === "string" ? n.description : undefined,
        condition: n.condition ?? n.conditions ?? n.visibleIf ?? n.showIf ?? n.dependsOn,
      });
      return;
    }

    // Container (block / segment / root): descend, extending the path with its title.
    const title = labelOf(n);
    const nextPath = title && depth > 0 ? [...path, title] : path;
    for (const [k, v] of Object.entries(n)) {
      if (v && typeof v === "object") walk(v, nextPath, depth + 1);
      void k;
    }
  };

  walk(raw, [], 0);
  return { name, items };
}

/** Items the AI should try to answer (not headings, hints or signatures). */
export const answerable = (c: Checklist) =>
  c.items.filter((i) => ["Radio", "Checkbox", "Freetext"].includes(i.type));

export const imageSlots = (c: Checklist) => c.items.filter((i) => i.type === "Image");

export function itemCatalog(items: ChecklistItem[]): string {
  return items
    .map((i) => {
      const opts = i.options.length ? ` | options: ${i.options.map((o) => JSON.stringify(o)).join(", ")}` : "";
      const hint = i.description ? ` | hint: ${i.description}` : "";
      return `- id=${i.id} | ${i.type} | [${i.segment}] ${i.label}${opts}${hint}`;
    })
    .join("\n");
}

/**
 * Split items into groups of whole checklist sections (max ~`maxPerGroup` items each), in checklist order.
 * Steps 2 and 3 run one AI call per group in parallel: shorter calls, the same rules, much faster on
 * long checklists. A section is never split, so related questions are always answered together.
 */
export function sectionGroups(items: ChecklistItem[], maxPerGroup = 12): ChecklistItem[][] {
  const sections: ChecklistItem[][] = [];
  for (const it of items) {
    const last = sections.at(-1);
    if (last && last[0].block === it.block && last[0].segment === it.segment) last.push(it);
    else sections.push([it]);
  }
  const groups: ChecklistItem[][] = [];
  for (const sec of sections) {
    const g = groups.at(-1);
    if (g && g.length + sec.length <= maxPerGroup) g.push(...sec);
    else groups.push([...sec]);
  }
  return groups;
}
