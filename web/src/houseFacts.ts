import { Visit } from "./api";

/** What the AI found about this house, as simple facts that both house views (2D and 3D) draw from. */
export interface Facts {
  asbestos: boolean;
  darkRoof: boolean;
  oldMeter: boolean;
  tank: boolean;
  combi: boolean;
  existingPv: boolean;
  battery: boolean;
  heatPump: boolean;
}

/** Same rules as the 3D view (House3D), so both views always show the same house. */
export function houseFacts(v: Visit): Facts {
  const seen = Object.values(v.triage)
    .flatMap((t) => [t.category, t.description, ...t.observations.map((o) => o.fact), ...t.risks])
    .join(" ")
    .toLowerCase();
  const answers = Object.values(v.result?.items ?? {})
    .map((r) => JSON.stringify(r.value ?? ""))
    .join(" ")
    .toLowerCase();
  const said = v.transcript.map((s) => s.text).join(" ").toLowerCase();
  const all = `${seen} ${answers}`;
  const NEG = /\b(no|not|without|instead of|rather than|free of|none)\b/;
  const has = (re: RegExp, text = all) =>
    text.split(/[.;,()|\n]+/).some((c) => {
      const m = c.match(re);
      return !!m && !NEG.test(c.slice(0, m.index));
    });
  const flags = (v.result?.flags ?? []).filter((f) => f.level === "high" || f.kind === "risk").map((f) => f.text.toLowerCase());
  const flagged = (re: RegExp) => flags.some((t) => re.test(t) && !/\b(no|not|without)\s+(sign|evidence|indication)s?\s+of\b/.test(t));
  return {
    asbestos: flagged(/asbestos/),
    darkRoof: has(/anthracite|black (roof|tile)|slate/),
    oldMeter: flagged(/outdated meter cabinet|meter cabinet.*replace|wooden board|screw-in fuse/),
    combi: has(/combi/),
    tank: has(/tank|cylinder/),
    existingPv: has(/existing (pv|solar)|(pv|solar) (modules|system|panels) (is |are )?(already )?installed|already (has|have) (pv|solar)|equipped with pv/),
    battery: /battery|speicher/.test(said + answers),
    heatPump: /heat pump|wärmepumpe/.test(said + answers + seen),
  };
}
