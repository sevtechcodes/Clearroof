import "./Login.css";
import { useState } from "react";

/**
 * Two-factor login for the deployed demo:
 * 1) access code + mobile number  →  2) 6-digit SMS code (Vonage Verify v2)  →  session.
 */
export default function Login({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<"start" | "code">("start");
  const [access, setAccess] = useState("");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [requestId, setRequestId] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const post = async (url: string, body: unknown) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "Something went wrong.");
    return j;
  };

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const j = await post("/api/auth/start", { code: access, phone });
      setRequestId(j.requestId);
      setSentTo(j.to);
      setStep("code");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await post("/api/auth/verify", { requestId, code });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="login">
      <div className="login-card">
        <div className="login-brand">
          <span className="logo">◆</span> ClearRoof
        </div>
        <h1>{step === "start" ? "Sign in to the demo" : "Check your phone"}</h1>
        <p className="muted">
          {step === "start"
            ? "ClearRoof works with photos and conversations from customers' homes, so access is protected with two factors: the access code and a one-time SMS code."
            : `We sent a 6-digit code to ${sentTo}. It is valid for 5 minutes.`}
        </p>

        <div className="factors">
          <span className={"factor" + (step === "start" ? " on" : " done")}>{step === "code" ? "✓" : "1"} Access code</span>
          <span className="factor-line" />
          <span className={"factor" + (step === "code" ? " on" : "")}>2 SMS code</span>
        </div>

        {error && <div className="alert">{error}</div>}

        {step === "start" ? (
          <form onSubmit={start}>
            <label>
              Access code
              <input type="password" autoComplete="off" value={access} onChange={(e) => setAccess(e.target.value)} required autoFocus />
            </label>
            <label>
              Mobile number
              <input type="tel" autoComplete="tel" placeholder="+49 151 1234567" value={phone} onChange={(e) => setPhone(e.target.value)} required />
            </label>
            <button className="btn primary lg" disabled={busy}>{busy ? "Sending…" : "Send SMS code"}</button>
          </form>
        ) : (
          <form onSubmit={verify}>
            <label>
              SMS code
              <input
                className="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                required
                autoFocus
              />
            </label>
            <button className="btn primary lg" disabled={busy || code.length < 4}>{busy ? "Checking…" : "Verify and enter"}</button>
            <button type="button" className="link" onClick={() => (setStep("start"), setCode(""), setError(""))}>
              ← Use a different number
            </button>
          </form>
        )}
        <div className="login-foot">🔒 Two-factor authentication by Vonage Verify</div>
      </div>
    </main>
  );
}
