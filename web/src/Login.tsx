import "./Login.css";
import { ReactElement, useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import { WipeView } from "./Drawing";
import { DrawingInfo } from "./api";

/** Minimal typing for Google Identity Services (https://accounts.google.com/gsi/client). */
type GoogleId = {
  accounts: {
    id: {
      initialize(o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: "popup"; auto_select?: boolean }): void;
      renderButton(el: HTMLElement, o: Record<string, unknown>): void;
    };
  };
};
declare global {
  interface Window {
    google?: GoogleId;
  }
}

function loadGsi(): Promise<GoogleId> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.onload = () => (window.google ? resolve(window.google) : reject(new Error("Google Sign-In did not load")));
    s.onerror = () => reject(new Error("Could not load Google Sign-In. Check your connection or ad blocker."));
    document.head.appendChild(s);
  });
}

/* Line icons (24px grid, stroke = currentColor) */
const Icon = {
  lock: <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />,
};
const I = ({ d }: { d: ReactElement }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {d}
  </svg>
);

/** Sign in with Google. Every visit then belongs to the person who created it. */
export default function Login({ onDone, clientId }: { onDone: () => void; clientId: string }) {
  const button = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Read inside Google's callback, so keep it in a ref (the callback is created once).
  const [remember, setRemember] = useState(true);
  const rememberRef = useRef(true);
  rememberRef.current = remember;

  useEffect(() => {
    let cancelled = false;
    loadGsi().then(
      (g) => {
        if (cancelled || !button.current) return;
        g.accounts.id.initialize({
          client_id: clientId,
          ux_mode: "popup",
          callback: async ({ credential }) => {
            setBusy(true);
            setError("");
            try {
              const r = await fetch("/api/auth/google", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ credential, remember: rememberRef.current }),
              });
              const j = await r.json().catch(() => ({}));
              if (!r.ok) throw new Error(j.error ?? "Sign-in failed.");
              onDone();
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          },
        });
        g.accounts.id.renderButton(button.current, {
          theme: "outline",
          size: "large",
          shape: "rectangular",
          text: "continue_with",
          logo_alignment: "left",
          width: 340,
          locale: "en",
        });
      },
      (e) => setError((e as Error).message),
    );
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  // One timeline for the checklist and the picture (see SIGNIN_TIMELINE).
  const [start] = useState(() => performance.now());

  return (
    <main className="auth">
      {/* ---------- story ---------- */}
      <section className="auth-story">
        <div className="auth-brand">
          <Logo className="auth-logo" size={30} />
          <span>ClearRoof</span>
          <span className="auth-pill">Site Visit Copilot</span>
        </div>

        <div className="auth-copy">
          <h1>
            One visit
            <br />
            <em>is enough.</em>
          </h1>
        </div>

        <div className="auth-visual">
          <PhotoToDrawing start={start} />
          <LiveChecklist start={start} />
        </div>

        <div className="auth-stats">
          <div>
            <b>1 visit</b>
            <span>gaps flagged while you're still on site</span>
          </div>
          <div>
            <b>47–48 / 48</b>
            <span>checks on Reonic's real transcripts</span>
          </div>
          <div>
            <b>100 %</b>
            <span>answers with evidence</span>
          </div>
        </div>
      </section>

      {/* ---------- sign in ---------- */}
      <section className="auth-panel">
        <div className="auth-card">
          <h2>Sign in to ClearRoof</h2>
          <p className="auth-sub">Continue with your Google account.</p>

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <div className="auth-gsi">
            <div ref={button} />
            {busy && (
              <div className="auth-busy">
                <span className="auth-spin" /> Signing you in…
              </div>
            )}
          </div>

          <div className="auth-row">
            <label className="auth-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <span>Keep me signed in</span>
            </label>
            <a href="https://accounts.google.com/signin/recovery" target="_blank" rel="noreferrer">
              Forgot your password?
            </a>
          </div>

          <p className="auth-create">
            No Google account?{" "}
            <a href="https://accounts.google.com/signup" target="_blank" rel="noreferrer">
              Create one
            </a>
          </p>

          <p className="auth-legal">
            <I d={Icon.lock} /> Your visits are private to you, stored in the EU. <a href="/privacy.html">Privacy</a>
          </p>
        </div>

        <footer className="auth-foot">
          <span>Big Berlin Hack 2026 · Reonic track</span>
          <a href="https://github.com/sevtechcodes/Clearroof" target="_blank" rel="noreferrer">GitHub</a>
        </footer>
      </section>
    </main>
  );
}

/** Sign-in page: a checklist filling itself, item by item, with where each answer came from (CSS animation). */
const DEMO_ROWS: { q: string; a: string; kind: "ok" | "conflict" | "risk" | "missing"; src: string }[] = [
  { q: "Desired system size", a: "7–10 kWp", kind: "ok", src: "💬 line 4" },
  { q: "Roof covering", a: "Fibre cement · asbestos", kind: "risk", src: "📷 Photo 1" },
  { q: "Meter cabinet", a: "Replace", kind: "conflict", src: "📷 vs 💬 homeowner" },
  { q: "Hot water", a: "150 l tank", kind: "ok", src: "📷 Photo 4" },
  { q: "Competing offer", a: "No", kind: "ok", src: "✉ email" },
  { q: "House connection box", a: "Photo missing", kind: "missing", src: "ask on site" },
];
const MARK = { ok: "✓", conflict: "⇄", risk: "⚠", missing: "✕" } as const;

/**
 * Sign-in timeline, shared by the checklist and the picture:
 * starts on the photo with the list unchecked; right away the picture slides to the technical drawing while the
 * list checks top to bottom, holds, slides back to the photo; then all unchecked again. Reduced motion: finished
 * list + photo.
 */
const SIGNIN = { lead: 300, row: 600, slide: 2000, hold: 3200, back: 2000, rest: 1200 };
const LIST_MS = SIGNIN.row * DEMO_ROWS.length; // one beat all unchecked, then one row per beat
const TOTAL_MS = SIGNIN.lead + SIGNIN.slide + SIGNIN.hold + SIGNIN.back + SIGNIN.rest;
const reducedMotion = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
/** Checked rows at time e (ms into the loop). */
function stepAt(e: number) {
  return e < LIST_MS ? Math.min(DEMO_ROWS.length, Math.floor(e / SIGNIN.row)) : DEMO_ROWS.length;
}
/** Divider position at time e: 0 = all photo, 100 = all technical drawing. */
function slideAt(e: number) {
  let t = e - SIGNIN.lead; // the slide starts right away, alongside the checklist
  if (t < 0) return 0;
  if (t < SIGNIN.slide) return 100 * ease(t / SIGNIN.slide);
  if ((t -= SIGNIN.slide) < SIGNIN.hold) return 100;
  if ((t -= SIGNIN.hold) < SIGNIN.back) return 100 * (1 - ease(t / SIGNIN.back));
  return 0;
}

function LiveChecklist({ start }: { start: number }) {
  const n = DEMO_ROWS.length;
  const [step, setStep] = useState(() => (reducedMotion() ? n : 0));
  useEffect(() => {
    if (reducedMotion()) return setStep(n);
    const t = window.setInterval(() => setStep(stepAt((performance.now() - start) % TOTAL_MS)), 100);
    return () => window.clearInterval(t);
  }, [n, start]);
  return (
    <div className="auth-checklist" aria-hidden="true">
      <div className="acl-head">
        <span className="acl-dot" /> Checklist filling itself
        <span className="acl-bar">
          <i style={{ transform: `scaleX(${step / n})` }} />
        </span>
      </div>
      {DEMO_ROWS.map((r, i) => (
        <div key={r.q} className={"acl-row " + r.kind + (i < step ? " done" : "")}>
          <span className="acl-mark">{MARK[r.kind]}</span>
          <span className="acl-q">{r.q}</span>
          <span className="acl-a">
            <b>{r.a}</b>
            <small>{r.src}</small>
          </span>
        </div>
      ))}
    </div>
  );
}

/** A real site photo and the technical drawing F13 makes of it, sliding back and forth by itself. */
function PhotoToDrawing({ start }: { start: number }) {
  const [d, setD] = useState<DrawingInfo>({ status: "pending" });
  // starts on the photo; slides to the drawing once the checklist is done (shared timeline)
  const [pos, setPos] = useState(0);
  const [grabbed, setGrabbed] = useState(false); // the handle pulses until the first touch
  useEffect(() => {
    if (reducedMotion()) return setPos(0);
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      setPos(slideAt((performance.now() - start) % TOTAL_MS));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [start]);
  useEffect(() => {
    let live = true;
    fetch("/demo/house-drawing.svg")
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((svg) => live && setD({ status: "done", svg }))
      .catch(() => live && setD({ status: "error", error: "drawing not available" }));
    return () => {
      live = false;
    };
  }, []);
  if (d.status === "error") return null;
  return (
    <div className={"auth-compare auth-house" + (grabbed ? " grabbed" : "")} aria-label="A technical drawing next to its site photo">
      <div className="acmp-head">
        <span>Technical drawing (F13)</span>
        <span className="acmp-arrow" aria-hidden="true" />
        <span>Real photo</span>
      </div>
      <div className="acmp-frame" onPointerDown={() => setGrabbed(true)} onKeyDown={() => setGrabbed(true)}>
        <WipeView value={pos} photoUrl="/demo/house-photo.jpg" d={d} onRetry={() => {}} />
      </div>
    </div>
  );
}
