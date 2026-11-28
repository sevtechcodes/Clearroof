import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, LiveState } from "./api";
import { toWav } from "./VoiceNote";
import { sectionName } from "./sectionNames";
import "./MoreSources.css";

const show = (v: unknown) => (Array.isArray(v) ? v.join(", ") : String(v ?? ""));

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="lb" onClick={onClose}>
      <div className={"ms-box" + (wide ? " wide" : "")} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <button className="fu-close" onClick={onClose} aria-label="Close" title="Close">
          ✕
        </button>
        <h3 className="ms-title">{title}</h3>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------ ✉ email ------------------------------ */

/** Emails as a source: the homeowner's reply (pasted or as .eml/.txt) joins the conversation. */
export function EmailButton({ visitId, disabled, onSaved }: { visitId: string; disabled?: boolean; onSaved: (p: Promise<unknown>) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  return (
    <>
      <button className="btn ghost" disabled={disabled} onClick={() => (setOpen(true), setErr(""))} title="Add the homeowner's email reply as a source">
        ✉ Add email
      </button>
      {open && (
        <Modal title="✉ Add an email" onClose={() => setOpen(false)}>
          <p className="muted sm ms-lead">
            Paste the homeowner's reply, or open an email file (.eml or .txt). Quoted earlier messages and the signature are left out. Answers
            from the email need its exact words as evidence, like the conversation.
          </p>
          <textarea className="ms-text" rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Hello,\n\nwe have not received any other offer…"} />
          {err && <div className="ms-err">{err}</div>}
          <div className="row ms-foot">
            <label className="btn ghost sm">
              📁 Open email file
              <input
                hidden
                type="file"
                accept=".eml,.txt,message/rfc822,text/plain"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  if (f.size > 2_000_000) return setErr("That file is too large for an email (max 2 MB).");
                  setText(await f.text());
                }}
              />
            </label>
            <span className="spacer" />
            <button className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={!text.trim()}
              onClick={() => {
                setOpen(false);
                onSaved(api.addEmail(visitId, text).then(() => setText("")));
              }}
            >
              Add to the visit
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

/* ---------------------------- 🎙 live check ---------------------------- */

const CHUNK_MS = 5000;
const newSession = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("");

/**
 * Live check: talk on site, and every few seconds ClearRoof shows which checklist questions it heard answered,
 * with the exact words. Nothing is saved until "Add to the visit"; then the full pipeline validates it again.
 */
export function LiveCheckButton({ visitId, disabled, onSaved }: { visitId: string; disabled?: boolean; onSaved: (p: Promise<unknown>) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn ghost" disabled={disabled} onClick={() => setOpen(true)} title="Talk on site; ClearRoof checks what you say against the checklist as you go">
        🎙 Live check
      </button>
      {open && <LivePanel visitId={visitId} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </>
  );
}

function LivePanel({ visitId, onClose, onSaved }: { visitId: string; onClose: () => void; onSaved: (p: Promise<unknown>) => void }) {
  const [session] = useState(newSession);
  const [state, setState] = useState<LiveState>({ segments: [], suggestions: [], checking: false, checkedUpTo: 0 });
  const [rec, setRec] = useState<"off" | "on" | "stopping">("off");
  const [uploads, setUploads] = useState(0);
  const [err, setErr] = useState("");
  const active = useRef(false);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const closed = useRef(false);
  const heard = useRef<HTMLDivElement>(null);

  const send = (blob: Blob) => {
    setUploads((n) => n + 1);
    queue.current = queue.current
      .then(async () => {
        if (closed.current || blob.size < 2000) return;
        const s = await api.liveAudio(visitId, session, await toWav(blob));
        if (!closed.current) setState(s);
      })
      .catch((e) => !closed.current && setErr((e as Error).message))
      .finally(() => setUploads((n) => n - 1));
  };

  // One recorder per chunk, so every piece is a complete audio file.
  const next = () => {
    const s = stream.current;
    if (!s || !active.current) return;
    const r = new MediaRecorder(s);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = () => {
      if (!closed.current) send(new Blob(parts, { type: r.mimeType }));
      if (active.current) next();
      else {
        s.getTracks().forEach((t) => t.stop());
        stream.current = null;
        setRec("off");
      }
    };
    recorder.current = r;
    r.start();
    timer.current = window.setTimeout(() => r.state === "recording" && r.stop(), CHUNK_MS);
  };

  const start = async () => {
    setErr("");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      active.current = true;
      setRec("on");
      next();
    } catch (e) {
      setErr("Microphone not available: " + (e as Error).message);
    }
  };
  const stop = () => {
    active.current = false;
    window.clearTimeout(timer.current);
    if (recorder.current?.state === "recording") {
      setRec("stopping");
      recorder.current.stop();
    } else setRec("off");
  };

  // Poll for the background check while it is open.
  useEffect(() => {
    const t = window.setInterval(() => {
      if (!closed.current && state.segments.length) api.liveState(visitId, session).then((s) => !closed.current && setState(s), () => {});
    }, 2000);
    return () => window.clearInterval(t);
  }, [visitId, session, state.segments.length]);
  useEffect(() => {
    heard.current?.scrollTo({ top: heard.current.scrollHeight, behavior: "smooth" });
  }, [state.segments.length]);
  useEffect(
    () => () => {
      closed.current = true;
      active.current = false;
      window.clearTimeout(timer.current);
      if (recorder.current?.state === "recording") recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  const discard = () => {
    closed.current = true;
    stop();
    api.liveDiscard(visitId, session).catch(() => {});
    onClose();
  };
  const busy = rec !== "off" || uploads > 0;
  const add = () => {
    closed.current = true;
    onClose();
    onSaved(api.liveCommit(visitId, session));
  };

  const KIND = { new: "New answer", confirms: "Same as checklist", differs: "Differs from checklist" } as const;

  return (
    <Modal title="🎙 Live check" onClose={discard} wide>
      <div className="lv-status">
        {rec === "on" ? (
          <>
            <span className="vi-dot" /> Listening… talk normally. Checked every few seconds.
          </>
        ) : rec === "stopping" || uploads > 0 ? (
          <>✍ Writing down the last words…</>
        ) : state.segments.length ? (
          <>Paused. Continue, or add what was said to the visit.</>
        ) : (
          <>Start, then talk about the house: the roof, the meter, the heating, what the customer wants.</>
        )}
        {state.checking && <span className="lv-checking">checking…</span>}
      </div>
      <div className="lv-grid">
        <section>
          <h4>What I heard</h4>
          <div className="lv-heard" ref={heard}>
            {state.segments.length ? state.segments.map((s) => <p key={s.index}>{s.text}</p>) : <p className="muted">Nothing yet.</p>}
          </div>
        </section>
        <section>
          <h4>
            Checklist answers heard <b>{state.suggestions.length}</b>
          </h4>
          <div className="lv-sugs">
            {state.suggestions.length ? (
              state.suggestions.map((s) => (
                <div key={s.itemId} className={"lv-sug " + s.kind}>
                  <div className="lv-q">
                    {s.label} <span className="lv-sec">· {sectionName(s.block, s.segment_name)}</span>
                  </div>
                  <div className="lv-a">
                    <b>{show(s.value)}</b> <span className={"lv-kind " + s.kind}>{KIND[s.kind]}</span>
                  </div>
                  {s.kind === "differs" && <div className="lv-was">Checklist says: {show(s.current)}</div>}
                  <div className="lv-quote">“{s.quote}”</div>
                </div>
              ))
            ) : (
              <p className="muted">Answers appear here when something you say answers a checklist question.</p>
            )}
          </div>
        </section>
      </div>
      {(err || state.error) && <div className="ms-err">{err || state.error}</div>}
      <p className="muted sm">Only answers said in exactly these words are shown, and nothing is saved until you add it. Then the full check runs again.</p>
      <div className="row ms-foot">
        {rec === "on" ? (
          <button className="btn vi-rec" onClick={stop}>
            <span className="vi-dot" /> Pause
          </button>
        ) : (
          <button className="btn ghost" disabled={rec === "stopping"} onClick={start}>
            🎙 {state.segments.length ? "Continue" : "Start"}
          </button>
        )}
        <span className="spacer" />
        <button className="btn ghost" onClick={discard}>
          Discard
        </button>
        <button className="btn primary" disabled={busy || !state.segments.length} onClick={add} title={busy ? "Pause first" : ""}>
          Add to the visit{state.segments.length ? ` (${state.segments.length} line${state.segments.length > 1 ? "s" : ""})` : ""}
        </button>
      </div>
    </Modal>
  );
}
