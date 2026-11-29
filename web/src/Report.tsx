import "./Report.css";
import { useEffect, useMemo, useState } from "react";
import { blockName, sectionName } from "./sectionNames";
import { api, Approval, Evidence, Item, ItemResult, Visit } from "./api";
import { humanize, lineLabel, photoName } from "./VisitView";
import { sectionStatus } from "./ZonePanel";
import { openItems } from "./questions";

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
  const [review, setReview] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.visit(id).then(setV, (e) => setErr(e.message));
  }, [id]);

  /** A correction re-validates on the server without an AI call; wait for that run, then show the new report. */
  const correct = async (itemId: string, body: { value?: unknown; clear?: boolean }) => {
    if (!v) return;
    setBusy(true);
    setErr("");
    try {
      const before = v.runs ?? 0;
      await api.setItem(v.id, itemId, body);
      for (let k = 0; k < 40; k++) {
        await new Promise((r) => setTimeout(r, 400));
        const nv = await api.visit(id);
        if (nv.status !== "running" && (nv.runs ?? 0) > before) {
          setV(nv);
          break;
        }
      }
      setEditing(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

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

  if (err && !v) return <div className="rp-msg">{err}</div>;
  if (!v) return <div className="rp-msg">Preparing the report…</div>;
  if (!v.result) return <div className="rp-msg">This visit has no results yet.</div>;

  const results = v.result.items as Record<string, R>;
  const live = v.checklist.items.filter((i) => ANSWERABLE.has(i.type) && results[i.id] && !results[i.id].hidden);
  const count = (s: string) => live.filter((i) => results[i.id].status === s).length;
  const answered = count("filled");
  const pct = live.length ? Math.round((answered / live.length) * 100) : 0;
  const critical = v.result.flags.filter((f) => f.level === "high");
  const other = v.result.flags.filter((f) => f.level !== "high" && f.kind !== "missing");
  const open3 = openItems(v);
  const H = (t: string) => humanize(v, t);
  const evidence = (e: Evidence) =>
    e.type === "transcript" ? `${lineLabel(v, e.segment)}: “${e.quote}”` : e.type === "photo" ? photoName(v, e.file) : "Confirmed by the consultant";
  const created = v.createdAt ? new Date(v.createdAt) : null;
  const open = live.length - answered;
  const approvals = v.approvals ?? [];
  const final = (["consultant", "planner"] as const).every((r) => approvals.some((a) => a.role === r && a.valid));

  return (
    <div className="rp">
      <div className="rp-toolbar no-print">
        <button className={"btn " + (review ? "primary" : "ghost")} onClick={() => (setReview((x) => !x), setEditing(null))}>
          {review ? "✓ Done reviewing" : "✎ Review & correct"}
        </button>
        <button className="btn ghost" onClick={() => window.print()}>
          ⬇ Save as PDF / print
        </button>
        <span className="muted">{review ? "Click ✎ next to an answer to correct it. The report updates right away." : "In the print dialog, choose “Save as PDF”."}</span>
        {busy && <span className="rp-busy">Updating…</span>}
        {err && <span className="rp-err">{err}</span>}
      </div>

      <article className="rp-doc">
        <header className="rp-head">
          <div>
            <div className="rp-brand">
              ◆ ClearRoof · Site visit report <span className={"rp-state " + (final ? "final" : "draft")}>{final ? "Final · approved" : "Draft"}</span>
            </div>
            <h1>{v.name || "Untitled visit"}</h1>
            <div className="rp-meta">
              {created && `Visit ${created.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })} · `}
              {v.checklist.name} · {v.photos.length} photo{v.photos.length === 1 ? "" : "s"} · conversation {v.transcript.length} lines
            </div>
          </div>
          <div className="rp-score" style={{ "--pct": pct } as React.CSSProperties}>
            <b>{pct}%</b>
            <span>answered with evidence</span>
          </div>
        </header>

        <section className="rp-kpis">
          <div className="ok"><b>{answered}</b><span>answered</span></div>
          <div className={count("conflict") ? "warn" : "zero"}><b>{count("conflict")}</b><span>conflicts</span></div>
          <div className={count("needs_human") ? "info" : "zero"}><b>{count("needs_human")}</b><span>to check</span></div>
          <div className={count("missing") ? "bad" : "zero"}><b>{count("missing")}</b><span>missing</span></div>
          <div className={critical.length ? "bad" : "zero"}><b>{critical.length}</b><span>critical findings</span></div>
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

        {(open3.homeowner.length > 0 || open3.photo.length > 0 || open3.team.length > 0) && (
          <section className="rp-block">
            <h2>Still open</h2>
            <div className="rp-open-grid">
              {open3.homeowner.length > 0 && (
                <div className="rp-open-col">
                  <h4>💬 Questions for the homeowner <b>{open3.homeowner.length}</b></h4>
                  <ul className="rp-asks">
                    {open3.homeowner.map((q) => (
                      <li key={q.item.id}>☐ {q.text}</li>
                    ))}
                  </ul>
                </div>
              )}
              {open3.photo.length > 0 && (
                <div className="rp-open-col">
                  <h4>📷 Photos still needed <b>{open3.photo.length}</b></h4>
                  <ul className="rp-photo-asks">
                    {open3.photo.map((q) => (
                      <li key={q.item.id}>{q.text}</li>
                    ))}
                  </ul>
                </div>
              )}
              {open3.team.length > 0 && (
                <div className="rp-open-col">
                  <h4>🔧 For the consultant to check on site <b>{open3.team.length}</b></h4>
                  <ul className="rp-photo-asks team">
                    {open3.team.map((q) => (
                      <li key={q.item.id}>{q.text}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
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
                            {editing === it.id ? (
                              <Editor item={it} value={r.value} busy={busy} onSave={(value) => correct(it.id, { value })} onCancel={() => setEditing(null)} />
                            ) : (
                              <>
                                {it.type === "Image" ? (Array.isArray(r.value) && r.value.length ? (r.value as string[]).map((f) => photoName(v, f)).join(", ") : "—") : fmt(r.value)}
                                {r.source === "human" && <span className="rp-human"> ✓ confirmed</span>}
                                {review && it.type !== "Image" && (
                                  <span className="no-print rp-edit">
                                    <button className="link" disabled={busy} onClick={() => setEditing(it.id)} title="Correct this answer">
                                      ✎
                                    </button>
                                    {r.source === "human" && (
                                      <button className="link" disabled={busy} onClick={() => correct(it.id, { clear: true })} title="Undo your correction">
                                        ↺
                                      </button>
                                    )}
                                  </span>
                                )}
                              </>
                            )}
                          </td>
                          <td className="s"><span className={"rp-pill " + r.status}>{STATUS[r.status] ?? r.status}</span></td>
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

        <section className="rp-block rp-approve">
          <h2>Final review</h2>
          {open > 0 && (
            <p className="rp-open no-print">
              {open} answer{open > 1 ? "s are" : " is"} still open. You can approve anyway, or correct them above first.
            </p>
          )}
          <div className="rp-sign-grid">
            {(["consultant", "planner"] as const).map((role) => (
              <ApproveBox key={role} visitId={v.id} role={role} approval={approvals.find((a) => a.role === role)} onChange={(list) => setV({ ...v, approvals: list })} />
            ))}
          </div>
          <p className="rp-sign-note">Any correction after an approval cancels it, so an approved report always matches its checklist.</p>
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

/** Inline correction of one answer: options for Radio/Checkbox, a text field for Freetext. */
function Editor({ item, value, busy, onSave, onCancel }: { item: Item; value: unknown; busy: boolean; onSave: (v: unknown) => void; onCancel: () => void }) {
  const [text, setText] = useState(typeof value === "string" ? value : value == null ? "" : String(value));
  const [picked, setPicked] = useState<Set<string>>(new Set(Array.isArray(value) ? (value as string[]) : []));
  if (item.type === "Radio")
    return (
      <div className="rp-editor">
        {item.options.map((o) => (
          <button key={o} className={"rp-opt" + (value === o ? " on" : "")} disabled={busy} onClick={() => onSave(o)}>
            {o}
          </button>
        ))}
        <button className="link" onClick={onCancel}>Cancel</button>
      </div>
    );
  if (item.type === "Checkbox")
    return (
      <div className="rp-editor">
        {item.options.map((o) => (
          <button key={o} className={"rp-opt" + (picked.has(o) ? " on" : "")} disabled={busy} onClick={() => setPicked((p) => { const n = new Set(p); n.has(o) ? n.delete(o) : n.add(o); return n; })}>
            {o}
          </button>
        ))}
        <button className="btn primary sm" disabled={busy} onClick={() => onSave(item.options.filter((o) => picked.has(o)))}>Save</button>
        <button className="link" onClick={onCancel}>Cancel</button>
      </div>
    );
  return (
    <form className="rp-editor" onSubmit={(e) => (e.preventDefault(), onSave(text.trim()))}>
      <input autoFocus value={text} maxLength={300} onChange={(e) => setText(e.target.value)} />
      <button className="btn primary sm" disabled={busy || !text.trim()}>Save</button>
      <button type="button" className="link" onClick={onCancel}>Cancel</button>
    </form>
  );
}

/** One approval: who approved as consultant or planner, and whether it still matches the checklist. */
function ApproveBox({ visitId, role, approval, onChange }: { visitId: string; role: Approval["role"]; approval?: Approval; onChange: (a: Approval[]) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const title = role === "consultant" ? "Consultant (site visit)" : "Planner";
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const approve = (n: string) => api.approve(visitId, role, n).then((r) => onChange(r.approvals), (e) => setErr(e.message));
  return (
    <div className={"rp-sign-box" + (approval?.valid ? " ok" : approval ? " stale" : "")}>
      <div className="rp-sign-role">{title}</div>
      {approval?.valid ? (
        <>
          <div className="rp-sign-name">✓ Approved by {approval.name}</div>
          <div className="rp-sign-at">{when(approval.at)}</div>
          <button className="link no-print" onClick={() => api.unapprove(visitId, role).then((r) => onChange(r.approvals))}>Withdraw approval</button>
        </>
      ) : (
        <>
          {approval && <div className="rp-sign-stale">Changed after {approval.name} approved it ({when(approval.at)}). Please check and approve again.</div>}
          <div className="rp-sign-line print-only">Not approved yet</div>
          <form className="rp-sign-form no-print" onSubmit={(e) => (e.preventDefault(), name.trim() && approve(name.trim()))}>
            <input value={name} maxLength={60} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
            <button className="btn primary sm" disabled={!name.trim()}>Approve</button>
          </form>
          {err && <div className="rp-err">{err}</div>}
        </>
      )}
    </div>
  );
}
