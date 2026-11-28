import { Flag, Visit } from "../types.js";

/**
 * Step 5 — "Why this matters" (Tavily). For the most important flags, look up current guidance on the web
 * (e.g. asbestos rules for PV mounting, meter cabinet standards) and attach a short answer plus sources.
 * Cached per query, capped, and fully optional: without TAVILY_API_KEY the step is skipped.
 */
const MAX_LOOKUPS = 4;

const RULE_QUERIES: { re: RegExp; q: string }[] = [
  { re: /asbest/i, q: "Germany asbestos fibre cement roof (Eternit) solar PV installation rules TRGS 519" },
  { re: /meter cabinet/i, q: "Germany old meter cabinet (Zählerschrank) replacement required for PV or heat pump VDE-AR-N 4100" },
  { re: /hot water tank/i, q: "heat pump requires hot water storage tank when replacing combi boiler" },
];

async function tavily(query: string): Promise<{ why: string; sources: { title: string; url: string }[] } | null> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return null;
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, search_depth: "basic", max_results: 3, include_answer: true }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const j = (await res.json()) as { answer?: string; results?: { title: string; url: string }[] };
  return {
    why: (j.answer ?? "").trim(),
    sources: (j.results ?? []).slice(0, 3).map((r) => ({ title: r.title, url: r.url })),
  };
}

export async function research(v: Visit, flags: Flag[], log: (m: string) => void): Promise<void> {
  if (!process.env.TAVILY_API_KEY) return;
  v.research ??= {};
  const targets = flags
    .filter((f) => f.level === "high" || f.kind === "risk")
    .map((f) => ({ f, q: RULE_QUERIES.find((r) => r.re.test(f.text))?.q ?? f.lookup }))
    .filter((t): t is { f: Flag; q: string } => !!t.q)
    .slice(0, MAX_LOOKUPS);

  // One search per distinct question, even if several flags share it.
  const queries = [...new Set(targets.map((t) => t.q))].filter((q) => !v.research![q]);
  await Promise.all(
    queries.map(async (q) => {
      try {
        const r = await tavily(q);
        if (r) v.research![q] = r;
        log(`looked up: ${q}`);
      } catch (err) {
        log(`lookup failed (${(err as Error).message}): ${q}`);
      }
    }),
  );
  for (const { f, q } of targets) {
    const r = v.research![q];
    if (r) Object.assign(f, { lookup: q, why: r.why, sources: r.sources });
  }
}
