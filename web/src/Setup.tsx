import { useEffect, useRef, useState } from "react";
import { api, Samples } from "./api";
import HouseMap from "./HouseMap";

const caseTitle = (c: string) =>
  c.split("/").pop()!.replace(/^case-\d+-?/, "").replace(/-/g, " ").replace(/^\w/, (m) => m.toUpperCase()) || c;

export default function Setup({ onCreated }: { onCreated: (id: string) => void }) {
  const [samples, setSamples] = useState<Samples | null>(null);
  const [checklist, setChecklist] = useState("");
  const [checklistFile, setChecklistFile] = useState<File | null>(null);
  const [transcript, setTranscript] = useState("");
  const [transcriptText, setTranscriptText] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [uploads, setUploads] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | false>(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.samples().then((s) => {
      setSamples(s);
      if (s.checklists[0]) setChecklist(s.checklists[0]);
    }, (e) => setError(e.message));
  }, []);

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
    if (f.transcript) fd.append("transcript", f.transcript);
    fd.append("sampleImages", JSON.stringify(f.images));
    start(fd, c);
  };

  const submit = () => {
    const fd = new FormData();
    if (checklistFile) fd.append("checklistFile", checklistFile);
    else fd.append("checklist", checklist);
    if (transcriptText.trim()) fd.append("transcriptText", transcriptText);
    else if (transcript) fd.append("transcript", transcript);
    fd.append("sampleImages", JSON.stringify([...picked]));
    uploads.forEach((f) => fd.append("photos", f));
    start(fd, "custom");
  };

  const addFiles = (list: FileList | null) => {
    const imgs = Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));
    setUploads((u) => [...u, ...imgs]);
  };

  const toggle = (img: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(img) ? n.delete(img) : n.add(img);
      return n;
    });

  const photoCount = picked.size + uploads.length;
  const hasConversation = !!(transcript || transcriptText.trim());

  return (
    <main className="setup">
      <section className="hero setup-hero">
        <div>
          <div className="eyebrow">ClearRoof · Site Visit Copilot for Reonic</div>
          <h1>From site visit to a filled checklist <em>in under a minute.</em></h1>
          <p>
            Drop in the photos and the conversation. The copilot sorts every photo into its place in the house, fills the checklist with
            evidence for each answer, and flags what nobody should miss: an asbestos roof, an outdated meter cabinet, a photo nobody took.
          </p>
          <div className="stats">
            <div className="stat"><b>4-step</b><span>vision → conversation → cross-check → validate</span></div>
            <div className="stat"><b>100%</b><span>answers with evidence</span></div>
          </div>
        </div>
        <HouseMap />
      </section>

      {error && <div className="alert">{error}</div>}

      {!!samples?.cases.length && (
        <section className="cases">
          <h2>Demo visits</h2>
          <div className="case-grid">
            {samples.cases.map((c) => {
              const f = caseFiles(c);
              return (
                <button key={c} className="case-card" disabled={!!busy} onClick={() => startCase(c)}>
                  <div className="case-thumbs">
                    {f.images.slice(0, 4).map((i) => <img key={i} src={api.dataUrl(i)} />)}
                  </div>
                  <div className="case-body">
                    <div className="case-title">{caseTitle(c)}</div>
                    <div className="muted sm">{f.images.length} photos · {f.transcript ? "conversation" : "no conversation"}</div>
                  </div>
                  <span className="case-go">{busy === c ? "Starting…" : "Run →"}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <section className="custom">
        <h2>New visit</h2>
        <div className="steps3">
          <div className="card">
            <div className="step-n">1</div>
            <h3>Checklist</h3>
            <select value={checklist} onChange={(e) => setChecklist(e.target.value)} disabled={!!checklistFile}>
              {samples?.checklists.map((c) => <option key={c} value={c}>{c}</option>)}
              {!samples?.checklists.length && <option value="">No checklists in data/ yet</option>}
            </select>
            <label className="file-link">
              {checklistFile ? `✓ ${checklistFile.name}` : "or upload a checklist JSON"}
              <input hidden type="file" accept=".json" onChange={(e) => setChecklistFile(e.target.files?.[0] ?? null)} />
            </label>
          </div>

          <div className="card">
            <div className="step-n">2</div>
            <h3>Conversation</h3>
            <select value={transcript} onChange={(e) => setTranscript(e.target.value)}>
              <option value="">— none —</option>
              {samples?.transcripts.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <textarea placeholder={"…or paste it here\nConsultant: How do you heat your water?\nHomeowner: …"} value={transcriptText} onChange={(e) => setTranscriptText(e.target.value)} rows={3} />
          </div>

          <div
            className={"card drop" + (drag ? " over" : "")}
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), addFiles(e.dataTransfer.files))}
            onClick={() => fileInput.current?.click()}
          >
            <div className="step-n">3</div>
            <h3>Photos</h3>
            <div className="drop-icon">⇪</div>
            <div className="sm">Drop photos here or click to browse</div>
            <div className="muted sm">Any order, any quality: the copilot sorts them.</div>
            {uploads.length > 0 && <div className="chip filled">{uploads.length} uploaded</div>}
            <input ref={fileInput} hidden type="file" accept="image/*" multiple onChange={(e) => addFiles(e.target.files)} />
          </div>
        </div>

        {!!samples?.images.length && (
          <details className="library">
            <summary>
              Or pick from the photo library <span className="muted">({picked.size} selected of {samples.images.length})</span>
            </summary>
            <div className="row lib-actions">
              <button className="btn ghost sm" onClick={() => setPicked(new Set(samples.images))}>Select all</button>
              <button className="btn ghost sm" onClick={() => setPicked(new Set())}>Clear</button>
            </div>
            <div className="thumbs">
              {samples.images.map((img) => (
                <button key={img} className={"thumb" + (picked.has(img) ? " on" : "")} onClick={() => toggle(img)} title={img}>
                  <img src={api.dataUrl(img)} loading="lazy" />
                  <span>{img.split("/").pop()}</span>
                </button>
              ))}
            </div>
          </details>
        )}

        <div className="actions">
          <button className="btn primary lg" disabled={!!busy || (!checklist && !checklistFile) || (!photoCount && !hasConversation)} onClick={submit}>
            {busy === "custom" ? "Starting…" : `Fill checklist · ${photoCount} photo${photoCount === 1 ? "" : "s"}${hasConversation ? " + conversation" : ""}`}
          </button>
        </div>
      </section>
    </main>
  );
}
