import { useEffect, useMemo, useRef, useState } from "react";
import { api, Evidence, Flag, Item, ItemResult, Status, Triage, Visit } from "./api";
import HouseMap, { Zone, ZONES } from "./HouseMap";
import House3D from "./House3D";
import { SafeView, webglAvailable } from "./SafeView";
import ZonePanel, { SectionBadge } from "./ZonePanel";
import { DrawingLabels, DrawingView, useDrawing, WipeView } from "./Drawing";
import VoiceNote from "./VoiceNote";
import "./VisitFixes.css";
import { shrinkAll } from "./resize";
import { blockName, sectionLook, sectionName } from "./sectionNames";
import RouteLegend from "./RouteLegend";
import { houseRoutes } from "./houseRoutes";
import { houseFacts } from "./houseFacts";
import { buildFollowUp, FollowUpCard, FollowUpDialog } from "./FollowUp";

const STATUS_LABEL: Record<Status, string> = {
  filled: "Answered",
  missing: "Missing",
  conflict: "Conflict",
  needs_human: "To check",
  skipped: "Signature",
};
const STATUS_HELP: Record<string, string> = {
  all: "Every question in this checklist",
  attention: "Conflicts, answers to check and missing answers",
  filled: "Answered with evidence from a photo or the conversation",
  conflict: "Photo and conversation disagree: pick the right answer",
  needs_human: "The AI is unsure or has no evidence: please confirm",
  missing: "Nothing in the photos or conversation: ask the homeowner",
};

/** Server fields this view uses beyond the shared api types. */
type R = ItemResult & { ask?: string; hidden?: boolean };
const runsOf = (v: Visit | null) => (v as (Visit & { runs?: number }) | null)?.runs ?? 0;

/** "Photo 3 · meter cabinet" instead of "Gemini_Generated_Image_1l7ird….jpeg". */
export function photoName(v: Visit, file: string): string {
  const i = v.photos.findIndex((p) => p.file === file);
  const cat = v.triage[file]?.category;
  return `Photo ${i + 1}${cat && cat !== "error" && cat !== "other" ? ` · ${cat.replace(/_/g, " ")}` : ""}`;
}
/** Replace photo file names in AI text with readable names. */
export function humanize(v: Visit, text: string): string {
  let out = text;
  for (const p of v.photos) out = out.split(p.file).join(photoName(v, p.file));
  out = out.replace(/\b(the )?(photos?|image|picture) (?=Photo \d)/gi, "");
  return out
    .replace(/\(segment #?(\d+)\)/gi, "(line $1)")
    .replace(/\b(transcript )?segments? #?(\d+)/gi, "line $2")
    .replace(/\btranscript #(\d+)/gi, "line $1")
    .replace(/(^|[\s(\/,])#(\d{1,4})\b/g, "$1line $2");
}
const safeHost = (u: string) => {
  try {
    const url = new URL(u);
    return /^https?:$/.test(url.protocol) ? url.hostname : null;
  } catch {
    return null;
  }
};
const ATTENTION: Status[] = ["conflict", "needs_human", "missing"];
/** Outline summary: most urgent first, answered last (matches the legend colours). */
const OUTLINE_ORDER = ["missing", "conflict", "needs_human", "filled"] as const;
const OUTLINE_WORD: Record<string, string> = { missing: "missing", conflict: "conflict", needs_human: "to check" };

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
  // ?zone=roof opens that zone's panel directly (handy for links and demos).
  const [zone, setZone] = useState<Zone | null>(() => {
    const z = new URLSearchParams(location.search).get("zone");
    return z && z in ZONES ? (z as Zone) : null;
  });
  // 3D only where the browser supports WebGL; any 3D failure falls back to the 2D house.
  const [has3d, setHas3d] = useState(() => webglAvailable());
  const [view3d, setView3d] = useState(has3d);
  const [allCritical, setAllCritical] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState(false);
  const saveName = async () => {
    if (nameDraft === null) return;
    try {
      const r = await api.renameVisit(id, nameDraft);
      setV((x) => (x ? { ...x, name: r.name ?? undefined } : x));
      setNameDraft(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const prev = useRef<Visit["result"] | null>(null);

  const load = () =>
    api.visit(id).then(
      (x) => (setV(x), setErr("")),
      (e) => setErr(e.message),
    );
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
    if (pending !== null) {
      // Wait until the server has finished a run that started after our action (run counter, no clocks).
      if (runsOf(v) <= Number(pending)) return;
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
    setPending(String(runsOf(v)));
    setErr("");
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
  const ready = openCount === 0 && high.length === 0 && v.status !== "error";
  const title = ready
    ? "Ready for the planner"
    : openCount === 0
      ? `All answered · ${high.length} critical finding${high.length > 1 ? "s" : ""} to pass on`
      : `${openCount} question${openCount > 1 ? "s" : ""} need${openCount === 1 ? "s" : ""} your review`;
  const todo = buildFollowUp(v);
  /** Show one item in the checklist: clear filters so it is rendered, then scroll to it and flash it. */
  const jumpTo = (itemId: string) => {
    setFollowUp(false);
    setFilter("all");
    setZone(null);
    setTimeout(() => {
      document.getElementById(`item-${itemId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      setFlash(new Set([itemId]));
      setTimeout(() => setFlash(new Set()), 2600);
    }, 50);
  };
  const segVisible = (g: { items: Item[] }) => g.items.some((it) => results[it.id] && visibleItem(it));

  const showEvidence = (e: Evidence) => {
    if (e.type === "transcript") {
      setTab("transcript");
      setFocusSeg({ segment: e.segment, quote: e.quote });
    } else if (e.type === "photo") setLightbox(e.file);
  };

  const visibleItem = (it: Item) => {
    const r = results[it.id];
    if (filter === "all") return true;
    if (!r) return false;
    if (filter === "attention") return ATTENTION.includes(r.status);
    return r.status === filter;
  };

  /** Export for the planner: answers in Reonic's ids (item + selected part ids), plus evidence and flags. */
  const exportJson = () => {
    const answers = v.checklist.items
      .filter((it) => results[it.id] && !["Title", "Description"].includes(it.type))
      .map((it) => {
        const r = results[it.id] as R;
        const opts = (it as Item & { optionIds?: string[] }).optionIds;
        const picked = Array.isArray(r.value) ? (r.value as string[]) : r.value != null ? [String(r.value)] : [];
        const [itemId, partId] = it.id.split("__");
        return {
          itemId,
          ...(partId ? { partId } : {}),
          type: it.type,
          question: it.label,
          status: r.status,
          confirmedBy: r.source === "human" ? "user" : "ai",
          ...(it.type === "Radio" || it.type === "Checkbox"
            ? { selectedPartIds: opts ? picked.map((t) => opts[it.options.indexOf(t)]).filter(Boolean) : [], selected: picked }
            : it.type === "Image"
              ? { attachments: picked }
              : { text: r.value ?? null }),
          evidence: r.evidence.map((e) => (e.type === "photo" ? { ...e, name: photoName(v, e.file) } : e)),
          ...(r.note ? { note: humanize(v, r.note) } : {}),
          ...(r.ask ? { askHomeowner: r.ask } : {}),
        };
      });
    const doc = { format: "clearroof/reonic-checklist-answers@1", checklist: v.checklist.name, visitId: v.id, exportedAt: new Date().toISOString(), answers, flags: v.result?.flags ?? [] };
    const url = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `clearroof-${v.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <main className="visit">
      {firstRun ? (
        <RunProgress v={v} onPhoto={setLightbox} onRerun={() => act(api.rerun(id))} />
      ) : (
        <>
          <div className="hero-row">
          <div className={"house-card" + (view3d ? " is3d" : "")}>
            {view3d && has3d ? (
              <SafeView
                fallback={<HouseMap visit={v} active={zone} onZone={setZone} onPhoto={setLightbox} />}
                onError={() => (setHas3d(false), setView3d(false))}
              >
                <House3D visit={v} active={zone} onZone={setZone} onPhoto={setLightbox} onSetItem={(itemId, value) => act(api.setItem(id, itemId, { value }))} />
              </SafeView>
            ) : (
              <>
                <HouseMap visit={v} active={zone} onZone={setZone} onPhoto={setLightbox} />
                <RouteLegend routes={houseRoutes(v, houseFacts(v))} active={zone} onZone={setZone} />
                <div className="house-hint">{zone ? <>Showing <b>{ZONES[zone].label}</b> · <button className="link light" onClick={() => setZone(null)}>show all</button></> : "Tap a zone to open its details"}</div>
              </>
            )}
            {has3d && <div className="view-switch">
              <button className={view3d ? "on" : ""} onClick={() => setView3d(true)}>3D</button>
              <button className={!view3d ? "on" : ""} onClick={() => setView3d(false)}>2D</button>
            </div>}
          </div>
          {zone ? (
            <ZonePanel
              visit={v}
              zone={zone}
              onClose={() => setZone(null)}
              onPhoto={setLightbox}
              onEvidence={showEvidence}
              photoName={(f) => photoName(v, f)}
              humanize={(t) => humanize(v, t)}
              renderItem={(it) => (
                <ItemRow
                  item={it}
                  r={results[it.id]}
                  visit={v}
                  disabled={running}
                  flash={flash.has(it.id)}
                  onEvidence={showEvidence}
                  onSave={(value) => act(api.setItem(id, it.id, { value }))}
                  onClear={() => act(api.setItem(id, it.id, { clear: true }))}
                />
              )}
            />
          ) : (
          <div className="ov-col">
          <div className="overview">
            <Ring pct={readiness} />
            <div className="ov-text">
              <div className="vname">
                {nameDraft === null ? (
                  <>
                    <b>{v.name || "Untitled visit"}</b>
                    <button className="link" onClick={() => setNameDraft(v.name ?? "")} aria-label="Rename visit">
                      ✎ {v.name ? "Rename" : "Add customer or address"}
                    </button>
                  </>
                ) : (
                  <form onSubmit={(e) => (e.preventDefault(), saveName())} className="row">
                    <input autoFocus maxLength={120} value={nameDraft} placeholder="Customer or address" onChange={(e) => setNameDraft(e.target.value)} />
                    <button className="btn primary sm">Save</button>
                    <button type="button" className="btn ghost sm" onClick={() => setNameDraft(null)}>Cancel</button>
                  </form>
                )}
              </div>
              <div className="ov-title">{title}</div>
              <div className="muted sm">
                {readiness}% answered · {v.photos.length} photo{v.photos.length === 1 ? "" : "s"} · {v.transcript.length ? `conversation (${v.transcript.length} lines)` : "no conversation"}
              </div>
              <div className="chips">
                {(["all", "attention", "filled", "conflict", "needs_human", "missing"] as Filter[]).map((s) => (
                  <button key={s} className={`chip ${s} ${filter === s ? "on" : ""}`} onClick={() => setFilter(s)} title={STATUS_HELP[s]}>
                    {s === "all" ? "All" : s === "attention" ? "⚑ Needs your attention" : STATUS_LABEL[s as Status]}{" "}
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
                    const list = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    act(
                      shrinkAll(list).then((small) => {
                        const fd = new FormData();
                        small.forEach((f) => fd.append("photos", f));
                        return api.addPhotos(id, fd);
                      }),
                    );
                  }}
                />
              </label>
              <VoiceNote
                disabled={running}
                onDone={async (wav) => {
                  // Lock the page before the upload: transcription can take a while.
                  setPending(String(runsOf(v)));
                  try {
                    const r = await api.voice(id, wav);
                    showToast(`Heard: “${r.text.length > 80 ? r.text.slice(0, 80) + "…" : r.text}”`);
                  } catch (e) {
                    setErr((e as Error).message);
                    setPending(null);
                  }
                }}
              />
              <button className="btn ghost" disabled={running} onClick={() => act(api.rerun(id))}>↻ Re-run</button>
              <a
                className={"btn primary" + (running || v.status === "error" ? " disabled" : "")}
                href={`?visit=${encodeURIComponent(v.id)}&report=1`}
                target="_blank"
                rel="noreferrer"
                title="A printable report for the planner (save as PDF)"
              >
                📄 Planner report
              </a>
              <button className="btn ghost" disabled={running || v.status === "error"} onClick={exportJson} title="Answers with Reonic's item and option ids, evidence and flags (JSON)">
                ⬇ Export JSON
              </button>
            </div>
          </div>

          <FollowUpCard list={todo} pct={readiness} onOpen={() => setFollowUp(true)} />

          {high.length > 0 && (
            <div className="critical">
              <span className="crit-icon">⚠</span>
              <div>
                <b>{high.length} critical finding{high.length > 1 ? "s" : ""} for the planner</b>
                <ul>
                  {(allCritical ? high : high.slice(0, 3)).map((f, i) => {
                    const t = humanize(v, f.text);
                    return <li key={i}>{allCritical || t.length <= 160 ? t : t.slice(0, 160) + "…"}</li>;
                  })}
                </ul>
                {high.length > 3 || high.some((f) => humanize(v, f.text).length > 160) ? (
                  <button className="link crit-more" onClick={() => setAllCritical((x) => !x)}>
                    {allCritical ? "Show less" : `Show all ${high.length}`}
                  </button>
                ) : null}
              </div>
            </div>
          )}
          </div>
          )}
          </div>
        </>
      )}

      {running && !firstRun && <div className="updating"><span className="spinner" /> Updating checklist…</div>}
      {v.status === "error" && !firstRun && (
        <div className="alert">
          The last update failed: {v.error}{" "}
          <button className="link" onClick={() => act(api.rerun(id))}>Try again</button>
        </div>
      )}
      {err && <div className="alert">{err}</div>}

      {!firstRun && (
        <div className="visit-grid">
          <nav className="outline" aria-label="Checklist sections">
            <div className="ol-legend">
              <span><i className="dot missing" /> missing</span>
              <span><i className="dot conflict" /> conflict</span>
              <span><i className="dot needs_human" /> to check</span>
              <span><i className="dot filled" /> answered</span>
            </div>
            {groups.map((g, gi) => {
              const rs = g.items.map((it) => results[it.id]).filter((r): r is R => !!r && !(r as R).hidden && r.status !== "skipped");
              if (!rs.length || !segVisible(g)) return null;
              const showBlock = gi === 0 || groups[gi - 1].block !== g.block;
              const count: Record<string, number> = {};
              for (const r of rs) count[r.status] = (count[r.status] ?? 0) + 1;
              count.filled ??= 0;
              const open = rs.length - count.filled;
              return (
                <div key={g.key}>
                  {showBlock && <div className="ol-block">{blockName(g.block)}</div>}
                  <a className="ol-seg" href={`#seg-${gi}`}>
                    <span className="ol-row">
                      <span className="ol-name">{sectionName(g.block, g.segment)}</span>
                      <span className="ol-count">{count.filled}/{rs.length}</span>
                    </span>
                    <span className="ol-bar" aria-hidden="true">
                      {OUTLINE_ORDER.map((st) => count[st] ? <i key={st} className={st} style={{ flexGrow: count[st] }} /> : null)}
                    </span>
                    <span className={"ol-sum " + (OUTLINE_ORDER.find((st) => count[st]) ?? "filled")}>
                      {open ? OUTLINE_ORDER.filter((st) => st !== "filled" && count[st]).map((st) => `${count[st]} ${OUTLINE_WORD[st]}`).join(" · ") : "✓ all answered"}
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
                  {showBlock && g.block && <h2 className="block">{blockName(g.block)}</h2>}
                  <div className="segment">
                    {g.segment && g.segment !== g.block && (
                      <div className="seg-head">
                        <h3 className="sec-title" style={{ "--sec": sectionLook(g.block, g.segment).color } as React.CSSProperties}>
                          <span className="sec-icon">{sectionLook(g.block, g.segment).icon}</span>
                          {sectionName(g.block, g.segment)}
                        </h3>
                        <SectionBadge items={g.items} results={results} />
                      </div>
                    )}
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
              <button className={tab === "flags" ? "on" : ""} onClick={() => setTab("flags")} title="Everything the planner should know">Findings <b>{v.result?.flags.length ?? 0}</b></button>
              <button className={tab === "photos" ? "on" : ""} onClick={() => setTab("photos")}>Photos <b>{v.photos.length}</b></button>
              <button className={tab === "transcript" ? "on" : ""} onClick={() => setTab("transcript")}>Conversation</button>
            </div>
            {tab === "flags" && <Flags flags={v.result?.flags ?? []} visit={v} onEvidence={showEvidence} />}
            {tab === "photos" && <Photos v={v} onOpen={setLightbox} />}
            {tab === "transcript" && <Transcript v={v} focus={focusSeg} />}
          </aside>
        </div>
      )}

      {followUp && <FollowUpDialog v={v} list={todo} onClose={() => setFollowUp(false)} onJump={jumpTo} />}
      {lightbox && <Lightbox v={v} file={lightbox} onClose={() => setLightbox(null)} onNav={setLightbox} />}
      {toast && <div className="toast">✓ {toast}</div>}
    </main>
  );
}

/* ---------------- first-run progress ---------------- */

function RunProgress({ v, onPhoto, onRerun }: { v: Visit; onPhoto: (f: string) => void; onRerun: () => void }) {
  const triaged = Object.keys(v.triage).length;
  const has = (s: string) => v.log.some((l) => l.step.startsWith(s));
  const started = v.log.find((l) => l.step === "start")?.at;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const secs = started ? Math.max(0, Math.round((now - Date.parse(started)) / 1000)) : 0;
  const steps = [
    { n: 1, title: "Reading photos", sub: v.photos.length ? `${Math.min(triaged, v.photos.length)}/${v.photos.length} analysed` : "no photos", done: v.photos.length === 0 || triaged >= v.photos.length, active: triaged < v.photos.length },
    { n: 2, title: "Understanding the conversation", sub: v.transcript.length ? `${v.transcript.length} lines` : "no conversation", done: has("2"), active: !has("2") },
    { n: 3, title: "Cross-checking", sub: "photos vs. homeowner", done: has("4"), active: has("3") && !has("4") },
    { n: 4, title: "Validating", sub: "quotes, options, rules", done: has("5") || has("done"), active: has("4") && !has("5") && !has("done") },
    { n: 5, title: "Why it matters", sub: "rules behind critical findings", done: has("done"), active: (has("5") || has("4")) && !has("done") },
  ];
  const stuck = v.status === "idle" || v.status === "error";
  if (stuck)
    return (
      <div className="run">
        <h1>{v.status === "error" ? "This visit could not be finished" : "This visit was interrupted"}</h1>
        <p className="muted">{v.status === "error" ? v.error : "The server restarted while the checklist was being filled."}</p>
        <button className="btn primary" onClick={onRerun}>↻ Fill the checklist again</button>
      </div>
    );
  return (
    <div className="run">
      <h1>Filling the checklist…</h1>
      <p className="muted run-eta">
        {secs ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")} · ` : ""}Usually under a minute, depending on the number of photos and the length of the conversation.
      </p>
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
    </div>
  );
}

function Ring({ pct }: { pct: number }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <div className="ring" title="Share of questions answered with evidence" aria-label={`${pct}% answered`}>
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

  const rr = r as R | undefined;
  // Clicking the AI's own answer confirms it (unless a human already confirmed it).
  const chooseRadio = (o: string) => !disabled && (o !== r?.value || !human) && props.onSave(o);
  if (rr?.hidden)
    return (
      <div className="item hidden-item">
        <div className="item-label">{item.label}</div>
        <div className="muted sm">Not needed for this house (hidden by a rule in the checklist).</div>
      </div>
    );
  const toggleBox = (o: string) => !disabled && props.onSave(arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o]);

  return (
    <div id={`item-${item.id}`} className={`item ${status ?? "pending"}${props.flash ? " flash" : ""}`}>
      <div className="item-head">
        <div className="item-label">{item.label}</div>
        <div className="row">
          {typeof r?.confidence === "number" && !human && item.type !== "Image" && status !== "missing" && (
            <span className="conf" title="How sure the AI is about this answer"><i style={{ width: `${Math.round(r.confidence * 100)}%` }} />{Math.round(r.confidence * 100)}%</span>
          )}
          {status && (
            <span className={`chip ${human ? "human" : status}`} title={human ? "Confirmed by you" : STATUS_HELP[status]}>
              {human ? "✓ Confirmed" : STATUS_LABEL[status]}
            </span>
          )}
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
              <button key={f} className={"slot-img" + (t && !t.quality.usable ? " bad" : "")} onClick={() => props.onEvidence({ type: "photo", file: f })} title={photoName(visit, f)}>
                <img src={api.photoUrl(visit.id, f)} alt={photoName(visit, f)} />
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
              disabled={disabled}
              className={"pick" + (arr.includes(p.file) ? " sel" : "")}
              onClick={() => props.onSave(arr.includes(p.file) ? arr.filter((x) => x !== p.file) : [...arr, p.file])}
            >
              <img src={api.photoUrl(visit.id, p.file)} alt={photoName(visit, p.file)} />
            </button>
          ))}
        </div>
      )}
      {item.type === "Signature" && <div className="sigbox">{r?.note ?? "Signed on site"}</div>}

      {/* Conflict: the two sides next to each other */}
      {status === "conflict" && !human && (photos.length > 0 || quotes.length > 0) && (
        <div className="versus">
          <div className="vs-side">
            <div className="vs-h">📷 Photos show</div>
            {photos.length ? photos.map((e, i) => (
              <button key={i} className="vs-ev" onClick={() => props.onEvidence(e)}>
                <img src={api.photoUrl(visit.id, e.file)} alt={photoName(visit, e.file)} />
                <span>{e.detail ? humanize(visit, e.detail) : photoName(visit, e.file)}</span>
              </button>
            )) : <span className="muted sm">No photo evidence</span>}
          </div>
          <div className="vs-mid">vs</div>
          <div className="vs-side">
            <div className="vs-h">💬 Homeowner said</div>
            {quotes.length ? quotes.map((e, i) => (
              <button key={i} className="vs-ev quote" onClick={() => props.onEvidence(e)}>
                <span className="seg">line {e.segment}</span> “{e.quote}”
              </button>
            )) : <span className="muted sm">Nothing said</span>}
          </div>
        </div>
      )}

      {r?.note && !human && item.type !== "Signature" && (
        <div className={`note ${status}`}>
          {status === "missing" ? "⚑ " : status === "needs_human" ? "? " : status === "conflict" ? "⇄ " : ""}
          {humanize(visit, r.note)}
        </div>
      )}
      {rr?.ask && status === "missing" && !human && (
        <div className="ask">
          <span>
            <b>Ask the homeowner:</b> “{rr.ask}”
          </span>
          <button className="link" onClick={() => navigator.clipboard?.writeText(rr.ask!)} title="Copy the question">
            Copy
          </button>
        </div>
      )}
      {status === "needs_human" && !human && r?.value != null && item.type !== "Radio" && (
        <button className="link confirm" disabled={disabled} onClick={() => props.onSave(r.value)}>
          ✓ The AI's answer is right
        </button>
      )}

      {/* Evidence chips (non-conflict) */}
      {status !== "conflict" && item.type !== "Image" && !!r?.evidence?.length && (
        <div className="evidence">
          {r.evidence.map((e, i) =>
            e.type === "photo" ? (
              <button key={i} className="ev photo" onClick={() => props.onEvidence(e)} title={e.detail}>
                <img src={api.photoUrl(visit.id, e.file)} alt="" /> {e.detail ? (e.detail.length > 60 ? e.detail.slice(0, 60) + "…" : e.detail) : photoName(visit, e.file)}
              </button>
            ) : e.type === "transcript" ? (
              <button key={i} className="ev quote" onClick={() => props.onEvidence(e)}>
                <span className="seg">line {e.segment}</span> “{e.quote}”
              </button>
            ) : (
              <span key={i} className="ev human">✓ Confirmed by you</span>
            ),
          )}
          {human && <button className="link" disabled={disabled} onClick={props.onClear}>↺ Undo, let AI decide</button>}
        </div>
      )}
      {status === "conflict" && !human && <div className="hint">Pick the correct answer above to resolve.</div>}
      {item.type === "Image" && human && (
        <button className="link" disabled={disabled} onClick={props.onClear}>
          ↺ Undo, let AI decide
        </button>
      )}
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
          <div className="ftext">{humanize(visit, f.text)}</div>
          {f.itemId && label(f.itemId) && <div className="muted sm">→ {label(f.itemId)}</div>}
          {(f.why || f.sources?.length) && (
            <details className="why">
              <summary>🔎 Why this matters</summary>
              {f.why && <p>{f.why.length > 420 ? f.why.slice(0, 420) + "…" : f.why}</p>}
              {f.sources?.map((s) => {
                const host = safeHost(s.url);
                return host ? (
                  <a key={s.url} href={s.url} target="_blank" rel="noreferrer">
                    {s.title || host}
                    <span>{host}</span>
                  </a>
                ) : null;
              })}
            </details>
          )}
          {!!f.evidence?.length && (
            <div className="evidence">
              {f.evidence.map((e, j) =>
                e.type === "photo" ? (
                  <button key={j} className="ev photo" onClick={() => onEvidence(e)}>
                    <img src={api.photoUrl(visit.id, e.file)} alt="" /> {photoName(visit, e.file)}
                  </button>
                ) : e.type === "transcript" ? (
                  <button key={j} className="ev quote" onClick={() => onEvidence(e)}>line {e.segment}</button>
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
            <img src={api.photoUrl(v.id, p.file)} alt={photoName(v, p.file)} />
            <div className="pc-body">
              <div className="pc-title" title={p.file}>{photoName(v, p.file)}</div>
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
              <div className="b-meta"><b>{s.speaker}</b> <span>line {s.index}{s.time ? ` · ${s.time}` : ""}</span></div>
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
          {mode === "photo" && <img src={api.photoUrl(v.id, file)} alt={photoName(v, file)} />}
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
          <button className="lb-nav l" onClick={() => go(-1)} aria-label="Previous photo">‹</button>
          <button className="lb-nav r" onClick={() => go(1)} aria-label="Next photo">›</button>
        </div>
        <div className="lb-info">
          <div className="row between">
            <b className="pc-title" title={file}>{photoName(v, file)}</b>
            <button className="link" onClick={onClose} aria-label="Close">✕</button>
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
