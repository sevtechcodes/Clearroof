import "./Report.css";
import { useEffect, useMemo, useState } from "react";
import { blockName, sectionName } from "./sectionNames";
import { api, Evidence, Item, ItemResult, Visit } from "./api";
import { humanize, lineLabel, photoName } from "./VisitView";
import { sectionStatus } from "./ZonePanel";

type R = ItemResult & { ask?: string; hidden?: boolean };
const ANSWERABLE = new Set(["Radio", "Checkbox", "Freetext", "Image"]);
const STATUS: Record<string, string> = {
  filled: "Answered",
  conflict: "Conflict",
  needs_human: "To check",
  missing: "Missing",
};

const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : Array.isArray(v) ? (v.length ? v.join(", ") : "—") : String(v));

/**
 * Planner report: one printable document per visit (Save as PDF from the browser's print dialog).
 * Critical findings and open questions first, then every answer with its evidence, then the photos.
 */
export default function Report({ id }: { id: string }) {
  const [v, setV] = useState<Visit | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.visit(id).then(setV, (e) => setErr(e.message));
  }, [id]);

  const sections = useMemo(() => {
    if (!v) return [];
    const out: { key: string; block: string; title: string; items: Item[] }[] = [];
    for (const it of v.checklist.items) {
      const key = `${it.block}|${it.segment}`;
      let s = out.at(-1);
      if (!s || s.key !== key) out.push((s = { key, block: it.block, title: sectionName(it.block, it.segment), items: [] }));
      s.items.push(it);
    }
    return out;
  }, [v?.checklist]);

  useEffect(() => {
    if (v) document.title = `ClearRoof report · ${v.name || v.id}`;
  }, [v]);

  if (err) return <div className="rp-msg">{err}</div>;
  if (!v) return <div className="rp-msg">Preparing the report…</div>;
  if (!v.result) return <div className="rp-msg">This visit has no results yet.</div>;

  const results = v.result.items as Record<string, R>;
  const live = v.checklist.items.filter((i) => ANSWERABLE.has(i.type) && results[i.id] && !results[i.id].hidden);
  const count = (s: string) => live.filter((i) => results[i.id].status === s).length;
  const answered = count("filled");
  const pct = live.length ? Math.round((answered / live.length) * 100) : 0;
  const critical = v.result.flags.filter((f) => f.level === "high");
  const other = v.result.flags.filter((f) => f.level !== "high" && f.kind !== "missing");
  const asks = live.filter((i) => results[i.id].ask && results[i.id].status === "missing");
  const H = (t: string) => humanize(v, t);
  const evidence = (e: Evidence) =>
    e.type === "transcript" ? `${lineLabel(v, e.segment)}: “${e.quote}”` : e.type === "photo" ? photoName(v, e.file) : "Confirmed by the consultant";
  const created = v.createdAt ? new Date(v.createdAt) : null;

  return (
    <div className="rp">
      <div className="rp-toolbar no-print">
        <button className="btn primary" onClick={() => window.print()}>
          ⬇ Save as PDF / print
        </button>
        <span className="muted">In the print dialog, choose “Save as PDF”.</span>
      </div>

      <article className="rp-doc">
        <header className="rp-head">
          <div>
            <div className="rp-brand">◆ ClearRoof · Site visit report</div>
            <h1>{v.name || "Untitled visit"}</h1>
            <div className="rp-meta">
              {created && `Visit ${created.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })} · `}
              {v.checklist.name} · {v.photos.length} photo{v.photos.length === 1 ? "" : "s"} · conversation {v.transcript.length} lines
            </div>
          </div>
          <div className="rp-score">
            <b>{pct}%</b>
            <span>answered with evidence</span>
          </div>
        </header>

        <section className="rp-kpis">
          <div><b>{answered}</b><span>answered</span></div>
          <div className={count("conflict") ? "warn" : ""}><b>{count("conflict")}</b><span>conflicts</span></div>
          <div><b>{count("needs_human")}</b><span>to check</span></div>
          <div className={count("missing") ? "bad" : ""}><b>{count("missing")}</b><span>missing</span></div>
          <div className={critical.length ? "bad" : ""}><b>{critical.length}</b><span>critical findings</span></div>
        </section>

        {critical.length > 0 && (
          <section className="rp-block">
            <h2>⚠ Critical findings for the planner</h2>
            <ol className="rp-critical">
              {critical.map((f, i) => (
                <li key={i}>
                  <div>{H(f.text)}</div>
                  {f.why && <div className="rp-why">Why it matters: {f.why.length > 300 ? f.why.slice(0, 300) + "…" : f.why}</div>}
                  {!!f.sources?.length && <div className="rp-src">Sources: {f.sources.map((s) => s.title || s.url).join(" · ")}</div>}
                </li>
              ))}
            </ol>
          </section>
        )}

        {asks.length > 0 && (
          <section className="rp-block">
            <h2>Open questions for the homeowner</h2>
            <ul className="rp-asks">
              {asks.map((i) => (
                <li key={i.id}>☐ {results[i.id].ask}</li>
              ))}
            </ul>
          </section>
        )}

        {other.length > 0 && (
          <section className="rp-block">
            <h2>Other findings</h2>
            <ul className="rp-other">
              {other.map((f, i) => (
                <li key={i}>
                  <span className={`rp-lvl ${f.level}`}>{f.level}</span> {H(f.text)}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="rp-block">
          <h2>Checklist with evidence</h2>
          {sections.map((s, n) => {
            const rows = s.items.filter((i) => ANSWERABLE.has(i.type) && results[i.id] && !results[i.id].hidden);
            if (!rows.length) return null;
            const st = sectionStatus(s.items, results);
            const showBlock = n === 0 || sections[n - 1].block !== s.block;
            return (
              <div key={s.key} className="rp-section">
                {showBlock && <div className="rp-blockname">{blockName(s.block)}</div>}
                <div className="rp-sechead">
                  <h3>{s.title}</h3>
                  {st.required > 0 && (
                    <span className={"rp-sign" + (st.ready ? " ready" : "")}>
                      {st.ready ? (st.hasSignature ? "✓ Ready for signature" : "✓ Complete") : `${st.done}/${st.required} required answered`}
                    </span>
                  )}
                </div>
                <table className="rp-table">
                  <tbody>
                    {rows.map((it) => {
                      const r = results[it.id];
                      return (
                        <tr key={it.id} className={r.status}>
                          <td className="q">{it.label}</td>
                          <td className="a">
                            {it.type === "Image" ? (Array.isArray(r.value) && r.value.length ? (r.value as string[]).map((f) => photoName(v, f)).join(", ") : "—") : fmt(r.value)}
                            {r.source === "human" && <span className="rp-human"> ✓ confirmed</span>}
                          </td>
                          <td className="s">{STATUS[r.status] ?? r.status}</td>
                          <td className="e">
                            {r.evidence.slice(0, 2).map((e, k) => (
                              <div key={k}>{evidence(e)}</div>
                            ))}
                            {r.status !== "filled" && r.note && <div className="rp-note">{H(r.note)}</div>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </section>

        {v.photos.length > 0 && (
          <section className="rp-block rp-photos-page">
            <h2>Photos</h2>
            <div className="rp-photos">
              {v.photos.map((p) => (
                <figure key={p.file}>
                  <img src={api.photoUrl(v.id, p.file)} alt={photoName(v, p.file)} />
                  <figcaption>
                    <b>{photoName(v, p.file)}</b>
                    {v.triage[p.file]?.description && <span>{H(v.triage[p.file].description)}</span>}
                  </figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        <footer className="rp-foot">
          Prepared by ClearRoof from the visit's photos and conversation. Every answer shows its evidence; “confirmed” answers were
          checked by the consultant. Signatures are given by people, never by the AI. Generated {new Date().toLocaleString()}.
        </footer>
      </article>
    </div>
  );
}
