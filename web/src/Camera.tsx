import { useEffect, useRef, useState } from "react";

/**
 * In-app camera: live preview from getUserMedia, tap the shutter to take as many photos as needed,
 * each one handed to onShot as a JPEG File. Back camera by default, with a switch for the front one.
 */
export default function Camera({ onShot, onClose }: { onShot: (f: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [error, setError] = useState("");
  const [shots, setShots] = useState<string[]>([]);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError("");
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch((e) => setError("Camera not available: " + (e as Error).message));
    if (!navigator.mediaDevices) setError("Camera not available in this browser (it needs HTTPS).");
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, [facing]);

  useEffect(() => () => shots.forEach(URL.revokeObjectURL), []);

  const shoot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob(
      (b) => {
        if (!b) return;
        const f = new File([b], `camera-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`, { type: "image/jpeg" });
        onShot(f);
        setShots((s) => [URL.createObjectURL(b), ...s]);
        setFlash(true);
        setTimeout(() => setFlash(false), 120);
      },
      "image/jpeg",
      0.9,
    );
  };

  return (
    <div className="cam">
      <video ref={video} autoPlay playsInline muted />
      {flash && <div className="cam-flash" />}
      {error && <div className="cam-error">{error}</div>}
      <div className="cam-top">
        <span className="chip filled">{shots.length} taken</span>
        <button className="btn sm" onClick={onClose}>Done</button>
      </div>
      <div className="cam-bar">
        <div className="cam-last">{shots[0] && <img src={shots[0]} alt="Last photo" />}</div>
        <button className="cam-shutter" onClick={shoot} disabled={!!error} aria-label="Take photo" />
        <button className="cam-flip" onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))} aria-label="Switch camera">⟲</button>
      </div>
    </div>
  );
}
