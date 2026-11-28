import crypto from "node:crypto";
import express, { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";

/**
 * Two-factor login for the deployed demo, using Vonage Verify v2.
 *
 *  1. Something you know: the demo access code (shared with reviewers in the submission).
 *  2. Something you have:  a one-time code sent by SMS to the reviewer's phone (Vonage Verify v2).
 *
 * After both, the browser gets a signed, httpOnly session cookie (12 h). Customer photos,
 * transcripts and the paid AI endpoints are only reachable with that cookie.
 *
 * Auth is enabled when ACCESS_CODE is set. Locally (no ACCESS_CODE) the app stays open for development.
 */

const VONAGE = "https://api.nexmo.com/v2/verify";
const COOKIE = "cr_session";
const TTL_MS = 12 * 60 * 60 * 1000;

const accessCode = () => process.env.ACCESS_CODE ?? "";
export const authEnabled = () => !!accessCode();
const smsEnabled = () => !!(process.env.VONAGE_API_KEY && process.env.VONAGE_API_SECRET);

const secret = (() => {
  let cached: Buffer | null = null;
  return () => {
    if (!cached) {
      const s = process.env.SESSION_SECRET;
      if (!s && authEnabled()) console.warn("SESSION_SECRET not set: using a random one (sessions end on restart)");
      cached = s ? Buffer.from(s) : crypto.randomBytes(32);
    }
    return cached;
  };
})();

/* ---------- small helpers ---------- */

const safeEqual = (a: string, b: string) => {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
};

/** E.164 without "+", e.g. 4915112345678. Rejects anything that does not look like a phone number. */
const normalisePhone = (raw: unknown): string | null => {
  const digits = String(raw ?? "").replace(/[\s()./-]/g, "").replace(/^\+/, "").replace(/^00/, "");
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
};
const maskPhone = (p: string) => `+${p.slice(0, 2)} ••• ${p.slice(-3)}`;

const sign = (payload: string) => crypto.createHmac("sha256", secret()).update(payload).digest("base64url");

function issueSession(res: Response, phone: string) {
  const exp = Date.now() + TTL_MS;
  const body = Buffer.from(JSON.stringify({ p: maskPhone(phone), exp })).toString("base64url");
  res.cookie(COOKIE, `${body}.${sign(body)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: TTL_MS,
    path: "/",
  });
}

function readSession(req: Request): { p: string; exp: number } | null {
  const raw = (req.headers.cookie ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig || !safeEqual(sig, sign(body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString());
    return typeof s.exp === "number" && s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}

async function vonage(path: string, body: unknown) {
  const auth = Buffer.from(`${process.env.VONAGE_API_KEY}:${process.env.VONAGE_API_SECRET}`).toString("base64");
  const res = await fetch(`${VONAGE}${path}`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

/* ---------- routes ---------- */

// Pending verifications: request_id -> phone. Short-lived, in memory (single demo instance).
const pending = new Map<string, { phone: string; at: number }>();
const sweep = () => {
  for (const [k, v] of pending) if (Date.now() - v.at > 10 * 60_000) pending.delete(k);
};

export const authRouter = express.Router();
const strict = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false });

authRouter.get("/api/auth/me", (req, res) => {
  if (!authEnabled()) return res.json({ authenticated: true, required: false });
  const s = readSession(req);
  res.json({ authenticated: !!s, required: true, sms: smsEnabled(), phone: s?.p });
});

/** Step 1: access code + phone number → Vonage sends an SMS code. */
authRouter.post("/api/auth/start", strict, express.json({ limit: "2kb" }), async (req, res) => {
  if (!authEnabled()) return res.json({ ok: true, skipped: true });
  const { code, phone } = req.body ?? {};
  if (typeof code !== "string" || !safeEqual(code.trim(), accessCode())) return res.status(401).json({ error: "Wrong access code." });
  const to = normalisePhone(phone);
  if (!to) return res.status(400).json({ error: "Enter your mobile number with country code, e.g. +49 151 1234567." });
  if (!smsEnabled()) return res.status(503).json({ error: "SMS verification is not configured on this server." });

  const r = await vonage("", { brand: "ClearRoof", code_length: 6, channel_timeout: 300, workflow: [{ channel: "sms", to }] });
  if (r.status !== 202 || typeof r.data.request_id !== "string") {
    console.warn("Vonage verify start failed", r.status, r.data.title ?? r.data.type);
    return res.status(502).json({ error: r.status === 409 ? "A code was already sent to this number. Please wait a moment." : "Could not send the SMS. Check the number and try again." });
  }
  sweep();
  pending.set(r.data.request_id, { phone: to, at: Date.now() });
  res.json({ requestId: r.data.request_id, to: maskPhone(to) });
});

/** Step 2: the code from the SMS → session cookie. */
authRouter.post("/api/auth/verify", strict, express.json({ limit: "2kb" }), async (req, res) => {
  if (!authEnabled()) return res.json({ ok: true });
  const { requestId, code } = req.body ?? {};
  const p = typeof requestId === "string" && /^[0-9a-f-]{36}$/i.test(requestId) ? pending.get(requestId) : undefined;
  if (!p) return res.status(400).json({ error: "This code request expired. Start again." });
  if (typeof code !== "string" || !/^\d{4,10}$/.test(code.trim())) return res.status(400).json({ error: "Enter the code from the SMS." });

  const r = await vonage(`/${requestId}`, { code: code.trim() });
  if (r.status === 200 && r.data.status === "completed") {
    pending.delete(requestId);
    issueSession(res, p.phone);
    return res.json({ ok: true });
  }
  if (r.status === 404 || r.status === 410) pending.delete(requestId);
  res.status(401).json({
    error: r.status === 400 ? "That code is not right. Try again." : r.status === 410 || r.status === 404 ? "The code expired or was used too often. Start again." : "Could not check the code.",
  });
});

authRouter.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});

/** Protects every /api route except the auth routes. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!authEnabled() || req.path.startsWith("/api/auth/") || !req.path.startsWith("/api/")) return next();
  if (readSession(req)) return next();
  res.status(401).json({ error: "Login required" });
}
