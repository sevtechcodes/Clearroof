# Security report: Aikido scan of ClearRoof

ClearRoof handles photos and conversations from customers' homes, so security was part of the build from the first evening. This report covers:
- every finding Aikido reported
- how we fixed it, in code, not by ignoring it
- how we verified the fix

- **Repository:** [sevtechcodes/Clearroof](https://github.com/sevtechcodes/Clearroof)
- **Scanner:** [Aikido](https://app.aikido.dev): SAST, dependency (SCA) and secrets scanning
- **Policy:** every finding is fixed in code, with a test showing the attack is blocked. Nothing is closed by ignoring it.

## Summary

| # | Finding | Severity | Type | Status |
|---|---|---|---|---|
| 1 | Path traversal attack possible via Express.js `sendFile()` | 🔴 Critical (score 90) | SAST | ✅ Fixed in [`63f4a67`](https://github.com/sevtechcodes/Clearroof/commit/63f4a67); resolved by Aikido |
| 2 | `dangerouslySetInnerHTML` in React (`Drawing.tsx`) | 🟠 High | SAST | ✅ Fixed in [`c3e9bea`](https://github.com/sevtechcodes/Clearroof/commit/c3e9bea); resolved by Aikido |
| 3 | `actions/checkout` persists Git credentials (`ci.yml`) | 🟢 Low | CI | ✅ Fixed in [`c3e9bea`](https://github.com/sevtechcodes/Clearroof/commit/c3e9bea); resolved by Aikido |
| 4 | `raw-body` 3.0.2: DoS | 🟢 Low | SCA (transitive) | ⚠️ Open: no fixed version Express 5 can load yet; mitigated (see below) |

## Timeline (Saturday, 28 Nov 2026)

| Time | Event |
|---|---|
| 19:17 | While the repository was being connected to Aikido, a manual review hardened the API: strict security headers, rate limits, visit-ID validation, prototype-pollution guard ([`395e890`](https://github.com/sevtechcodes/Clearroof/commit/395e890)). `npm audit`: 0 vulnerabilities. |
| 19:19 | **Finding #1 reported** by Aikido's scan of that commit: critical path traversal in `server/index.ts`, line 190. |
| 19:21 | Fix written, tested against traversal attempts, and pushed ([`63f4a67`](https://github.com/sevtechcodes/Clearroof/commit/63f4a67)). The same protection was added to 3 similar code paths that were not flagged yet. |
| 19:21 | Aikido offered an AI-generated **AutoFix** patch, based on the code before the fix. We did **not** apply it (see below). |

---

## Finding 1: Path traversal via Express.js `sendFile()`

![Aikido finding: Path traversal attack possible via Express.js sendFile(), critical, server/index.ts line 190](aikido-finding-path-traversal.jpg)

**What Aikido reported**

> *A malicious actor could control the location of this file, which may allow them to retrieve files outside of the intended folder.*
>
> Critical · SAST · `server/index.ts`, line 190 · *Upgraded: AI assessed SAST finding to be likely exploitable*

The flagged code served a photo of a site visit:

```ts
app.get("/api/visits/:id/photos/:file", async (req, res) => {
  const v = await getVisit(visitId(req.params.id));
  const p = v?.photos.find((x) => x.file === req.params.file);
  if (!p) return res.status(404).end();
  res.sendFile(p.file, { root: path.join(visitDir(v!.id), "photos"), dotfiles: "deny" });
});
```

**Our analysis**

- The file name comes from the URL (`req.params.file`), which is untrusted input.
- It was already compared against the visit's own photo list, and `sendFile` used the `root` option, so we could not reproduce an exploit.
- But that protection was **indirect**: it relied on the photo list never containing a dangerous name. A scanner can't prove that, and neither can a reviewer at a glance.
- Security that has to be argued is weaker than security that is obvious, so we treated it as a real finding.

**Why we did not use AutoFix**

![Aikido AutoFix preview generated from the earlier version of the file](aikido-autofix-preview.jpg)

The AutoFix preview was generated from the code as it was at scan time. Merging an automatic patch on top of our own fix would have produced two competing changes to the same lines. We wrote the fix by hand, tested it, and let Aikido's re-scan confirm it.

**The fix** ([`63f4a67`](https://github.com/sevtechcodes/Clearroof/commit/63f4a67))

This follows Aikido's guidance: *"ensure that user-controlled variables in file paths are sanitized to not contain '..' or forward slashes… use the `root` option with `sendFile()`"*.

1. **One validator for every path segment** that comes from a request:

   ```ts
   const safeSegment = (raw: unknown): string | null => {
     const s = String(raw ?? "");
     if (!/^[\w][\w.-]{0,127}$/.test(s) || s.includes("..")) return null;
     return path.basename(s);
   };
   ```

   It allows letters, digits, `_`, `-` and `.` only. It rejects `..` and slashes, and returns the base name only.

2. **The photo route validates first**, then checks the visit's photo list, then serves only the validated base name from a fixed root, with dotfiles denied:

   ```ts
   app.get("/api/visits/:id/photos/:file", async (req, res) => {
     const file = safeSegment(req.params.file);
     if (!file) return res.status(400).end();
     const v = await getVisit(visitId(req.params.id));
     if (!v || !v.photos.some((x) => x.file === file)) return res.status(404).end();
     res.sendFile(file, { root: path.join(visitDir(v.id), "photos"), dotfiles: "deny" });
   });
   ```

3. **The same protection on every other file access built from request data.** Aikido had not flagged these yet:
   - `GET /api/data/*`: every segment validated, image types only, served via `root`
   - `POST /api/visits`: the `checklist`, `transcript` and `sampleImages` paths go through the same validator before any file is read
   - visit IDs must match the server-generated format before any disk access (`visitId()` in `server/index.ts`, plus a second check in `server/store.ts`)

**Verification**

We tested against the running server after the fix:

| Request | Expected | Result |
|---|---|---|
| `GET /api/visits/<id>/photos/01_roof_overview.jpg` (normal photo) | 200 | ✅ 200 |
| `GET /api/visits/<id>/photos/..%2F..%2F.env` | rejected | ✅ 400 |
| `GET /api/data/cases/..%2F..%2F.env` | rejected | ✅ 400 |
| `POST /api/visits` with `checklist=../.env` | rejected | ✅ `Invalid path` |
| `GET /api/visits/..%2F..%2Fetc` (crafted visit ID) | rejected | ✅ 404 |
| `PATCH /api/visits/<id>/items/__proto__` (prototype pollution) | rejected | ✅ 400 |
| Normal demo flow: create visit, sample photos, test photos | works | ✅ |

**Status:** ✅ fixed in code, verified locally and resolved by Aikido's re-scan.

---

## Hardening beyond the findings

| Area | Measure | Where |
|---|---|---|
| HTTP headers | helmet with a strict Content-Security-Policy (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options`, `x-powered-by` disabled | `server/index.ts` |
| Abuse and cost | Rate limits: 600 requests/min per IP on `/api`, 20/min on routes that trigger paid AI calls (Gemini, Gradium, Tavily) | `server/index.ts` |
| Input validation | Visit-ID format check, path-segment validator, item IDs must exist in the checklist (blocks `__proto__`), `note` must be a string, JSON body limit 1 MB | `server/index.ts`, `server/store.ts` |
| Uploads | Image file types only, 20 MB per file, max 80 files, sanitised file names | `server/index.ts` |
| Secrets | API keys only in `.env` (git-ignored). The full git history was checked: no keys | `.gitignore` |
| Dependencies | `npm audit`: 0 known vulnerabilities | `package-lock.json` |
| External calls | Timeouts on every outbound request (Gemini 90 s, Gradium 60 s, Tavily 15 s) | `server/gemini.ts`, `server/voice.ts`, `server/pipeline/research.ts` |

## Final scan result

### Scan of Sun 29 Nov 2026, 12:16 (before the last fixes)

Aikido workspace `sevtechcodes`, repository **Clearroof**, branch `main`: **3 open issues, 4 issues solved**.

| Finding | Severity | Status |
|---|---|---|
| Using `dangerouslySetInnerHTML` in React, `Drawing.tsx` | High | ✅ Fixed in c3e9bea (12:22): F13 drawings are parsed and cleaned, then inserted as SVG nodes |
| GitHub Action `actions/checkout` persists Git credentials, `ci.yml` | Low | ✅ Fixed in c3e9bea: `persist-credentials: false` |
| `raw-body` 3.0.2: attacker can trigger DoS | Low | ⚠️ Open: transitive dependency of Express 5 (`express` → `body-parser` → `raw-body`). The JSON body limit (1 MB) and the rate limits reduce the risk |

<p>
  <img src="aikido-scan-1216-overview.jpg" alt="Aikido repository detail for Clearroof: 3 issues, 4 issues solved, first issue dangerouslySetInnerHTML in Drawing.tsx" width="260">
  <img src="aikido-scan-1216-issues.jpg" alt="Aikido issues: Drawing.tsx High, raw-body DoS Low, GitHub Action checkout persist credentials" width="260">
  <img src="aikido-scan-1216-end.jpg" alt="Aikido issues list end: ci.yml checkout finding Low, no more issues to show" width="260">
</p>

### Final scan of the latest code (after c3e9bea)

Aikido workspace `sevtechcodes`, repository **Clearroof**, branch `main`: **1 open issue (Low), 6 issues solved today**. No critical, high or medium findings remain.

<img src="aikido-scan-final.jpg" alt="Aikido repository detail for Clearroof on main: 1 issue, 6 issues solved today; the only open issue is raw-body, Attacker can trigger DOS-attack, Low" width="300">

**The remaining Low finding: `raw-body` 3.0.2 (DoS)**

- It is not in our code: Express 5 pulls it in (`express` → `body-parser` 2.4 → `raw-body` 3.0.2).
- The only fixed release, `raw-body` 4.0, is an ES module; `body-parser` loads it with `require()`, so forcing it would break every request body (uploads, JSON). No fixed 3.x release exists.
- Mitigations in place: strict body limits on every route (1 MB JSON, 5–25 MB audio, 30 MB per upload request), rate limits (20/min on paid AI routes, 600/min on `/api`), and Cloud Run's 32 MB request cap.
- We will update as soon as `body-parser` ships with a fixed `raw-body`.
