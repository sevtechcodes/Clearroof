import { useEffect, useRef, useState } from "react";
import { toWav } from "./VoiceNote";
import "./VoiceInterview.css";

/**
 * Voice interview (Gradium both ways): ClearRoof reads each open question aloud (text-to-speech),
 * the homeowner or consultant answers by voice (speech-to-text). The answers are added to the
 * visit's conversation, so the checklist fills them with the spoken words as evidence and they
 * show in the review and the planner report.
 */
type Q = { itemId: string; text: string };
type A = { text: string; state: "idle" | "speaking" | "recording" | "listening" | "done" | "error"; error?: string };

export default function VoiceInterview({ visitId, questions, onClose, onSaved }: { visitId: string; questions: Q[]; onClose: () => void; onSaved: () => void }) {
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState<Record<string, A>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ctx = useRef<AudioContext | null>(null);
  const player = useRef<AudioBufferSourceNode | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  // Every ask, skip or close starts a new "turn". Async steps of an older turn see a different
  // number and stop, so a late answer can never start the mic or land on another question.
  const turn = useRef(0);
  const q = questions[i];
  const a = q ? answers[q.itemId] ?? { text: "", state: "idle" as const } : null;
  const set = (id: string, patch: Partial<A>) => setAnswers((x) => ({ ...x, [id]: { ...(x[id] ?? { text: "", state: "idle" }), ...patch } }));

  /** Stops playback and recording. A recording stopped here is discarded, not transcribed. */
  const stopAll = () => {
    turn.current++;
    if (player.current) {
      player.current.onended = null;
      try {
        player.current.stop();
      } catch {
        /* already stopped */
      }
      player.current = null;
    }
    if (rec.current?.state === "recording") rec.current.stop();
    rec.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(
    () => () => {
      stopAll();
      ctx.current?.close().catch(() => {});
    },
    [],
  );

  /** 1) ClearRoof asks the question aloud, 2) then records the answer. */
  const ask = async () => {
    if (!q) return;
    stopAll();
    const my = turn.current;
    const id = q.itemId;
    // Created and resumed inside the tap, so Safari on iPhone allows playback after the fetch.
    const ac = (ctx.current ??= new AudioContext());
    ac.resume().catch(() => {});
    setError("");
    set(id, { state: "speaking", error: undefined });
    try {
      const r = await fetch(`/api/visits/${visitId}/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemIds: [id], mode: "ask", n: i + 1, total: questions.length }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Could not read the question aloud.");
      const buf = await ac.decodeAudioData(await r.arrayBuffer());
      if (turn.current !== my) return;
      const src = ac.createBufferSource();
      src.buffer = buf;
      src.connect(ac.destination);
      src.onended = () => {
        player.current = null;
        if (turn.current === my) record(id, my);
      };
      player.current = src;
      src.start();
    } catch (e) {
      if (turn.current === my) set(id, { state: "error", error: (e as Error).message });
    }
  };

  const record = async (id: string, my: number) => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (turn.current !== my) return s.getTracks().forEach((t) => t.stop());
      stream.current = s;
      const parts: Blob[] = [];
      const r = new MediaRecorder(s);
      r.ondataavailable = (e) => e.data.size && parts.push(e.data);
      r.onstop = async () => {
        s.getTracks().forEach((t) => t.stop());
        // Skipped or closed while recording: throw the audio away, no paid transcription.
        if (turn.current !== my) return;
        set(id, { state: "listening" });
        try {
          const wav = await toWav(new Blob(parts, { type: r.mimeType }));
          const res = await fetch(`/api/visits/${visitId}/listen`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav });
          const j = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(j.error ?? "Could not understand the answer.");
          if (turn.current === my) set(id, { state: "done", text: j.text });
        } catch (e) {
          if (turn.current === my) set(id, { state: "error", error: (e as Error).message });
        }
      };
      r.start();
      rec.current = r;
      set(id, { state: "recording" });
    } catch (e) {
      if (turn.current === my) set(id, { state: "error", error: "Microphone not available: " + (e as Error).message });
    }
  };

  /** "Done": stop recording and transcribe (the only stop that keeps the audio). */
  const finish = () => {
    const r = rec.current;
    rec.current = null;
    if (r?.state === "recording") r.stop();
  };

  const next = () => {
    stopAll();
    if (q && a && a.state !== "done") set(q.itemId, { state: "idle", text: "" });
    setI((x) => Math.min(x + 1, questions.length));
  };
  const answered = Object.entries(answers).filter(([, x]) => x.state === "done" && x.text.trim());

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const r = await fetch(`/api/visits/${visitId}/interview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: answered.map(([itemId, x]) => ({ itemId, text: x.text })) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Could not save the answers.");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="vi" role="dialog" aria-label="Ask by voice">
      <div className="vi-head">
        <div>
          <div className="vi-eyebrow">🎙 Ask by voice · Gradium</div>
          <h3>
            {q ? `Question ${i + 1} of ${questions.length}` : `${answered.length} answer${answered.length === 1 ? "" : "s"} ready`}
          </h3>
        </div>
        <button className="link" onClick={() => (stopAll(), onClose())} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="vi-progress" aria-hidden>
        <i style={{ width: `${(Math.min(i, questions.length) / Math.max(1, questions.length)) * 100}%` }} />
      </div>

      {q && a ? (
        <div className="vi-body">
          <p className="vi-q">“{q.text}”</p>
          {a.state === "idle" && (
            <button className="btn primary lg vi-main" onClick={ask}>
              🔊 Ask aloud, then listen
            </button>
          )}
          {a.state === "speaking" && <div className="vi-state">🔊 ClearRoof is asking…</div>}
          {a.state === "recording" && (
            <button className="btn vi-main vi-rec" onClick={finish}>
              <span className="vi-dot" /> Listening… tap when the answer is done
            </button>
          )}
          {a.state === "listening" && <div className="vi-state">✍ Writing down the answer…</div>}
          {a.state === "done" && (
            <div className="vi-answer">
              <div className="vi-label">Heard</div>
              <textarea value={a.text} onChange={(e) => set(q.itemId, { text: e.target.value })} rows={2} />
              <div className="row">
                <button className="btn ghost sm" onClick={ask}>↻ Ask again</button>
                <button className="btn primary sm" onClick={next}>Next question →</button>
              </div>
            </div>
          )}
          {a.state === "error" && (
            <div className="vi-err">
              {a.error}{" "}
              <button className="link" onClick={ask}>
                Try again
              </button>
            </div>
          )}
          <button className="link vi-skip" onClick={next}>
            Skip this question
          </button>
        </div>
      ) : (
        <div className="vi-body">
          {answered.length ? (
            <ul className="vi-summary">
              {answered.map(([id, x]) => (
                <li key={id}>
                  <b>{questions.find((qq) => qq.itemId === id)?.text}</b>
                  <span>“{x.text}”</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No answers recorded.</p>
          )}
          {error && <div className="vi-err">{error}</div>}
          <div className="row">
            <button className="btn ghost" onClick={() => setI(0)}>
              ← Back to the questions
            </button>
            <button className="btn primary" disabled={!answered.length || saving} onClick={save}>
              {saving ? "Saving…" : `Save ${answered.length} answer${answered.length === 1 ? "" : "s"} to the visit`}
            </button>
          </div>
          <p className="muted sm">The answers are added to the conversation, the checklist updates, and they appear in the planner report with the spoken words as evidence.</p>
        </div>
      )}
    </div>
  );
}
