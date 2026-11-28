import crypto from "node:crypto";
import express, { NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { OAuth2Client } from "google-auth-library";
import { getOwner, setOwner } from "./store.js";

/**
 * Sign in with Google, and per-person visits.
 *
 *  - The browser gets a Google ID token from Google Identity Services ("Sign in with Google").
 *  - The server verifies it (signature, audience = our client id, issuer, expiry, verified email)
 *    and issues its own signed, httpOnly session cookie (12 h, or 30 days with "Keep me signed in").
 *  - Every visit belongs to the person who created it. Nobody else can open it, even with the link.
 *  - Optional allowlist: ALLOWED_EMAILS="anna@x.com,@reonic.de" (emails or @domains).
 *
 * Login is enabled when GOOGLE_CLIENT_ID is set. Locally without it, the app stays open for development.
 */

const COOKIE = "cr_session";
const TTL_MS = 12 * 60 * 60 * 1000; // default session
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // "Keep me signed in"

const clientId = () => process.env.GOOGLE_CLIENT_ID ?? "";
export const authEnabled = () => !!clientId();
let google: OAuth2Client | null = null;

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

/* ---------- session cookie ---------- */

type Session = { email: string; name: string; exp: number };

const sign = (payload: string) => crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
const safeEqual = (a: string, b: string) =>
  crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());

function issueSession(res: Response, s: Omit<Session, "exp">, ttl = TTL_MS) {
  const body = Buffer.from(JSON.stringify({ ...s, exp: Date.now() + ttl })).toString("base64url");
  res.cookie(COOKIE, `${body}.${sign(body)}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: ttl,
    path: "/",
  });
}

function readSession(req: Request): Session | null {
  const raw = (req.headers.cookie ?? "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig || !safeEqual(sig, sign(body))) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString()) as Session;
    // Re-check the allowlist on every request: removing someone from ALLOWED_EMAILS ends their session.
    return typeof s.exp === "number" && s.exp > Date.now() && typeof s.email === "string" && allowed(s.email) ? s : null;
  } catch {
    return null;
  }
}

/** The signed-in person's email ("" when login is disabled, e.g. local development). */
export const userOf = (req: Request): string => (authEnabled() ? readSession(req)?.email ?? "" : "");

function allowed(email: string): boolean {
  const list = (process.env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return true;
  const e = email.toLowerCase();
  return list.some((x) => (x.startsWith("@") ? e.endsWith(x) : e === x));
}

/* ---------- routes ---------- */

export const authRouter = express.Router();
const strict = rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false });

authRouter.get("/api/auth/me", (req, res) => {
  if (!authEnabled()) return res.json({ authenticated: true, required: false });
  const s = readSession(req);
  res.json({ authenticated: !!s, required: true, clientId: clientId(), email: s?.email, name: s?.name });
});

/** Google ID token (from the Sign in with Google button) → session. */
authRouter.post("/api/auth/google", strict, express.json({ limit: "8kb" }), async (req, res) => {
  if (!authEnabled()) return res.json({ ok: true });
  const credential = req.body?.credential;
  if (typeof credential !== "string" || credential.length > 4096) return res.status(400).json({ error: "Missing Google credential." });
  try {
    google ??= new OAuth2Client(clientId());
    const ticket = await google.verifyIdToken({ idToken: credential, audience: clientId() });
    const p = ticket.getPayload();
    if (!p?.email || !p.email_verified) return res.status(401).json({ error: "Your Google account has no verified email address." });
    if (!allowed(p.email)) return res.status(403).json({ error: `${p.email} is not allowed to use this demo.` });
    issueSession(res, { email: p.email.toLowerCase(), name: p.name ?? p.email }, req.body?.remember === true ? REMEMBER_MS : TTL_MS);
    res.json({ ok: true });
  } catch (err) {
    console.warn("Google sign-in rejected:", (err as Error).message);
    res.status(401).json({ error: "Google sign-in failed. Please try again." });
  }
});

authRouter.post("/api/auth/logout", (_req, res) => {
  res.clearCookie(COOKIE, { path: "/" });
  res.json({ ok: true });
});

/* ---------- guards ---------- */

/** Every /api route except the auth routes needs a session. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  // Express matches routes case-insensitively ("/API/samples" reaches "/api/samples"), so compare lower-case.
  const p = req.path.toLowerCase();
  if (!authEnabled() || p.startsWith("/api/auth/") || !p.startsWith("/api/")) return next();
  if (readSession(req)) return next();
  res.status(401).json({ error: "Login required" });
}

/**
 * Per-person visits:
 *  - POST /api/visits: the new visit is recorded as owned by the signed-in person
 *  - /api/visits/<id>/…: only the owner gets through; everyone else gets 404 (no hint the visit exists)
 */
export async function visitOwnership(req: Request, res: Response, next: NextFunction) {
  if (!authEnabled()) return next();
  const user = userOf(req);
  if (!user) return next(); // requireAuth already answered

  const p = req.path.toLowerCase().replace(/\/+$/, "");
  if (req.method === "POST" && p === "/api/visits") {
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      const id = (body as { id?: unknown })?.id;
      if (res.statusCode < 400 && typeof id === "string") {
        setOwner(id, user).catch((err) => console.error(`[${id}] could not record owner:`, (err as Error).message));
      }
      return json(body);
    };
    return next();
  }

  const m = p.match(/^\/api\/visits\/([^/]+)(?:\/|$)/);
  if (!m) return next();
  const owner = await getOwner(m[1]).catch(() => null);
  if (owner && owner === user) return next();
  res.status(404).json({ error: "Not found" });
}
