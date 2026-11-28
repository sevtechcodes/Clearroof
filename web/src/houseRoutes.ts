import { Item, ItemResult, Status, Visit } from "./api";
import { Facts } from "./houseFacts";
import { Zone, zoneStatus } from "./HouseMap";

/**
 * The install routes both house views draw: the solar cable, the heat pump pipes, the heat pump power cable
 * and the hot water pipe. The existing pipes and cables between floors are drawn faintly as context only:
 * they are reused, no checklist asks about them, so they carry no status.
 * Each route takes its status from the checklist items about it; a checklist without such items
 * falls back to the status of the route's zone.
 */

export type RouteKey = "solar" | "hp" | "power" | "water";
export type RouteState = Status | "none" | "blocked";

export const ROUTE_META: Record<RouteKey, { label: string; color: string; zone: Zone; match: RegExp }> = {
  solar: { label: "Solar cable", color: "#ffc53d", zone: "meter", match: /meter cabinet|meter change|control box|service connection/i },
  hp: { label: "Heat pump pipes", color: "#5ad1ff", zone: "hp", match: /wall penetration|indoor unit|narrowest|passage/i },
  power: { label: "Heat pump power", color: "#c084fc", zone: "meter", match: /control box|14a/i },
  water: { label: "Hot water pipe", color: "#ff8a5c", zone: "heating", match: /hot water|solar thermal/i },
};
const PENETRATION = /wall penetration/i;

const RANK: Record<string, number> = { missing: 4, conflict: 3, needs_human: 2, filled: 1, skipped: 0, none: 0 };

function worst(items: Item[], results: Record<string, ItemResult>, re: RegExp): { status: Status | "none"; open: number; total: number } {
  let status: Status | "none" = "none";
  let open = 0, total = 0;
  for (const i of items) {
    const r = results[i.id] as (ItemResult & { hidden?: boolean }) | undefined;
    if (!r || r.hidden || r.status === "skipped" || i.type === "Title" || i.type === "Description") continue;
    if (!re.test(`${i.label} ${i.segment}`)) continue;
    total++;
    if (r.status !== "filled") open++;
    if (RANK[r.status] > RANK[status]) status = r.status;
  }
  return { status, open, total };
}

export interface Route {
  key: RouteKey;
  label: string;
  color: string;
  zone: Zone;
  state: RouteState;
  open: number;
  /** One line for the tooltip / legend. */
  note: string;
}

export interface Routes {
  list: Route[];
  /** Status of the wall penetration marker on the heat pump route. */
  penetration: { state: Status | "none"; note: string };
}

export function houseRoutes(v: Visit | undefined, f: Facts): Routes {
  const items = v?.checklist.items ?? [];
  const results = v?.result?.items ?? {};
  const ofZone = (z: Zone) => (v?.result ? zoneStatus(items, results, z) : { status: "none" as const, open: 0, total: 0 });
  const build = (key: RouteKey): Route => {
    const m = ROUTE_META[key];
    const own = worst(items, results, m.match);
    const s = own.total ? own : ofZone(m.zone);
    const state: RouteState = key === "solar" && f.asbestos ? "blocked" : s.status;
    const note =
      state === "blocked" ? "blocked: asbestos roof" : state === "none" ? "no data yet" : s.open ? `${s.open} open` : "all answered";
    return { key, label: m.label, color: m.color, zone: m.zone, state, open: s.open, note };
  };
  const list: Route[] = [build("solar"), build("hp"), build("power")];
  if (f.tank && !f.combi) list.push(build("water"));
  const pen = worst(items, results, PENETRATION);
  const hp = list[1];
  const penetration = pen.total
    ? { state: pen.status, note: pen.open ? "Wall penetration: still open" : "Wall penetration: answered" }
    : { state: hp.state === "blocked" ? ("none" as const) : (hp.state as Status | "none"), note: "Wall penetration (not asked in this checklist)" };
  return { list, penetration };
}

/** Colour of a route's status dot. */
export const STATE_COLOR: Record<string, string> = {
  filled: "#22c58b",
  conflict: "#ffc21a",
  needs_human: "#9b8cff",
  missing: "#ff5468",
  blocked: "#ff5468",
  none: "#7b86b8",
  skipped: "#7b86b8",
};
