import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, ChecklistEntry } from "./api";
import { blockName, sectionName } from "./sectionNames";
import "./ChecklistLibrary.css";

type Preview = Awaited<ReturnType<typeof api.checklistPreview>>;

export const SOURCE_LABEL: Record<ChecklistEntry["source"], string> = { reonic: "Reonic", test: "Test", mine: "Uploaded" };
export const checklistFacts = (c: Pick<ChecklistEntry, "questions" | "photoSlots">) =>
  `${c.questions} question${c.questions === 1 ? "" : "s"}${c.photoSlots ? ` · ${c.photoSlots} photo slot${c.photoSlots === 1 ? "" : "s"}` : ""}`;

/**
 * Checklist library: every checklist the app offers plus your uploaded ones, with a preview of the
 * sections and questions. Uploading a checklist saves it here for the next visit.
 */
export function ChecklistLibrary({
  lists,
  selected,
  onClose,
  onPick,
  onChanged,
}: {
  lists: ChecklistEntry[];
  selected: string;
  onClose: () => void;
  onPick: (id: string) => void;
  onChanged: (lists: ChecklistEntry[], select?: string) => void;
}) {
  const [current, setCurrent] = useState(selected || lists[0]?.id || "");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  useEffect(() => {
    if (!current) return setPreview(null);
    let live = true;
    setPreview(null);
    api.checklistPreview(current).then((p) => live && setPreview(p), (e) => live && setErr(e.message));
    return () => {
      live = false;
    };
  }, [current]);

  const upload = async (f: File) => {
    setErr("");
    if (f.size > 900_000) return setErr("That file is too large for a checklist (max 900 KB).");
    setBusy(true);
    try {
      const entry = await api.uploadChecklist(f.name, await f.text());
      const all = await api.checklists();
      onChanged(all, entry.id);
      setCurrent(entry.id);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id: string) => {
    await api.deleteChecklist(id.slice(5)).catch(() => {});
    const all = await api.checklists();
    onChanged(all, selected === id ? all[0]?.id : undefined);
    setCurrent(all[0]?.id ?? "");
  };

  const entry = lists.find((l) => l.id === current);

  return createPortal(
    <div className="lb" onClick={onClose}>
      <div className="cl-box" role="dialog" aria-label="Checklist library" onClick={(e) => e.stopPropagation()}>
        <button className="fu-close" onClick={onClose} aria-label="Close" title="Close">
          ✕
        </button>
        <h3 className="cl-title">📚 Checklist library</h3>
        <div className="cl-grid">
          <aside className="cl-list">
            {lists.map((l) => (
              <button key={l.id} className={"cl-item" + (l.id === current ? " on" : "")} onClick={() => setCurrent(l.id)}>
                <span className={"cl-src " + l.source}>{SOURCE_LABEL[l.source]}</span>
                <b>{l.name}</b>
                <span className="muted sm">{checklistFacts(l)}</span>
              </button>
            ))}
            <label className={"btn ghost sm cl-upload" + (busy ? " disabled" : "")}>
              {busy ? "Checking…" : "⬆ Upload a checklist (.json)"}
              <input
                hidden
                type="file"
                accept=".json,application/json"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) upload(f);
                }}
              />
            </label>
            <p className="muted sm cl-hint">Reonic's format (blocks → segments → items) or a simple list of items. Uploaded checklists are saved here for your next visits.</p>
          </aside>
          <section className="cl-preview">
            {err && <div className="ms-err">{err}</div>}
            {entry && (
              <div className="cl-head">
                <div>
                  <div className="cl-name">{entry.name}</div>
                  <div className="muted sm">
                    {checklistFacts(entry)} · {entry.sections} section{entry.sections === 1 ? "" : "s"}
                    {entry.blocks.length ? ` · ${entry.blocks.map((b) => blockName(b)).join(", ")}` : ""}
                  </div>
                </div>
                <div className="row">
                  {entry.source === "mine" && (
                    <button className="btn ghost sm" onClick={() => remove(entry.id)}>
                      Delete
                    </button>
                  )}
                  <button className="btn primary sm" onClick={() => (onPick(entry.id), onClose())}>
                    Use this checklist
                  </button>
                </div>
              </div>
            )}
            <div className="cl-sections">
              {!preview ? (
                <p className="muted">Loading…</p>
              ) : (
                preview.sections.map((s, i) => (
                  <div key={i} className="cl-sec">
                    {(i === 0 || preview.sections[i - 1].block !== s.block) && <div className="cl-block">{blockName(s.block)}</div>}
                    <div className="cl-sec-name">{sectionName(s.block, s.segment)}</div>
                    <ul>
                      {s.items.map((it, k) => (
                        <li key={k}>
                          <span className="cl-type">{it.type === "Image" ? "📷" : it.type === "Signature" ? "✍" : it.type === "Freetext" ? "Aa" : "◉"}</span> {it.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
