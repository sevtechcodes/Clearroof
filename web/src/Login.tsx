import "./Login.css";
import { useEffect, useRef, useState } from "react";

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

/** Sign in with Google. Every visit then belongs to the person who created it. */
export default function Login({ onDone, clientId }: { onDone: () => void; clientId: string }) {
  const button = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
                body: JSON.stringify({ credential }),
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
        g.accounts.id.renderButton(button.current, { theme: "filled_blue", size: "large", shape: "pill", text: "signin_with", width: 300 });
      },
      (e) => setError((e as Error).message),
    );
    return () => {
      cancelled = true;
    };
  }, [clientId]);

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          <span className="logo">◆</span> ClearRoof
        </div>
        <h1>Sign in</h1>
        <p className="muted">
          ClearRoof works with photos and conversations from customers' homes. Sign in with your Google account: your site visits
          are private to you, nobody else can open them.
        </p>
        {error && <div className="alert">{error}</div>}
        <div className="gsi-wrap">
          <div ref={button} />
          {busy && <div className="muted sm">Signing in…</div>}
        </div>
        <ul className="login-points">
          <li>🔒 Your visits are visible only to you</li>
          <li>🗂 Photos and checklists stored privately in Google Cloud (EU, Frankfurt)</li>
          <li>👤 We only read your name and email from Google</li>
        </ul>
      </div>
    </main>
  );
}
