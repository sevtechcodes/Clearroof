import { useEffect, useMemo, useRef, useState } from "react";
import { api, Evidence, Flag, Item, ItemResult, Status, Triage, Visit } from "./api";
import HouseMap, { Zone, ZONES, zoneOfItem } from "./HouseMap";
import House3D from "./House3D";
import { DrawingLabels, DrawingView, useDrawing, WipeView } from "./Drawing";
import VoiceNote from "./VoiceNote";

const STATUS_LABEL: Record<Status, string> = {
  filled: "Filled",
  missing: "Missing",
  conflict: "Conflict",
  needs_human: "Check",
  skipped: "Signature",
};
const ATTENTION: Status[] = ["conflict", "needs_human", "missing"];

type Filter = "all" | "attention" | Status;
type Focus = { segment: number; quote?: string } | null;

const fmt = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  return String(value);
};
const sig = (r?: ItemResult) => JSON.stringify([r?.value ?? null, r?.status ?? null]);

export default function VisitView({ id }: { id: string }) {
  const [v, setV] = useState<Visit | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [tab, setTab] = useState<"flags" | "photos" | "transcript">("flags");
  const [focusSeg, setFocusSeg] = useState<Focus>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [zone, setZone] = useState<Zone | null>(null);
  const [view3d, setView3d] = useState(true);
  const prev = useRef<Visit["result"] | null>(null);

  const load = () => api.visit(id).then(setV, (e) => setErr(e.message));
  useEffect(() => {
    prev.current = null;
    load();
  }, [id]);

  const running = v?.status === "running" || !!pending;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, [running]);

  // When a run finishes, diff against the previous result: flash changed items, toast a summary.
  useEffect(() => {
    if (!v || v.status === "running") return;
    if (pending && v.status === "error") setPending(null);
    else if (pending) {
      // wait until the server has actually started+finished our change
      const lastDone = v.log.filter((l) => l.step === "done").at(-1)?.at ?? "";
      if (lastDone < pending) return;
      setPending(null);
    }
    const before = prev.current;
    const after = v.result;
    if (before && after) {
      const changed = Object.keys(after.items).filter((k) => sig(before.items[k]) !== sig(after.items[k]));
      const conf = (r?: Visit["result"]) => Object.values(r?.items ?? {}).filter((x) => x.status === "conflict").length;
      const open = (r?: Visit["result"]) => Object.values(r?.items ?? {}).filter((x) => ATTENTION.includes(x.status)).length;
      if (changed.length) {
        setFlash(new Set(changed));
        setTimeout(() => setFlash(new Set()), 2600);
        const parts = [`${changed.length} item${changed.length > 1 ? "s" : ""} updated`];
        const dc = conf(before) - conf(after);
        if (dc > 0) parts.push(`${dc} conflict${dc > 1 ? "s" : ""} resolved`);
        parts.push(`${open(after)} open`);
        showToast(parts.join(" · "));
      }
    }
    if (after) prev.current = after;
  }, [v]);

  const showToast = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(null), 3500);
  };

  const act = async (p: Promise<unknown>) => {
    setPending(new Date().toISOString());
    try {
      await p;
    } catch (e) {
      setErr((e as Error).message);
      setPending(null);
    }
  };

  const groups = useMemo(() => {
    if (!v) return [];
    const out: { key: string; block: string; segment: string; items: Item[] }[] = [];
    for (const it of v.checklist.items) {
      const last = out.at(-1);
      if (last && last.segment === it.segment && last.block === it.block) last.items.push(it);
      else out.push({ key: `${it.block}|${it.segment}|${out.length}`, block: it.block, segment: it.segment, items: [it] });
    }
    return out;
  }, [v?.checklist]);

  if (err && !v) return <div className="alert">{err}</div>;
  if (!v) return <div className="loading">Loading visit…</div>;

  const results = v.result?.items ?? {};
  const counted = Object.entries(results).filter(([, r]) => r.status !== "skipped");
  const counts = counted.reduce<Record<string, number>>((a, [, r]) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
  const openCount = ATTENTION.reduce((n, s) => n + (counts[s] ?? 0), 0);
  const readiness = counted.length ? Math.round(((counts.filled ?? 0) / counted.length) * 100) : 0;
  const high = v.result?.flags.filter((f) => f.level === "high") ?? [];
  const firstRun = !v.result;

  const showEvidence = (e: Evidence) => {
    if (e.type === "transcript") {
      setTab("transcript");
      setFocusSeg({ segment: e.segment, quote: e.quote });
    } else if (e.type === "photo") setLightbox(e.file);
  };

  const visibleItem = (it: Item) => {
    const r = results[it.id];
    if (zone && zoneOfItem(it) !== zone) return false;
    if (filter === "all") return true;
    if (!r) return false;
    if (filter === "attention") return ATTENTION.includes(r.status);
    return r.status === filter;
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ checklist: v.checklist.name, ...v.result }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `checklist-${v.id}.json`;
    a.click();
  };

  return (
    <main className="visit">
      {firstRun ? (
        <RunProgress v={v} onPhoto={setLightbox} />
      ) : (
        <>
          <div className="hero-row">
          <div className={"house-card" + (view3d ? " is3d" : "")}>
            {view3d ? (
              <House3D visit={v} active={zone} onZone={setZone} onPhoto={setLightbox} onSetItem={(itemId, value) => act(api.setItem(id, itemId, { value }))} />
            ) : (
              <>
                <HouseMap visit={v} active={zone} onZone={setZone} onPhoto={setLightbox} />
                <div className="house-hint">{zone ? <>Showing <b>{ZONES[zone].label}</b> · <button className="link light" onClick={() => setZone(null)}>show all</button></> : "Tap a zone to focus the checklist"}</div>
              </>
            )}
            <div className="view-switch">
              <button className={view3d ? "on" : ""} onClick={() => setView3d(true)}>3D</button>
              <button className={!view3d ? "on" : ""} onClick={() => setView3d(false)}>2D</button>
            </div>
          </div>
          <div className="ov-col">
          <div className="overview">
            <Ring pct={readiness} />
            <div className="ov-text">
              <div className="ov-title">
                {openCount === 0 ? "Ready for the planner" : `${openCount} item${openCount > 1 ? "s" : ""} need${openCount === 1 ? "s" : ""} your review`}
              </div>
              <div className="muted sm">
                {v.checklist.name} · {v.photos.length} photos · {v.transcript.length} conversation segments
              </div>
              <div className="chips">
                {(["all", "attention", "filled", "conflict", "needs_human", "missing"] as Filter[]).map((s) => (
                  <button key={s} className={`chip ${s} ${filter === s ? "on" : ""}`} onClick={() => setFilter(s)}>
                    {s === "all" ? "All" : s === "attention" ? "⚑ Needs attention" : STATUS_LABEL[s as Status]}{" "}
                    <b>{s === "all" ? counted.length : s === "attention" ? openCount : counts[s] ?? 0}</b>
                  </button>
                ))}
              </div>
            </div>
            <div className="ov-actions">
              <label className={"btn ghost" + (running ? " disabled" : "")}>
                📷 Add photo
                <input
                  hidden
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={running}
                  onChange={(e) => {
                    const fd = new FormData();
                    Array.from(e.target.files ?? []).forEach((f) => fd.append("photos", f));
                    act(api.addPhotos(id, fd));
                    e.target.value = "";
                  }}
                />
              </label>
              <VoiceNote
                disabled={running}
                onDone={async (wav) => {
                  try {
                    const r = await api.voice(id, wav);
                    showToast(`Heard: “${r.text.length > 80 ? r.text.slice(0, 80) + "…" : r.text}”`);
                    setPending(new Date().toISOString());
                  } catch (e) {
                    setErr((e as Error).message);
                  }
                }}
              />
              <button className="btn ghost" disabled={running} onClick={() => act(api.rerun(id))}>↻ Re-run</button>
              <button className="btn primary" onClick={exportJson}>Export for planner</button>
            </div>
          </div>

          {high.length > 0 && (
            <div className="critical">
              <span className="crit-icon">⚠</span>
              <div>
                <b>{high.length} critical finding{high.length > 1 ? "s" : ""} for the planner</b>
                <ul>
                  {high.slice(0, 4).map((f, i) => (
                    <li key={i}>{f.text.length > 140 ? f.text.slice(0, 140) + "…" : f.text}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          </div>
          </div>
        </>
      )}

      {running && !firstRun && <div className="updating"><span className="spinner" /> Updating checklist…</div>}
      {v.status === "error" && <div className="alert">Pipeline error: {v.error}</div>}
      {err && <div className="alert">{err}</div>}

      {!firstRun && (
        <div className="visit-grid">
          <nav className="outline">
            {groups.map((g, gi) => {
              const rs = g.items.map((it) => results[it.id]).filter(Boolean) as ItemResult[];
              if (!rs.length) return null;
              const showBlock = gi === 0 || groups[gi - 1].block !== g.block;
              return (
                <div key={g.key}>
                  {showBlock && <div className="ol-block">{g.block}</div>}
                  <a className="ol-seg" href={`#seg-${gi}`}>
                    <span>{g.segment.replace(`${g.block}: `, "")}</span>
                    <span className="dots">
                      {rs.map((r, i) => <i key={i} className={`dot ${r.status}`} />)}
                    </span>
                  </a>
                </div>
              );
            })}
          </nav>

          <section className="checklist">
            {groups.map((g, gi) => {
              const visible = g.items.filter(visibleItem);
              if (!visible.length) return null;
              const showBlock = gi === 0 || groups[gi - 1].block !== g.block;
              return (
                <div key={g.key} id={`seg-${gi}`} className="seg-wrap">
                  {showBlock && g.block && <h2 className="block">{g.block}</h2>}
                  <div className="segment">
                    {g.segment && g.segment !== g.block && <h3>{g.segment.replace(`${g.block}: `, "")}</h3>}
                    {visible.map((it) => (
                      <ItemRow
                        key={it.id}
                        item={it}
                        r={results[it.id]}
                        visit={v}
                        disabled={running}
                        flash={flash.has(it.id)}
                        onEvidence={showEvidence}
                        onSave={(value) => act(api.setItem(id, it.id, { value }))}
                        onClear={() => act(api.setItem(id, it.id, { clear: true }))}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
            {filter !== "all" && !groups.some((g) => g.items.some(visibleItem)) && (
              <div className="empty">🎉 Nothing here. {filter === "attention" && "Every item is resolved."}</div>
            )}
          </section>

          <aside className="side">
            <div className="tabs">
              <button className={tab === "flags" ? "on" : ""} onClick={() => setTab("flags")}>Flags <b>{v.result?.flags.length ?? 0}</b></button>
              <button className={tab === "photos" ? "on" : ""} onClick={() => setTab("photos")}>Photos <b>{v.photos.length}</b></button>
              <button className={tab === "transcript" ? "on" : ""} onClick={() => setTab("transcript")}>Conversation</button>
            </div>
            {tab === "flags" && <Flags flags={v.result?.flags ?? []} visit={v} onEvidence={showEvidence} />}
            {tab === "photos" && <Photos v={v} onOpen={setLightbox} />}
            {tab === "transcript" && <Transcript v={v} focus={focusSeg} />}
          </aside>
        </div>
      )}

      {lightbox && <Lightbox v={v} file={lightbox} onClose={() => setLightbox(null)} onNav={setLightbox} />}
      {toast && <div className="toast">✓ {toast}</div>}
    </main>
  );
}

/* ---------------- first-run progress ---------------- */

function RunProgress({ v, onPhoto }: { v: Visit; onPhoto: (f: string) => void }) {
  const triaged = Object.keys(v.triage).length;
  const has = (s: string) => v.log.some((l) => l.step.startsWith(s));
  const steps = [
    { n: 1, title: "Reading photos", sub: `${triaged}/${v.photos.length} analysed`, done: v.photos.length === 0 || triaged >= v.photos.length, active: triaged < v.photos.length },
    { n: 2, title: "Understanding the conversation", sub: v.transcript.length ? `${v.transcript.length} segments` : "no conversation", done: has("2"), active: !has("2") },
    { n: 3, title: "Cross-checking sources", sub: "photo vs. homeowner", done: has("4"), active: has("3") && !has("4") },
    { n: 4, title: "Validating evidence", sub: "quotes, options, rules", done: has("done"), active: has("4") && !has("done") },
  ];
  return (
    <div className="run">
      <h1>{v.status === "error" ? "Something went wrong" : "Filling the checklist…"}</h1>
      <div className="stepper">
        {steps.map((s) => (
          <div key={s.n} className={"st" + (s.done ? " done" : s.active ? " active" : "")}>
            <div className="st-n">{s.done ? "✓" : s.n}</div>
            <div>
              <div className="st-title">{s.title}</div>
              <div className="muted sm">{s.sub}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="run-house"><HouseMap visit={v} live onPhoto={onPhoto} /></div>
      <div className="sort-grid">
        {v.photos.map((p) => {
          const t = v.triage[p.file];
          return (
            <button key={p.file} className={"sort-card" + (t ? " in" : "") + (t && !t.quality.usable ? " bad" : "")} onClick={() => onPhoto(p.file)}>
              <img src={api.photoUrl(v.id, p.file)} />
              <div className="sort-label">
                {t ? (
                  <>
                    <span className="tag">{t.category.replace(/_/g, " ")}</span>
                    {!t.quality.usable && <span className="tag warn">retake</span>}
                    {t.risks.length > 0 && <span className="tag risk">⚠ {t.risks.length}</span>}
                  </>
                ) : (
                  <span className="scan">scanning…</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
      <div className="log-tail">{v.log.slice(-3).map((l, i) => <div key={i}><b>{l.step}</b> {l.msg}</div>)}</div>
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <div className="ring" title="Share of checklist items filled with evidence">
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r={r} className="ring-bg" />
        <circle cx="32" cy="32" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      </svg>
      <span>{pct}%</span>
    </div>
  );
}

/* ---------------- one checklist item ---------------- */

function ItemRow(props: {
  item: Item;
  r?: ItemResult;
  visit: Visit;
  disabled: boolean;
  flash: boolean;
  onEvidence: (e: Evidence) => void;
  onSave: (value: unknown) => void;
  onClear: () => void;
}) {
  const { item, r, visit, disabled } = props;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [picking, setPicking] = useState(false);

  if (item.type === "Title") return <h4 className="title-item">{item.label}</h4>;
  if (item.type === "Description") return <p className="desc-item">{item.label || item.description}</p>;

  const status = r?.status;
  const human = r?.source === "human";
  const photos = (r?.evidence ?? []).filter((e) => e.type === "photo") as Extract<Evidence, { type: "photo" }>[];
  const quotes = (r?.evidence ?? []).filter((e) => e.type === "transcript") as Extract<Evidence, { type: "transcript" }>[];
  const arr = Array.isArray(r?.value) ? (r!.value as string[]) : [];

  const chooseRadio = (o: string) => !disabled && o !== r?.value && props.onSave(o);
  const toggleBox = (o: string) => !disabled && props.onSave(arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o]);

  return (
    <div className={`item ${status ?? "pending"}${props.flash ? " flash" : ""}`}>
      <div className="item-head">
        <div className="item-label">{item.label}</div>
        <div className="row">
          {typeof r?.confidence === "number" && !human && item.type !== "Image" && status !== "missing" && (
            <span className="conf" title="Model confidence"><i style={{ width: `${Math.round(r.confidence * 100)}%` }} />{Math.round(r.confidence * 100)}%</span>
          )}
          {status && <span className={`chip ${human ? "human" : status}`}>{human ? "✓ Confirmed" : STATUS_LABEL[status]}</span>}
        </div>
      </div>

      {/* Value / inline controls */}
      {item.type === "Radio" && item.options.length > 0 && (
        <div className="optchips">
          {item.options.map((o) => (
            <button key={o} disabled={disabled} className={"opt" + (r?.value === o ? " sel" : "")} onClick={() => chooseRadio(o)}>
              {o}
            </button>
          ))}
        </div>
      )}
      {item.type === "Checkbox" && item.options.length > 0 && (
        <div className="optchips">
          {item.options.map((o) => (
            <button key={o} disabled={disabled} className={"opt box" + (arr.includes(o) ? " sel" : "")} onClick={() => toggleBox(o)}>
              <span className="tick">{arr.includes(o) ? "☑" : "☐"}</span> {o}
            </button>
          ))}
        </div>
      )}
      {item.type === "Freetext" &&
        (editing ? (
          <div className="editor">
            <textarea autoFocus rows={2} value={draft} onChange={(e) => setDraft(e.target.value)} />
            <div className="row">
              <button className="btn primary sm" onClick={() => (props.onSave(draft), setEditing(false))}>Save</button>
              <button className="btn ghost sm" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </div>
        ) : (
          <button className="freetext" disabled={disabled} onClick={() => (setDraft(String(r?.value ?? "")), setEditing(true))}>
            {r?.value ? String(r.value) : <span className="muted">Click to add an answer…</span>}
            <span className="pen">✎</span>
          </button>
        ))}
      {item.type === "Image" && (
        <div className="slot">
          {arr.map((f) => {
            const t = visit.triage[f];
            return (
              <button key={f} className={"slot-img" + (t && !t.quality.usable ? " bad" : "")} onClick={() => props.onEvidence({ type: "photo", file: f })} title={f}>
                <img src={api.photoUrl(visit.id, f)} />
                {t && !t.quality.usable && <span className="badge">retake</span>}
              </button>
            );
          })}
          <button className="slot-add" disabled={disabled} onClick={() => setPicking(!picking)}>{arr.length ? "＋" : "＋ Assign photo"}</button>
        </div>
      )}
      {item.type === "Image" && picking && (
        <div className="picker">
          {visit.photos.map((p) => (
            <button
              key={p.file}
              className={"pick" + (arr.includes(p.file) ? " sel" : "")}
              onClick={() => props.onSave(arr.includes(p.file) ? arr.filter((x) => x !== p.file) : [...arr, p.file])}
            >
              <img src={api.photoUrl(visit.id, p.file)} />
            </button>
          ))}
        </div>
      )}
      {item.type === "Signature" && <div className="sigbox">Signed by the homeowner on site</div>}

      {/* Conflict: the two sides next to each other */}
      {status === "conflict" && !human && (photos.length > 0 || quotes.length > 0) && (
        <div className="versus">
          <div className="vs-side">
            <div className="vs-h">📷 Photos show</div>
            {photos.length ? photos.map((e, i) => (
              <button key={i} className="vs-ev" onClick={() => props.onEvidence(e)}>
                <img src={api.photoUrl(visit.id, e.file)} />
                <span>{e.detail ?? e.file}</span>
              </button>
            )) : <span className="muted sm">No photo evidence</span>}
          </div>
          <div className="vs-mid">vs</div>
          <div className="vs-side">
            <div className="vs-h">💬 Homeowner said</div>
            {quotes.length ? quotes.map((e, i) => (
              <button key={i} className="vs-ev quote" onClick={() => props.onEvidence(e)}>
                <span className="seg">#{e.segment}</span> “{e.quote}”
              </button>
            )) : <span className="muted sm">Nothing said</span>}
          </div>
        </div>
      )}

      {r?.note && !(human) && <div className={`note ${status}`}>{status === "missing" ? "⚑ " : status === "needs_human" ? "? " : status === "conflict" ? "⇄ " : ""}{r.note}</div>}

      {/* Evidence chips (non-conflict) */}
      {status !== "conflict" && item.type !== "Image" && !!r?.evidence?.length && (
        <div className="evidence">
          {r.evidence.map((e, i) =>
            e.type === "photo" ? (
              <button key={i} className="ev photo" onClick={() => props.onEvidence(e)} title={e.detail}>
                <img src={api.photoUrl(visit.id, e.file)} /> {e.detail ? (e.detail.length > 60 ? e.detail.slice(0, 60) + "…" : e.detail) : e.file}
              </button>
            ) : e.type === "transcript" ? (
              <button key={i} className="ev quote" onClick={() => props.onEvidence(e)}>
                <span className="seg">#{e.segment}</span> “{e.quote}”
              </button>
            ) : (
              <span key={i} className="ev human">✓ Confirmed by you</span>
            ),
          )}
          {human && <button className="link" disabled={disabled} onClick={props.onClear}>↺ Undo, let AI decide</button>}
        </div>
      )}
      {status === "conflict" && !human && <div className="hint">Pick the correct answer above to resolve.</div>}
    </div>
  );
}

/* ---------------- side panels ---------------- */

function Flags({ flags, visit, onEvidence }: { flags: Flag[]; visit: Visit; onEvidence: (e: Evidence) => void }) {
  if (!flags.length) return <p className="muted pad">No flags. Nothing for the planner to watch out for.</p>;
  const label = (id?: string) => visit.checklist.items.find((i) => i.id === id)?.label;
  const icon: Record<string, string> = { conflict: "⇄", missing: "⚑", risk: "⚠", quality: "◐", overlooked: "👁" };
  return (
    <div className="flags">
      {flags.map((f, i) => (
        <div key={i} className={`flag ${f.level}`}>
          <div className="flag-head">
            <span className="ficon">{icon[f.kind] ?? "•"}</span>
            <span className={`lvl ${f.level}`}>{f.level}</span>
            <span className="kind">{f.kind}</span>
          </div>
          <div className="ftext">{f.text}</div>
          {f.itemId && label(f.itemId) && <div className="muted sm">→ {label(f.itemId)}</div>}
          {(f.why || f.sources?.length) && (
            <details className="why">
              <summary>🔎 Why this matters</summary>
              {f.why && <p>{f.why.length > 420 ? f.why.slice(0, 420) + "…" : f.why}</p>}
              {f.sources?.map((s) => (
                <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{s.title || new URL(s.url).hostname}<span>{new URL(s.url).hostname}</span></a>
              ))}
            </details>
          )}
          {!!f.evidence?.length && (
            <div className="evidence">
              {f.evidence.map((e, j) =>
                e.type === "photo" ? (
                  <button key={j} className="ev photo" onClick={() => onEvidence(e)}>
                    <img src={api.photoUrl(visit.id, e.file)} /> {e.file}
                  </button>
                ) : e.type === "transcript" ? (
                  <button key={j} className="ev quote" onClick={() => onEvidence(e)}>#{e.segment}</button>
                ) : null,
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Photos({ v, onOpen }: { v: Visit; onOpen: (f: string) => void }) {
  const slotLabel = (id: string) => v.checklist.items.find((i) => i.id === id)?.label ?? id;
  return (
    <div className="photos">
      {v.photos.map((p) => {
        const t = v.triage[p.file];
        return (
          <button key={p.file} className={"photo-card" + (t && !t.quality.usable ? " bad" : "")} onClick={() => onOpen(p.file)}>
            <img src={api.photoUrl(v.id, p.file)} />
            <div className="pc-body">
              <div className="pc-title">{p.file}</div>
              {t ? (
                <>
                  <div className="row wrap">
                    <span className="tag">{t.category.replace(/_/g, " ")}</span>
                    {t.quality.issues.map((q) => <span key={q} className="tag warn">{q}</span>)}
                  </div>
                  <div className="sm muted">{t.slots.length ? "→ " + t.slots.map(slotLabel).join(", ") : "Not assigned to a slot"}</div>
                </>
              ) : <div className="muted sm">Analysing…</div>}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function Highlight({ text, quote }: { text: string; quote?: string }) {
  if (!quote) return <>{text}</>;
  const i = text.toLowerCase().indexOf(quote.toLowerCase().replace(/[.…]+$/, "").trim());
  if (i < 0) return <mark>{text}</mark>;
  const q = quote.replace(/[.…]+$/, "").trim();
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function Transcript({ v, focus }: { v: Visit; focus: Focus }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector(".focus")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focus]);
  if (!v.transcript.length) return <p className="muted pad">No conversation for this visit.</p>;
  // Named transcripts say "Consultant"; Reonic's say "Speaker 1" (the consultant opens the visit).
  const isConsultant = (s: string) => /consult|install|sales|tech|berater|^speaker 1$/i.test(s);
  return (
    <div className="transcript" ref={ref}>
      {v.transcript.map((s) => {
        const f = focus?.segment === s.index;
        return (
          <div key={s.index} className={"bubble-row" + (isConsultant(s.speaker) ? " left" : " right") + (f ? " focus" : "") + (/voice note/i.test(s.speaker) ? " voice-b" : "")}>
            <div className="bubble">
              <div className="b-meta"><b>{s.speaker}</b> <span>#{s.index}{s.time ? ` · ${s.time}` : ""}</span></div>
              <div>{f ? <Highlight text={s.text} quote={focus?.quote} /> : s.text}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Lightbox({ v, file, onClose, onNav }: { v: Visit; file: string; onClose: () => void; onNav: (f: string) => void }) {
  const t: Triage | undefined = v.triage[file];
  const idx = v.photos.findIndex((p) => p.file === file);
  const go = (d: number) => onNav(v.photos[(idx + d + v.photos.length) % v.photos.length].file);
  useEffect(() => {
    const k = (e: KeyboardEvent) => (e.key === "Escape" ? onClose() : e.key === "ArrowRight" ? go(1) : e.key === "ArrowLeft" ? go(-1) : null);
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  const slotLabel = (id: string) => v.checklist.items.find((i) => i.id === id)?.label ?? id;
  // Photo ↔ F13 drawing. The mode survives paging through photos.
  const [mode, setMode] = useState<"photo" | "compare" | "drawing">("compare");
  const [blueprint, setBlueprint] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const { d, retry } = useDrawing(v.id, file, true);
  return (
    <div className="lb" onClick={onClose}>
      <div className="lb-box" onClick={(e) => e.stopPropagation()}>
        <div className={"lb-img mode-" + mode + (blueprint ? " blueprint" : "")}>
          {mode === "photo" && <img src={api.photoUrl(v.id, file)} />}
          {mode === "compare" && <WipeView photoUrl={api.photoUrl(v.id, file)} d={d} highlight={hover} onRetry={retry} />}
          {mode === "drawing" && <div className="lb-drawing"><DrawingView d={d} highlight={hover} onRetry={retry} /></div>}
          <div className="lb-modes">
            {(["photo", "compare", "drawing"] as const).map((m) => (
              <button key={m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>
                {m === "photo" ? "📷 Photo" : m === "compare" ? "⇆ Compare" : <>✏ Drawing{d?.risky?.length ? <i className="lb-dot" /> : null}</>}
              </button>
            ))}
            {mode !== "photo" && (
              <button className={"lb-style" + (blueprint ? " on" : "")} onClick={() => setBlueprint((b) => !b)} title="Restyle the vector drawing">
                📐 Blueprint
              </button>
            )}
          </div>
          <button className="lb-nav l" onClick={() => go(-1)}>‹</button>
          <button className="lb-nav r" onClick={() => go(1)}>›</button>
        </div>
        <div className="lb-info">
          <div className="row between">
            <b className="pc-title">{file}</b>
            <button className="link" onClick={onClose}>✕</button>
          </div>
          {t ? (
            <>
              <div className="row wrap">
                <span className="tag">{t.category.replace(/_/g, " ")}</span>
                <span className={"tag " + (t.quality.usable ? "ok" : "warn")}>{t.quality.usable ? "usable" : "retake needed"}</span>
                {t.quality.issues.map((q) => <span key={q} className="tag warn">{q}</span>)}
              </div>
              <p>{t.description}</p>
              {t.slots.length > 0 && (
                <>
                  <h4>Sorted into</h4>
                  <ul>{t.slots.map((s) => <li key={s}>{slotLabel(s)}</li>)}</ul>
                </>
              )}
              {t.observations.length > 0 && (
                <>
                  <h4>What the copilot sees</h4>
                  <ul>{t.observations.map((o, i) => <li key={i}>{o.fact} <span className="muted sm">{Math.round(o.confidence * 100)}%</span></li>)}</ul>
                </>
              )}
              {t.risks.length > 0 && (
                <>
                  <h4>Risks</h4>
                  <ul className="risks">{t.risks.map((r, i) => <li key={i}>⚠ {r}</li>)}</ul>
                </>
              )}
            </>
          ) : <p className="muted">Not analysed yet.</p>}
          <DrawingLabels d={d} onHover={(l) => (setHover(l), l && mode === "photo" && setMode("compare"))} />
        </div>
      </div>
    </div>
  );
}
