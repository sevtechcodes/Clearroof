import { Checklist, ChecklistItem, ITEM_TYPES, ItemType } from "./types.js";

/**
 * Flatten any checklist JSON built from Reonic's building blocks into a list of items.
 * The walker is deliberately generic: it finds every object whose `type` is a known
 * item type and remembers the block/segment titles above it. This is what lets the
 * pipeline work for other checklists built from the same blocks (stretch goal).
 */
export function normalizeChecklist(raw: unknown, name = "checklist"): Checklist {
  const items: ChecklistItem[] = [];
  const seen = new Set<string>();

  const labelOf = (n: Record<string, unknown>): string =>
    String(n.label ?? n.title ?? n.name ?? n.question ?? n.text ?? n.heading ?? "").trim();

  const optionsOf = (n: Record<string, unknown>): string[] => {
    const raw = n.options ?? n.choices ?? n.values ?? n.answers;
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
