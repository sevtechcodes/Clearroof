import "dotenv/config";

const t0 = Date.now();
const res = await fetch("https://api.tavily.com/search", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.TAVILY_API_KEY}` },
  body: JSON.stringify({ query: "Germany asbestos fibre cement roof (Eternit) solar PV installation rules TRGS 519", max_results: 3, include_answer: true }),
});
const j: any = await res.json();
console.log(res.status, `${Date.now() - t0}ms`);
console.log("answer:", String(j.answer ?? j.detail ?? "").slice(0, 300));
for (const r of j.results ?? []) console.log(" -", r.title, "|", r.url);
