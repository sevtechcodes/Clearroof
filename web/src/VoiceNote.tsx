import { useEffect, useRef, useState } from "react";

/**
 * Record a short on-site voice note in the browser, convert it to 24 kHz mono WAV
 * (a format Gradium accepts from every browser), and hand it to onDone.
 */
export default function VoiceNote({ disabled, onDone }: { disabled?: boolean; onDone: (wav: Blob) => Promise<void> }) {
  const [state, setState] = useState<"idle" | "rec" | "sending">("idle");
  const [secs, setSecs] = useState(0);
  const [levels, setLevels] = useState<number[]>(Array(24).fill(0.05));
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const raf = useRef(0);
  const timer = useRef<number>(0);
  const stream = useRef<MediaStream | null>(null);

  useEffect(() => () => stopAll(), []);

  const stopAll = () => {
    cancelAnimationFrame(raf.current);
    clearInterval(timer.current);
    stream.current?.getTracks().forEach((t) => t.stop());
  };

  const start = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = s;
      const ctx = new AudioContext();
      const an = ctx.createAnalyser();
      an.fftSize = 64;
      ctx.createMediaStreamSource(s).connect(an);
      const data = new Uint8Array(an.frequencyBinCount);
      const tick = () => {
        an.getByteFrequencyData(data);
        setLevels(Array.from(data.slice(0, 24), (x) => Math.max(0.06, x / 255)));
        raf.current = requestAnimationFrame(tick);
      };
      tick();
      chunks.current = [];
      const r = new MediaRecorder(s);
      r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      r.onstop = async () => {
        stopAll();
        ctx.close();
        setState("sending");
        try {
          const wav = await toWav(new Blob(chunks.current, { type: r.mimeType }));
          await onDone(wav);
        } finally {
          setState("idle");
          setLevels(Array(24).fill(0.05));
        }
      };
      r.start();
      rec.current = r;
      setSecs(0);
      timer.current = window.setInterval(() => setSecs((x) => x + 1), 1000);
      setState("rec");
    } catch (e) {
      alert("Microphone not available: " + (e as Error).message);
    }
  };

  if (state === "rec")
    return (
      <button className="voice rec" onClick={() => rec.current?.stop()} title="Stop and transcribe">
        <span className="rec-dot" />
        <span className="wave">{levels.map((l, i) => <i key={i} style={{ height: `${Math.round(l * 100)}%` }} />)}</span>
        <span className="mono">{String(Math.floor(secs / 60)).padStart(1, "0")}:{String(secs % 60).padStart(2, "0")}</span>
        <b>Stop</b>
      </button>
    );
  return (
    <button className="voice" disabled={disabled || state === "sending"} onClick={start} title="Record a voice note (transcribed with Gradium)">
      {state === "sending" ? <><span className="spinner dark" /> Transcribing…</> : <>🎙 Voice note</>}
    </button>
  );
}

async function toWav(blob: Blob, rate = 24000): Promise<Blob> {
  const ctx = new AudioContext({ sampleRate: rate });
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close();
  const ch = buf.getChannelData(0);
  const out = new DataView(new ArrayBuffer(44 + ch.length * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); out.setUint32(4, 36 + ch.length * 2, true); w(8, "WAVE");
  w(12, "fmt "); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  w(36, "data"); out.setUint32(40, ch.length * 2, true);
  for (let i = 0; i < ch.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
  return new Blob([out], { type: "audio/wav" });
}
