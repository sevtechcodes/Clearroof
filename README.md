# ClearRoof

### One visit is enough.

**ClearRoof** turns the photos and the conversation from a home visit into a **filled installer checklist**. Every answer comes with its **evidence**, and **flags** point to what is missing, contradictory or easy to overlook. It is built for the *Site Visit Copilot* challenge by Reonic at **Big Berlin Hack 2026**.

![ClearRoof review screen: house X-ray, readiness, critical findings and the evidence-backed checklist](docs/images/review.png)

| | |
|---|---|
| ⏱ **1–3 min** | from photos and conversation to a filled checklist (~40 s for 6 photos; ~2½ min for Reonic's 78-item checklist and a 30-minute conversation) |
| 🔎 **100 %** | of answers carry evidence: a photo, a transcript quote, or a human correction |
| ✅ **48 / 48** | checks on Reonic's real checklist and 3 real transcripts, with strict scoring ([Testing](#testing)) |
| 🛡 **0** | open security findings is the goal ([Security](#security)) |

**▶ Live demo:** [clearroof-852465351804.europe-west3.run.app](https://clearroof-852465351804.europe-west3.run.app). Sign in with any Google account; your visits are private to you.

---

## Contents

1. [The problem](#the-problem)
2. [What ClearRoof does](#what-clearroof-does)
3. [Demo walkthrough](#demo-walkthrough)
4. [How it works](#how-it-works)
5. [Testing](#testing)
6. [Partner technologies](#partner-technologies)
7. [Gemini model documentation](#gemini-model-documentation)
8. [Tech stack](#tech-stack)
9. [Setup](#setup)
10. [API reference](#api-reference)
11. [Project structure](#project-structure)
12. [Security](#security)
13. [Known limitations](#known-limitations)
14. [Data and licensing](#data-and-licensing)

---

## The problem

Before an installer can plan a solar, battery or heat pump system, a consultant visits the home, takes photos and talks to the homeowner. Afterwards someone fills out a **checklist** covering the roof, meter cabinet, heating, heat pump location and the customer's wishes. Planners design the system from that checklist.

Filling it out by hand is slow, and important things slip through:

- an **outdated meter cabinet** (wooden board, screw-in fuses, no free meter space), one of the most expensive surprises
- an **asbestos roof** (old corrugated fibre cement)
- a **photo nobody took**
- a homeowner who says "we have a tank" when the photo shows a combi boiler

These surface later, as a **second visit** or a surprise on **installation day**. Installer capacity is the bottleneck of the energy transition, and every hour spent on a repeat visit is an hour not spent installing.

## What ClearRoof does

| Input | ClearRoof | Output |
|---|---|---|
| Unsorted site-visit photos | **Sees:** sorts each photo, checks its quality, reads facts and risks | Filled checklist, photos in the right slots |
| Meeting transcript | **Listens:** extracts answers with verbatim quotes | **Evidence** for every answer |
| On-site voice notes 🎙 | **Cross-checks:** photo vs. homeowner, and flags disagreements | **Flags:** missing, conflict, risk, quality |
| The checklist (any, built from Reonic's building blocks) | **Validates:** rejects invented quotes and invalid options | **Why it matters:** regulations and guidance with sources |

**Key features**

- **House X-ray.** A cutaway drawing of the home with six zones: customer wishes, roof, building and access, meter cabinet, heating, heat pump spot. Each zone glows by status and shows a count of open items. While Gemini reads the photos, each one flies into its zone. Click a zone to focus the checklist on it.
- **Evidence everywhere.** Every answer links to its source. A photo opens in a viewer with what the AI saw. A quote jumps to the transcript, where the exact words are highlighted.
- **Conflicts side by side.** "📷 Photos show" next to "💬 Homeowner said". One click on the right option resolves it.
- **Human in the loop.** Answer options are clickable chips. A correction becomes ground truth, and the checklist is re-checked around it. Changed items flash, and a message summarises what changed ("1 conflict resolved · 3 open").
- **Add a photo or a voice note** at any time. Only the new input is processed.
- **Why this matters.** Critical flags come with a short explanation and sources from the web (via Tavily), e.g. *"PV mounting on asbestos cement roofs is not permitted under TRGS 519."*
- **Export for planner.** The full result as JSON.

## Demo walkthrough

The five-minute demo Reonic asked for, step by step:

1. **A visit happens.** Open ClearRoof and pick the demo visit *"Asbestos old meter"* (6 photos and a conversation), or drop in your own photos and transcript.

   ![Start screen](docs/images/start.png)

2. **The checklist fills itself.** A four-step progress tracker runs while the photos fly into the house. After about 40 seconds the review screen opens: 62 % filled with evidence, and 6 critical findings in red.
3. **Gaps and conflicts.** ClearRoof flags:
   - the **asbestos roof**: corrugated fibre cement from 1978, with TRGS 519 sources
   - the **old meter cabinet** the homeowner calls "fine": a conflict with photo and quote side by side
   - the **hot water conflict**: the homeowner says "a small heater under the sink", the photo shows a 150 l tank
   - the **missing house connection box photo**
   - a **blurry photo with a finger** in it

   Click "Hot water tank", and the conflict resolves, the flag disappears and the checklist updates. Then record a **voice note** ("the house connection box is behind a locked door"). It is transcribed by Gradium, added to the conversation, and the checklist updates again.
4. **How we know it works.** Run `npm run eval` to score 3 self-built test visits (54 checks), including a control house where ClearRoof must not invent problems. See [Testing](#testing).

## How it works

A **pipeline of separate, inspectable steps**, not one big prompt. Each step has one job, and its output is stored and visible in the UI.

```mermaid
flowchart LR
    P[📷 Photos] --> T1
    C[💬 Transcript<br/>+ 🎙 voice notes] --> T2
    V[🎙 Voice note] -->|Gradium STT| C

    subgraph parallel [runs in parallel]
      T1["1 · Photo triage<br/>Gemini vision, 1 call per photo<br/>category · slot · quality · facts · risks"]
      T2["2 · Conversation<br/>Gemini text-only<br/>answers + verbatim quotes"]
    end

    T1 --> F
    T2 --> F
    H[✋ Human corrections] --> F
    F["3 · Cross-check<br/>Gemini on structured facts only<br/>filled · conflict · missing · needs human"] --> VAL
    VAL["4 · Validate<br/>deterministic, no LLM<br/>grounding · options · rules"] --> R
    R["5 · Why it matters<br/>Tavily web search<br/>rules + sources"] --> OUT[✅ Checklist + evidence + flags]
```

| # | Step | File | Engine | What it does |
|---|---|---|---|---|
| 1 | **Photo triage** | [`server/pipeline/triage.ts`](server/pipeline/triage.ts) | Gemini vision, one call per photo, 4 in parallel | Category, which image slots the photo belongs to, quality (blur, dark, reflection, finger, cut off), facts relevant to the checklist, risks. The prompt carries the domain knowledge: screw-in fuses, fibre cement and asbestos, combi boilers, and so on. **Cached per photo**, so an added photo is the only one analysed. |
| 2 | **Conversation** | [`server/pipeline/extract.ts`](server/pipeline/extract.ts) | Gemini, text only | Answers to checklist questions from the transcript. Each answer carries a **verbatim quote and segment number**. Uncertain speech ("I think…") lowers confidence. It never sees the photos, so it cannot mix up *heard* and *seen*. |
| 3 | **Cross-check** | [`server/pipeline/fuse.ts`](server/pipeline/fuse.ts) | Gemini on the **structured outputs** of steps 1 and 2 only | Combines both sources per item: a clear photo usually beats a spoken guess, disagreements become `conflict`, missing support becomes `missing`. Human corrections are ground truth. Adds planner flags and a web search query for critical ones. |
| 4 | **Validate** | [`server/pipeline/validate.ts`](server/pipeline/validate.ts) | **Plain code, no LLM** | The safety net. Every quote must really exist in the transcript, and every photo must exist. Answers are forced onto valid options. Answers without surviving evidence or with low confidence become `needs_human`. Photos are sorted into image slots, and empty slots become `missing`. Domain rules make sure asbestos, outdated meter cabinets and missing tanks are never dropped. Signatures are left for humans. |
| 5 | **Why it matters** | [`server/pipeline/research.ts`](server/pipeline/research.ts) | Tavily | For up to 4 critical flags, looks up the rule or guidance behind the flag and attaches a short answer and sources. One search per distinct question, cached. |

**Design decisions**

- **Gaps are flagged, not invented.** Missing evidence → `missing`. Weak evidence → `needs_human`. A model answer is kept only if step 4 can verify its evidence.
- **Steps 1 and 2 never see each other's input**, so a conflict between photo and homeowner is detected, not blended away.
- **Corrections are cheap.** A human correction re-runs only steps 3 to 5. Photos are not analysed again.
- **Any checklist.** [`server/checklist.ts`](server/checklist.ts) flattens any JSON built from Reonic's building blocks (`Title`, `Description`, `Radio`, `Checkbox`, `Freetext`, `Image`, `Signature`) into items, whatever the nesting. Nothing about the example checklist is hard-coded.

**Item statuses**

| Status | Meaning |
|---|---|
| 🟢 `filled` | Answer with verified evidence |
| 🟠 `conflict` | Photo and conversation disagree. Both sides are shown |
| 🟣 `needs_human` | Weak or unverifiable evidence, or low confidence |
| 🔴 `missing` | Nothing supports an answer, or no photo for a slot |
| ⚪ `skipped` | Signatures, which a person signs |

## Testing

We test on two kinds of visits, each with an `expected.json` written **before** running the pipeline:

- **Reonic's real data:** Reonic's example checklist (78 items, 18 photo slots) with each of their 3 real transcripts (~330 lines each). We read the transcripts and wrote down the correct answers. These cases contain Reonic's data, so they live in the git-ignored `data/reonic/cases/`.
- **Self-built photo visits:** Reonic's example photos and transcripts don't belong to the same houses, so we built complete visits ourselves: photos generated with a Gemini image model from written prompts ([`scripts/gen-images.ts`](scripts/gen-images.ts)), a transcript, and the expected answers.

```bash
npm run eval              # all cases
npm run eval -- t2        # one case
```

[`server/eval.ts`](server/eval.ts) checks values, statuses, photo slots, flags that **must** appear, flags that **must not** appear, and photo-quality flags. **Scoring is strict:** an answer only counts when it is correct **and** shown as answered. A correct value that is still marked "conflict" or "to check" is a miss.

| Case | What it tests | Result |
|---|---|---|
| Reonic transcript 1 (gas boiler, 1959 house) | Homeowner says "beaver tails", consultant corrects to Frankfurt pans; pitch estimated 25°, drone measures 28°; two meters to merge; spelled-out meter number | **17 / 17** |
| Reonic transcript 2 (oil heating, solar thermal) | Homeowner guesses the neighbour is "ten, twelve metres" away, consultant measures 7.40 m; forgotten balcony solar kit (800 W, 2024); no meter cabinet replacement | **17 / 17** |
| Reonic transcript 3 (oil heating, terraced house) | Pitch "forty, I think", then 35° from the roofer's invoice; guessed 6 m, measured 3.60 m; EEBUS, module 1, no second meter | **14 / 14** |
| [`case-01-asbestos-old-meter`](data/cases/case-01-asbestos-old-meter) | Asbestos roof; old meter cabinet the homeowner calls "fine"; hot water conflict; missing house connection box photo; blurry photo with a finger | 19–21 / 21 |
| [`case-02-clean-modern-house`](data/cases/case-02-clean-modern-house) | **Control case:** modern house, sources agree. ClearRoof must **not** invent problems | 15–19 / 19 |
| [`case-03-combi-boiler-bad-photos`](data/cases/case-03-combi-boiler-bad-photos) | Homeowner claims "a big tank", photo shows a combi boiler; meter cabinet photo too dark; heating photo ruined by a reflection; neighbour wall 3 m away | **14 / 14** |

Model: `gemini-4-hydrogen`. Reonic's transcripts pass in every run. On the generated photo visits, results vary by a few checks between runs: the model sometimes marks a correct answer as "conflict" because the generated photos of one "house" are not fully consistent with each other.

We also ran photo triage on all **48 example photos Reonic provided** (`scripts/triage-folder.ts`, 88 s). Every photo was assigned a sensible category. It caught:
- old meter cabinets with screw-in fuses
- the fibre cement roof
- a 3 × 35 A main fuse
- existing PV, solar thermal and a wallbox
- a heritage half-timbered facade
- neighbours closer than 5 m
- blurry, dark, reflective and cut-off photos

**What testing taught us**

- **A false alarm, found and fixed.** In the clean-house case, a domain rule fired on the sentence *"no replacement needed"* and flagged a brand-new meter cabinet as outdated. Rules now only react to *risks* the model reports, and never to negated sentences.
- **Our expected answers were wrong twice.** The image generator added a cross gable and solar panels we had not asked for, and ClearRoof reported both. We corrected the ground truth, not the pipeline.
- **Inconsistent photos are flagged, not hidden.** When two generated photos show different roofs, ClearRoof reports a conflict or asks a human, which is the right answer.
- **Variance.** Borderline items can come out as `conflict` in one run and `needs_human` in another, so the eval accepts either where both are defensible.
- **Honest scoring changed our numbers.** We first counted a correct value as a pass even when the UI still showed it as "to check". With strict scoring, Reonic's cases stayed at 48/48, while our generated photo cases dropped by a few checks. We publish the strict numbers.
- **A code review found real bugs**, all fixed: fuzzy option matching turned "unknown" into "No"; a negation filter hid the "no hot water tank" warning; overlapping runs on one visit; an authentication bypass via upper-case URLs. See [docs/security/AIKIDO.md](docs/security/AIKIDO.md) for security findings.

## Partner technologies

| Partner | Role in ClearRoof | Where |
|---|---|---|
| **Google DeepMind Gemini** | The core of the pipeline: photo triage (vision), conversation extraction and cross-checking. A Gemini image model also generated the test photos. | [`server/gemini.ts`](server/gemini.ts), [`server/pipeline/`](server/pipeline/) |
| **Gradium** | 🎙 On-site **voice notes**. Recorded in the browser, converted to 24 kHz mono WAV, transcribed with Gradium speech-to-text (`POST /api/speech/asr`), added to the conversation as *"Consultant (voice note)"*. Then the checklist updates. | [`server/voice.ts`](server/voice.ts), [`web/src/VoiceNote.tsx`](web/src/VoiceNote.tsx) |
| **Tavily** | 🔎 **Why this matters.** Looks up the regulation or guidance behind critical flags (e.g. TRGS 519 for asbestos, VDE-AR-N 4100 for meter cabinets, noise rules for heat pumps) and shows a short answer with sources. | [`server/pipeline/research.ts`](server/pipeline/research.ts) |
| **Aikido** | 🛡 **Security scanning** of this repository. Every finding is documented and fixed in code. | [`docs/security/AIKIDO.md`](docs/security/AIKIDO.md) |

## Gemini model documentation

All calls go through one wrapper, [`server/gemini.ts`](server/gemini.ts):
- the official `@google/genai` SDK
- JSON output (`responseMimeType: application/json`)
- `temperature 0.1`
- 2 retries with backoff
- a 90 s timeout per call
- a concurrency pool for photos

| Use | Model | Why |
|---|---|---|
| Photo triage (step 1) | `gemini-4-hydrogen` (default) | Multimodal, about **4 s per photo**. In our timing on the same photo, `gemini-4-carbon` took about 11 s and `gemini-4-neon` about 13 s, with comparable descriptions. Speed matters because a visit has many photos. |
| Conversation extraction (step 2) | `gemini-4-hydrogen` | Text-only structured extraction with verbatim quotes. |
| Cross-check (step 3) | `gemini-4-hydrogen` | Reasons over compact structured facts, not raw images, so the call stays small and traceable. |
| Test photo generation | `gemini-3.1-flash-image` | Fictional site-visit photos for our test cases (`scripts/gen-images.ts`). |

- **Switching models:** set `GEMINI_MODEL` in `.env`. Every step uses it, and `npm run eval` scores the change.
- **Listing the models your key can use:** `npx tsx scripts/models.ts`.

## Tech stack

| Layer | Technology |
|---|---|
| Language | TypeScript (strict), Node.js 20+ |
| Frontend | React 19, Vite, plain CSS (design tokens), hand-drawn SVG house, MediaRecorder + Web Audio for voice |
| Backend | Express 5, multer (uploads), helmet (security headers), express-rate-limit |
| AI | `@google/genai` (Gemini), Gradium REST STT, Tavily Search API |
| Storage | One JSON file per visit in `runs/` (no database needed for the demo) |
| Tooling | `tsx`, `concurrently`, headless Chrome for UI screenshots |

## Setup

**Prerequisites:** Node.js 20 or newer, and a Gemini API key. Tavily and Gradium are optional; their features switch off without a key.

```bash
git clone https://github.com/sevtechcodes/Clearroof.git
cd Clearroof
npm install
cp .env.example .env       # then add your keys
npm run dev                # API on :8787, UI on http://localhost:5173
```

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Gemini API key |
| `GEMINI_MODEL` | | Model for all pipeline steps (default `gemini-4-hydrogen`) |
| `GEMINI_TIMEOUT_MS` | | Per-call timeout (default `90000`) |
| `TAVILY_API_KEY` | | Enables "Why this matters" |
| `GRADIUM_API_KEY` | | Enables 🎙 voice notes |
| `PORT` | | API port (default `8787`) |

| Command | What it does |
|---|---|
| `npm run dev` | API and UI with hot reload |
| `npm run build` then `npm start` | Production build; the API also serves the UI |
| `npm run eval` | Score the pipeline on `data/cases/` |
| `npm run typecheck` | TypeScript check |
| `npx tsx scripts/gen-images.ts data/cases/<case>` | Generate test photos from `photos.prompts.json` |
| `npx tsx scripts/triage-folder.ts <dir>` | Triage a folder of photos and print a summary |
| `npx tsx scripts/gradium-test.ts <file.wav>` | Test Gradium speech-to-text |

**Using Reonic's example data:** put it in `data/reonic/` (git-ignored). Checklists, transcripts and photos found under `data/` appear automatically in the start screen.

## API reference

All endpoints are JSON unless noted. Endpoints that trigger AI calls are rate limited to 20 requests per minute per IP, and all `/api` routes to 600 per minute.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/samples` | Checklists, transcripts, photos and test cases found in `data/` |
| `GET` | `/api/features` | Which optional features are enabled (`voice`, `research`) and the active model |
| `POST` | `/api/visits` | Create a visit and start the pipeline. `multipart/form-data`: `checklist` (path in `data/`) or `checklistFile`; `transcript`, `transcriptText` or `transcriptFile`; `photos[]` and/or `sampleImages` (JSON list). Returns `{ id }` |
| `GET` | `/api/visits/:id` | Visit state: checklist, photos, transcript, triage, `result.items`, `result.flags`, `status`, `log` |
| `GET` | `/api/visits/:id/photos/:file` | A photo of the visit |
| `POST` | `/api/visits/:id/photos` | Add photos. Only new ones are triaged, then steps 3 to 5 run |
| `PATCH` | `/api/visits/:id/items/:itemId` | Correct an item: `{ value }`, or `{ clear: true }` to undo. Steps 3 to 5 re-run around it |
| `POST` | `/api/visits/:id/voice` | Body: WAV audio. Transcribed with Gradium, added to the conversation, pipeline re-runs. Returns `{ text, segment }` |
| `POST` | `/api/visits/:id/rerun` | Re-run everything from scratch. Corrections are kept |

**Result format** (per item), close to the format Reonic suggested:

```json
"hot_water_supply": {
  "value": ["Hot water tank"],
  "status": "conflict",
  "confidence": 0.85,
  "evidence": [
    { "type": "transcript", "segment": 9, "quote": "we just have a small heater under the sink" },
    { "type": "photo", "file": "04_boiler_with_tank.jpg", "detail": "Floor-standing hot water storage tank next to the gas boiler" }
  ],
  "note": "Homeowner mentions an instantaneous heater, but the photo shows a tank."
}
```

## Project structure

```
server/
  index.ts              Express API, uploads, security middleware
  checklist.ts          Generic checklist loader (any nesting of Reonic building blocks)
  transcript.ts         Transcript loader (JSON or text) + quote grounding
  gemini.ts             Gemini client: JSON calls, retries, timeout, concurrency pool
  voice.ts              Gradium speech-to-text
  store.ts              Visit persistence (runs/<id>/visit.json)
  eval.ts               Scores the pipeline against data/cases/*/expected.json
  pipeline/
    triage.ts           1 · photo triage (vision)
    extract.ts          2 · conversation extraction
    fuse.ts             3 · cross-check
    validate.ts         4 · deterministic validation + domain rules
    research.ts         5 · Tavily "why it matters"
    run.ts              orchestration
web/src/
  Setup.tsx             Start screen: demo visits, drag & drop, photo library
  VisitView.tsx         Review screen: overview, checklist, flags, photos, transcript, lightbox
  HouseMap.tsx          The house X-ray (SVG)
  VoiceNote.tsx         Recorder with live waveform + WAV encoding
data/cases/             Self-built test visits (photos, transcript, checklist, expected answers)
scripts/                Image generation, batch triage, API tests
docs/                   Screenshots and security report
```

## Deployment

ClearRoof runs on **Google Cloud** in Frankfurt (europe-west3):

| Piece | Service |
|---|---|
| App (API + built UI, one container) | **Cloud Run**, 1 always-on instance, built by **Cloud Build** from the committed code ([`Dockerfile`](Dockerfile)) |
| Visits, photos, private sample data | **Cloud Storage**, private bucket mirrored by [`server/store.ts`](server/store.ts) |
| API keys | **Secret Manager**, read only by the app's own service account |
| Sign-in | **Google Identity Services** ("Sign in with Google"), verified server-side ([`server/auth.ts`](server/auth.ts)) |
| Quality gate | **GitHub Actions** CI on every push: type check, dependency audit, production and container build |

```bash
PROJECT_ID=<project> REGION=europe-west3 ./scripts/gcp-setup.sh   # once: bucket, service account, secrets
PROJECT_ID=<project> REGION=europe-west3 ./scripts/deploy.sh      # build + deploy + smoke test
```

The runtime service account can only read its own secrets and read/write its own bucket. Reonic's example data is copied to the private bucket and synced at startup; it is never part of the repository or the container image.

## Security

ClearRoof handles customer photos and conversations, so we scanned it with **Aikido** from the start and fixed every finding in code.

- Strict **Content-Security-Policy** and security headers (helmet). `x-powered-by` is disabled.
- **Rate limits**, tighter on endpoints that trigger paid AI calls.
- **Path traversal protection.** Visit IDs must match the generated format. Every file name and path segment is validated (no `..`, no slashes, safe characters only) before any file access, and files are served through `sendFile`'s `root` option with dotfiles denied.
- **Prototype pollution protection.** Corrections are only accepted for real checklist item IDs.
- **Uploads:** image types only, 20 MB per file, sanitised file names.
- **Secrets** live only in `.env` (git-ignored). The full git history contains no keys.
- `npm audit`: **0 vulnerabilities**.

Full report, including each Aikido finding, the fix and how we verified it: **[docs/security/AIKIDO.md](docs/security/AIKIDO.md)**.

## Known limitations

- **Speed.** A full Reonic visit (78 items, a 30-minute conversation) takes about 2–3 minutes. Corrections afterwards are instant, because they re-validate without calling the AI again.
- **LLM variance.** Borderline items can change between `conflict` and `to check` from run to run.
- **Voice notes** are transcribed after recording (Gradium REST), not streamed live yet.
- **Synthetic test photos.** Our test photos are AI-generated, so photos within one case are not always fully consistent. Reonic's example photos and transcripts are not from the same houses, so combining them produces conflicts that would not occur on a real visit.
- **Sign-in** is "Sign in with Google" with per-person visits. An optional `ALLOWED_EMAILS` allowlist restricts who can sign in; a production version would add installer organisations and roles.

## Data and licensing

- All data is **fictional**. Our test photos are AI-generated (see `photos.prompts.json` in each case), and transcripts and checklists are written by us.
- Reonic's example data was used **only for this hackathon** and is **not** part of this repository (`data/reonic/` is git-ignored).
- No real personal data is processed or stored.

---

**ClearRoof: one visit is enough.** Built at Big Berlin Hack 2026 for the Reonic track.
