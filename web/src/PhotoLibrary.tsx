import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import "./PhotoLibrary.css";

/** Readable name for a library folder, e.g. "cases/case-01-asbestos-old-meter/images" → "Asbestos old meter". */
function groupName(folder: string): string {
  if (folder.startsWith("reonic")) return "Reonic example photos";
  const name = folder.split("/").find((p) => p.startsWith("case-")) ?? folder;
  const words = name.replace(/^case-\d+-/, "").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const folderOf = (img: string) => img.split("/").slice(0, -1).join("/");

/**
 * The app's ready-made photo library (our test visits and Reonic's example photos), to add photos
 * to a visit without a camera, e.g. the missing "house connection box" photo during a demo.
 */
export function PhotoLibrary({ onClose, onAdd }: { onClose: () => void; onAdd: (images: string[]) => Promise<unknown> }) {
  const [images, setImages] = useState<string[] | null>(null);
  const [group, setGroup] = useState<string>("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.samples().then((s) => setImages(s.images), (e) => setErr(e.message));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = [...new Set((images ?? []).map(folderOf))];
  const shown = (images ?? []).filter((i) => group === "all" || folderOf(i) === group);
  const toggle = (img: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(img) ? n.delete(img) : n.add(img);
      return n;
    });

  const add = async () => {
    setBusy(true);
    setErr("");
    try {
      await onAdd([...picked]);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  // Rendered on <body>, so it also works when opened from inside another dialog.
  return createPortal(
    <div className="lb" onClick={onClose}>
      <div className="lib-modal" role="dialog" aria-label="Photo library" onClick={(e) => e.stopPropagation()}>
        <div className="row lib-head">
          <h3>
            Photo library <span className="muted">({picked.size} selected)</span>
          </h3>
          <button className="btn ghost sm" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary sm" disabled={!picked.size || busy} onClick={add}>
            {busy ? "Adding…" : `Add ${picked.size || ""} photo${picked.size === 1 ? "" : "s"} to the visit`}
          </button>
        </div>
        {groups.length > 1 && (
          <div className="pl-groups">
            {["all", ...groups].map((g) => (
              <button key={g} className={"chip" + (group === g ? " on" : "")} onClick={() => setGroup(g)}>
                {g === "all" ? "All" : groupName(g)}{" "}
                <b>{g === "all" ? images?.length : images?.filter((i) => folderOf(i) === g).length}</b>
              </button>
            ))}
          </div>
        )}
        {err && <div className="pl-err">{err}</div>}
        {!images && !err && <p className="muted">Loading the library…</p>}
        <div className="thumbs">
          {shown.map((img) => (
            <button key={img} className={"thumb" + (picked.has(img) ? " on" : "")} onClick={() => toggle(img)} title={img.split("/").pop()}>
              <img src={api.dataUrl(img)} loading="lazy" alt={img.split("/").pop()} />
              <span>{img.split("/").pop()}</span>
            </button>
          ))}
        </div>
        <p className="muted sm">New photos are analysed and sorted into their slots; the checklist then updates.</p>
      </div>
    </div>,
    document.body,
  );
}

/** "📷 Add photo": from the ready photo library, or from this device (files or camera). */
export function AddPhotoButton({ disabled, onFiles, onLibrary }: { disabled?: boolean; onFiles: (files: File[]) => void; onLibrary: (images: string[]) => Promise<unknown> }) {
  const [menu, setMenu] = useState(false);
  const [lib, setLib] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [menu]);

  return (
    <div className="add-photo" ref={box}>
      <button className="btn ghost" disabled={disabled} onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
        📷 Add photo ▾
      </button>
      {menu && (
        <div className="add-photo-menu" role="menu">
          <button role="menuitem" onClick={() => (setMenu(false), setLib(true))}>
            🖼 From the photo library
          </button>
          <label role="menuitem">
            📁 From this device
            <input
              hidden
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                e.target.value = "";
                setMenu(false);
                if (list.length) onFiles(list);
              }}
            />
          </label>
        </div>
      )}
      {lib && <PhotoLibrary onClose={() => setLib(false)} onAdd={onLibrary} />}
    </div>
  );
}
