import { useEffect, useState } from "react";
import { ChecklistLibrary, checklistFacts, SOURCE_LABEL } from "./ChecklistLibrary";
import { api, ChecklistEntry, Samples, SavedConversation, VisitSummary } from "./api";
import HouseMap from "./HouseMap";
import VoiceNote, { toWav } from "./VoiceNote";
import Camera from "./Camera";
import { shrinkAll } from "./resize";
import "./VisitFixes.css";

/** Human names for the demo visits (folder names are for developers). */
const CASE_NAMES: Record<string, [string, string]> = {
  "case-01-asbestos-old-meter": ["Asbestos roof & old meter cabinet", "Test visit · hidden risks"],
  "case-02-clean-modern-house": ["Modern house, no surprises", "Test visit · must not invent problems"],
  "case-03-combi-boiler-bad-photos": ["Combi boiler & poor photos", "Test visit · conflicts and retakes"],
  "t1-becker-gas-boiler-1959": ["Reonic visit 1 · gas boiler, 1959 house", "Reonic checklist & real transcript"],
  "t2-fischer-oil-solar-thermal": ["Reonic visit 2 · oil heating & solar thermal", "Reonic checklist & real transcript"],
  "t3-hoffmann-oil-terraced": ["Reonic visit 3 · oil heating, terraced house", "Reonic checklist & real transcript"],
};
const caseKey = (c: string) => c.split("/").pop()!;
const caseTitle = (c: string) =>
  CASE_NAMES[caseKey(c)]?.[0] ?? caseKey(c).replace(/^case-\d+-?/, "").replace(/-/g, " ").replace(/^\w/, (m) => m.toUpperCase());
const caseSub = (c: string) => CASE_NAMES[caseKey(c)]?.[1];

/** Dropdown label for a checklist / transcript file in data/. */
const CONVERSATION_NAMES: Record<string, string> = {
  "wallbox-battery-new-build": "Wallbox & battery · new build 2015",
  "heritage-half-timbered-house": "Listed half-timbered house · oil heating",
  "flat-roof-bungalow-heat-pump-first": "Flat-roof bungalow · heat pump first",
  "unsure-homeowner-corrections": "Unsure homeowner · the invoice beats guesses",
};
const fileLabel = (p: string) => {
  if (/reonic\/checklist\//.test(p)) return "Reonic example checklist";
  const conv = p.match(/^conversations\/([^/]+)\.transcript\.json$/);
  if (conv) return CONVERSATION_NAMES[conv[1]] ?? conv[1].replace(/-/g, " ");
  const t = p.match(/transcript-(\d+)\.json$/);
  if (t) return `Reonic conversation ${t[1]}`;
  const m = p.match(/cases\/([^/]+)\//);
  if (m) return /checklist/.test(p) ? "ClearRoof test checklist (short)" : `Test conversation · ${caseTitle(m[1])}`;
  return p.split("/").pop()!.replace(/\.json$/, "");
};
const pickTranscripts = (all: string[]) => all.filter((t) => !/reonic\/cases\//.test(t));

export default function Setup({ onCreated, mode = "home", onNew, onVisits }: { onCreated: (id: string) => void; mode?: "home" | "visits" | "new"; onNew?: () => void; onVisits?: () => void }) {
  const [samples, setSamples] = useState<Samples | null>(null);
  const [checklist, setChecklist] = useState("");
  const [lists, setLists] = useState<ChecklistEntry[]>([]);
  const [libOpenCl, setLibOpenCl] = useState(false);
  const [checklistFile, setChecklistFile] = useState<File | null>(null);
  const [conv, setConv] = useState(""); // "" | "sample:<path in data/>" | "saved:<name>.json"
  const [saved, setSaved] = useState<SavedConversation[]>([]);
  const [transcriptText, setTranscriptText] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | false>(false);
  const [error, setError] = useState("");
  const [visitName, setVisitName] = useState("");
  const [mine, setMine] = useState<VisitSummary[] | null>(null);
  const [showAllMine, setShowAllMine] = useState(false);
  useEffect(() => {
    api.visits().then(setMine, () => setMine([]));
  }, []);
  const [drag, setDrag] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [camOpen, setCamOpen] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [media, setMedia] = useState<{ id: number; name: string; state: "working" | "done" | "error"; savedAs?: string }[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.samples().then((s) => {
      setSamples(s);
    }, (e) => setError(e.message));
    // Checklist library: the app's checklists (Reonic's first) and your uploaded ones.
    api.checklists().then((l) => {
      setLists(l);
      if (l[0]) setChecklist(l[0].id);
    }, (e) => setError(e.message));
    refreshSaved();
  }, []);

  const refreshSaved = () => api.conversations().then(setSaved, () => {});

  const caseFiles = (c: string) => ({
    checklist: samples!.checklists.find((x) => x.startsWith(c + "/")) ?? "",
    transcript: samples!.transcripts.find((x) => x.startsWith(c + "/")) ?? "",
    images: samples!.images.filter((x) => x.startsWith(c + "/")),
  });

  const start = async (fd: FormData, label: string) => {
    setBusy(label);
    setError("");
    try {
      const { id } = await api.createVisit(fd);
      onCreated(id);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const startCase = (c: string) => {
    const f = caseFiles(c);
    const fd = new FormData();
    fd.append("checklist", f.checklist);
    fd.append("name", caseTitle(c));
    if (f.transcript) fd.append("transcript", f.transcript);
    fd.append("sampleImages", JSON.stringify(f.images));
    start(fd, c);
  };

  const stamp = () => new Date().toISOString().slice(0, 16).replace("T", "-").replace(":", "");

  /** Save the pasted text as a conversation JSON, select it in the dropdown and clear the box. */
  const savePasted = async () => {
    setSaving(true);
    setError("");
    try {
      const c = await api.saveConversation(`pasted-${stamp()}`, transcriptText);
      await refreshSaved();
      setConv("saved:" + c.name);
      setTranscriptText("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const submit = async () => {
    const fd = new FormData();
    if (visitName.trim()) fd.append("name", visitName.trim());
    if (checklistFile) fd.append("checklistFile", checklistFile);
    else fd.append("checklist", checklist.startsWith("sample:") ? checklist.slice(7) : checklist);
    if (transcriptText.trim()) {
      fd.append("transcriptText", transcriptText);
      api.saveConversation(`pasted-${stamp()}`, transcriptText).then(refreshSaved, () => {}); // keep a copy in the list
    } else if (conv.startsWith("saved:")) fd.append("conversation", conv.slice(6));
    else if (conv.startsWith("sample:")) fd.append("transcript", conv.slice(7));
    fd.append("sampleImages", JSON.stringify([...picked]));
    const small = await shrinkAll(uploads);
    // HEIC that this browser could not convert (e.g. Chrome): say so instead of silently dropping it.
    const heic = small.filter((f) => /\.(heic|heif)$/i.test(f.name) || /hei[cf]/i.test(f.type));
    if (heic.length) {
      setError(
        `${heic.length} iPhone photo${heic.length > 1 ? "s are" : " is"} in HEIC format, which this browser cannot convert. ` +
          `Export as JPEG (or set iPhone camera to "Most Compatible") and add ${heic.length > 1 ? "them" : "it"} again.`,
      );
    }
    small.filter((f) => !heic.includes(f)).forEach((f) => fd.append("photos", f));
    start(fd, "custom");
  };

  const addFiles = (list: FileList | null) => {
    const imgs = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    setUploads((u) => [...u, ...imgs]);
  };

  /**
   * Transcribe a recording / uploaded file. The server saves the text as <media name>.json; it then
   * appears in the dropdown and is selected. Each file gets a row in the card's list.
   */
  const withMedia = async (name: string, source: "recording" | "upload", work: () => Promise<Blob>) => {
    const id = Date.now() + Math.random();
    setMedia((m) => [...m, { id, name, state: "working" }]);
    const mark = (state: "done" | "error", savedAs?: string) => setMedia((m) => m.map((x) => (x.id === id ? { ...x, state, savedAs } : x)));
    setError("");
    try {
      const r = await api.transcribe(await work(), name, source);
      await refreshSaved();
      setConv("saved:" + r.conversation.name);
      mark("done", r.conversation.name);
    } catch (e) {
      setError((e as Error).message);
      mark("error");
    }
  };

  const transcribeWav = (wav: Blob) => withMedia(`recording-${stamp()}`, "recording", async () => wav);

  const transcribeFile = async (file: File | undefined) => {
    if (!file) return;
    setMediaBusy(true);
    await withMedia(file.name, "upload", () =>
      toWav(file).catch(() => {
        throw new Error(`Couldn't read the audio track of ${file.name}. Try an MP3, M4A, WAV, MP4 or WebM file.`);
      }),
    );
    setMediaBusy(false);
  };

  const removeSaved = async (name: string) => {
    if (!confirm(`Delete ${name} from your conversations?`)) return;
    await api.deleteConversation(name).catch((e) => setError(e.message));
    if (conv === "saved:" + name) setConv("");
    refreshSaved();
  };

  const toggle = (img: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(img) ? n.delete(img) : n.add(img);
      return n;
    });

  const photoCount = picked.size + uploads.length;
  const hasConversation = !!(conv || transcriptText.trim());
  const hasChecklist = !!(checklist || checklistFile);
  const ready = hasChecklist && (photoCount > 0 || hasConversation);
  const selectedSaved = conv.startsWith("saved:") ? saved.find((c) => c.name === conv.slice(6)) : undefined;
  const srcIcon = (c: SavedConversation) => (c.source === "recording" ? "🎙" : c.source === "upload" ? "🎬" : "📝");

  return (
    <main className="setup">
      {mode === "home" && (
      <>
      <section className="hero setup-hero">
        <div>
          <div className="eyebrow">ClearRoof · Site Visit Copilot for Reonic</div>
          <h1>From site visit to a filled checklist, <em>with proof for every answer.</em></h1>
          <p>
            ClearRoof reads the photos and the conversation of a home visit, fills the installer checklist with evidence for each answer,
            and flags what nobody should miss: an asbestos roof, an outdated meter cabinet, a photo nobody took.
          </p>
          <div className="home-cta">
            <button className="btn primary lg" onClick={onNew}>+ Start a new visit</button>
            <button className="btn ghost lg on-dark" onClick={onVisits}>See all visits →</button>
          </div>
          <div className="stats">
            <div className="stat"><b>3 steps</b><span>checklist → conversation → photos, then start</span></div>
            <div className="stat"><b>100%</b><span>answers with evidence</span></div>
          </div>
        </div>
        <HouseMap />
      </section>

      <section className="home-steps">
        <h2>Start a visit in 3 steps</h2>
        <div className="home-steps-grid">
          <div className="home-step">
            <span className="hs-n">1</span>
            <h3>📋 Choose the checklist</h3>
            <p>Pick the checklist that fits the purpose of the visit: solar, heat pump or both. Reonic's checklist is ready, and you can upload your own in the checklist library.</p>
          </div>
          <div className="home-step">
            <span className="hs-n">2</span>
            <h3>💬 Add the conversation</h3>
            <p>Talk live on site, record it, upload a recording, paste the transcript, or add the homeowner's messages and emails. More can be added later, during the review.</p>
          </div>
          <div className="home-step">
            <span className="hs-n">3</span>
            <h3>📷 Add photos and start</h3>
            <p>Take photos with the camera or upload them, in any order: ClearRoof sorts them into the right places. Then press "Run checklist" and review the result.</p>
          </div>
        </div>
        <div className="home-steps-cta">
          <button className="btn primary lg" onClick={onNew}>+ Start a new visit</button>
          <span className="muted">or try one of the <button className="link" onClick={onVisits}>demo visits</button></span>
        </div>
      </section>
      </>
      )}

      {mode === "visits" && (
      <>
      <h1 className="page-title">All visits</h1>


      {!!mine?.length && (
        <section className="cases mine">
          <div className="mine-head">
            <h2>My visits</h2>
            {mine.length > 6 && (
              <button className="link" onClick={() => setShowAllMine((x) => !x)}>
                {showAllMine ? "Show fewer" : `Show all ${mine.length}`}
              </button>
            )}
          </div>
          <div className="mine-grid">
            {(showAllMine ? mine : mine.slice(0, 6)).map((m) => (
              <button key={m.id} className="mine-card" onClick={() => onCreated(m.id)}>
                <div className="mine-cover">
                  {m.cover ? <img src={api.photoUrl(m.id, m.cover)} alt="" loading="lazy" /> : <span>💬</span>}
                </div>
                <div className="mine-body">
                  <div className="mine-title">{m.name || "Untitled visit"}</div>
                  <div className="muted sm">
                    {new Date(m.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} ·{" "}
                    {m.photos} photo{m.photos === 1 ? "" : "s"}
                  </div>
                  <div className="mine-stats">
                    {m.status === "running" ? (
                      <span className="chip needs_human">Filling…</span>
                    ) : m.status === "error" ? (
                      <span className="chip missing">Failed</span>
                    ) : (
                      <>
                        <span className="chip filled">{m.answered}% answered</span>
                        {m.open > 0 && <span className="chip conflict">{m.open} to review</span>}
                        {m.critical > 0 && <span className="chip missing">⚠ {m.critical}</span>}
                      </>
                    )}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {!!samples?.cases.length && (
        <section className="cases">
          <h2>Demo visits</h2>
          <div className="case-grid">
            {samples.cases.map((c) => {
              const f = caseFiles(c);
              return (
                <button key={c} className="case-card" disabled={!!busy} onClick={() => startCase(c)}>
                  <div className="case-thumbs">
                    {f.images.slice(0, 4).map((i) => <img key={i} src={api.dataUrl(i)} alt="" />)}
                    {!f.images.length && <div className="case-noimg">Conversation only</div>}
                  </div>
                  <div className="case-body">
                    <div className="case-title">{caseTitle(c)}</div>
                    <div className="muted sm">
                      {caseSub(c) ? `${caseSub(c)} · ` : ""}
                      {f.images.length ? `${f.images.length} photos` : "no photos"}
                    </div>
                  </div>
                  <span className="case-go">{busy === c ? "Starting…" : "Run →"}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      </>
      )}

      {error && <div className="alert">{error}</div>}

      {mode === "new" && (
      <section className="custom">
        <h2>New visit</h2>
        <label className="visit-name">
          <span>Customer or address</span>
          <input
            type="text"
            maxLength={120}
            placeholder="e.g. Fischer · Lindenweg 4, Potsdam"
            value={visitName}
            onChange={(e) => setVisitName(e.target.value)}
          />
        </label>
        <div className="steps3">
          <div className="card">
            <div className="step-n">1</div>
            <h3>Checklist</h3>
            <select value={checklist} onChange={(e) => setChecklist(e.target.value)}>
              {(["reonic", "test", "mine"] as const).map((src) => {
                const group = lists.filter((l) => l.source === src);
                return group.length ? (
                  <optgroup key={src} label={src === "mine" ? "My uploaded checklists" : src === "reonic" ? "Reonic" : "Test"}>
                    {group.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
              {!lists.length && <option value="">Loading checklists…</option>}
            </select>
            {lists.find((l) => l.id === checklist) && (
              <div className="muted sm cl-facts">
                {SOURCE_LABEL[lists.find((l) => l.id === checklist)!.source]} · {checklistFacts(lists.find((l) => l.id === checklist)!)}
              </div>
            )}
            <button className="file-link link" onClick={() => setLibOpenCl(true)}>
              📚 Checklist library · upload your own
            </button>
            {libOpenCl && (
              <ChecklistLibrary
                lists={lists}
                selected={checklist}
                onClose={() => setLibOpenCl(false)}
                onPick={setChecklist}
                onChanged={(l, sel) => (setLists(l), sel && setChecklist(sel))}
              />
            )}
          </div>

          <div className="card">
            <div className="step-n">2</div>
            <h3>Conversation</h3>
            <select value={conv} onChange={(e) => setConv(e.target.value)} disabled={!!transcriptText.trim()}>
              <option value="">— none —</option>
              {saved.length > 0 && (
                <optgroup label="My conversations">
                  {saved.map((c) => (
                    <option key={c.name} value={"saved:" + c.name}>
                      {srcIcon(c)} {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {(
                [
                  ["Reonic's real conversations", (t: string) => t.startsWith("reonic/")],
                  ["More example visits", (t: string) => t.startsWith("conversations/")],
                  ["Test visits (with photos)", (t: string) => t.startsWith("cases/")],
                ] as const
              ).map(([label, test]) => {
                const group = pickTranscripts(samples?.transcripts ?? []).filter(test);
                return group.length ? (
                  <optgroup key={label} label={label}>
                    {group.map((t) => <option key={t} value={"sample:" + t}>{fileLabel(t)}</option>)}
                  </optgroup>
                ) : null;
              })}
            </select>
            {selectedSaved && !transcriptText.trim() && (
              <div className="conv-preview">
                <div className="cp-head">
                  <b>{srcIcon(selectedSaved)} {selectedSaved.name}</b>
                  <span className="muted">{selectedSaved.segments} line{selectedSaved.segments === 1 ? "" : "s"}{selectedSaved.media ? ` · from ${selectedSaved.media}` : ""}</span>
                  <button className="fl-x" title="Delete this saved conversation" onClick={() => removeSaved(selectedSaved.name)}>🗑</button>
                </div>
                <div className="cp-text">{selectedSaved.preview}</div>
              </div>
            )}
            <textarea placeholder={"…or paste it here\nConsultant: How do you heat your water?\nHomeowner: …"} value={transcriptText} onChange={(e) => setTranscriptText(e.target.value)} rows={3} />
            {transcriptText.trim() && (
              <div className="conv-actions">
                <button className="btn sm" disabled={saving} onClick={savePasted}>{saving ? "Saving…" : "💾 Save to my conversations"}</button>
                <button className="btn ghost sm" onClick={() => setTranscriptText("")}>Clear</button>
              </div>
            )}
            <div className="conv-actions">
              <label className={"btn sm" + (mediaBusy ? " disabled" : "")}>
                {mediaBusy ? <><span className="spinner dark" /> Transcribing…</> : "⬆ Upload audio / video"}
                <input hidden type="file" accept="audio/*,video/*" disabled={mediaBusy} onChange={(e) => (transcribeFile(e.target.files?.[0]), (e.target.value = ""))} />
              </label>
              <VoiceNote variant="panel" label="🎙 Record" disabled={mediaBusy} onDone={transcribeWav} />
            </div>
            {media.length > 0 && (
              <ul className="file-list">
                {media.map((m) => (
                  <li key={m.id} className={m.state}>
                    <span className="fl-icon">{m.state === "working" ? <span className="spinner dark" /> : m.state === "done" ? "✓" : "✕"}</span>
                    <span className="fl-name" title={m.name}>{m.name}</span>
                    <span className="fl-state">{m.state === "working" ? "transcribing…" : m.state === "done" ? `saved as ${m.savedAs}` : "failed"}</span>
                    {m.state !== "working" && <button className="fl-x" title="Remove from list" onClick={() => setMedia((x) => x.filter((y) => y.id !== m.id))}>×</button>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div
            className={"card drop" + (drag ? " over" : "")}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), addFiles(e.dataTransfer.files))}
          >
            <div className="step-n">3</div>
            <h3>Photos</h3>
            <div className="drop-icon">⇪</div>
            <div className="sm">Drop photos here, or</div>
            <div className="photo-actions">
              <button className="btn sm" onClick={() => setCamOpen(true)}>📷 Take photo</button>
              <button className="btn sm" disabled={!samples?.images.length} onClick={() => setLibOpen(true)}>🖼 Browse photos</button>
            </div>
            <div className="muted sm">Any order, any quality: the copilot sorts them.</div>
            {photoCount > 0 && (
              <ul className="file-list" onClick={(e) => e.stopPropagation()}>
                {uploads.map((f, i) => (
                  <li key={"u" + i} className="done">
                    <span className="fl-icon">{f.name.startsWith("camera-") ? "📷" : "⬆"}</span>
                    <span className="fl-name" title={f.name}>{f.name}</span>
                    <button className="fl-x" title="Remove" onClick={() => setUploads((u) => u.filter((_, j) => j !== i))}>×</button>
                  </li>
                ))}
                {[...picked].map((img) => (
                  <li key={img} className="done">
                    <span className="fl-icon">🖼</span>
                    <span className="fl-name" title={img}>{img.split("/").pop()}</span>
                    <button className="fl-x" title="Remove" onClick={() => toggle(img)}>×</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {camOpen && <Camera onShot={(f) => setUploads((u) => [...u, f])} onClose={() => setCamOpen(false)} />}

        {libOpen && samples && (
          <div className="lb" onClick={() => setLibOpen(false)}>
            <div className="lib-modal" onClick={(e) => e.stopPropagation()}>
              <div className="row lib-head">
                <h3>Sample photo library <span className="muted">({picked.size} selected of {samples.images.length})</span></h3>
                <button className="btn ghost sm" onClick={() => setPicked(new Set(samples.images))}>Select all</button>
                <button className="btn ghost sm" onClick={() => setPicked(new Set())}>Clear</button>
                <button className="btn primary sm" onClick={() => setLibOpen(false)}>Done</button>
              </div>
              <div className="thumbs">
                {samples.images.map((img) => (
                  <button key={img} className={"thumb" + (picked.has(img) ? " on" : "")} onClick={() => toggle(img)} title={img}>
                    <img src={api.dataUrl(img)} loading="lazy" alt={img.split("/").pop()} />
                    <span>{img.split("/").pop()}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="actions">
          <button className="btn primary lg" disabled={!!busy || !ready} onClick={submit}>
            {busy === "custom" ? "Running checklist…" : "✓ Run checklist"}
          </button>
          <span className={"actions-hint" + (ready ? "" : " muted")}>
            {!hasChecklist
              ? "Choose a checklist first"
              : !photoCount && !hasConversation
                ? "Add a conversation or photos to run the checklist"
                : [hasConversation && "conversation", photoCount && `${photoCount} photo${photoCount === 1 ? "" : "s"}`].filter(Boolean).join(" + ") +
                  " → filled checklist with proof for every answer"}
          </span>
        </div>
      </section>
      )}
    </main>
  );
}
