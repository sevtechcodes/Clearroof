# ClearRoof

### One visit is enough.

**ClearRoof** turns the photos and the conversation from a home visit into a **filled installer checklist**. Every answer comes with its **evidence**, and **flags** point to what is missing, contradictory or easy to overlook. It is built for the *Site Visit Copilot* challenge by Reonic at **Big Berlin Hack 2026**.

![ClearRoof review screen: the house with its zones, readiness, critical findings and the evidence-backed checklist](docs/images/review-3d.png)

| | |
|---|---|
| ✅ **47–48 / 48** | checks on **Reonic's real checklist and 3 real transcripts**, with strict scoring ([Testing](#testing)) |
| 🔎 **100 %** | of answers carry evidence: a photo, a transcript quote, or a human correction |
| 🧭 **5 steps** | photos → conversation → cross-check → deterministic validation → "why it matters", not one giant prompt ([Technical depth](#technical-depth)) |
| ⏱ **< 1 min** | from photos and a 30-minute conversation to Reonic's full 78-item checklist (sections run in parallel); corrections afterwards are instant |

[![ClearRoof 2-minute demo video: click to play](docs/images/demo-video.jpg)](https://www.youtube.com/watch?v=tmzml-p_Ggs)

**▶ [Watch the 2-minute demo video on YouTube](https://www.youtube.com/watch?v=tmzml-p_Ggs)** (click the image or the link; also in the repo as [mp4](docs/pitch/ClearRoof-demo.mp4))

**▶ Live demo:** [clearroof-852465351804.europe-west3.run.app](https://clearroof-852465351804.europe-west3.run.app). Sign in with any Google account; your visits are private to you.

**Documentation:** this README covers the product, architecture, testing, every API and tool, setup and deployment. More in [`docs/`](docs/):
- [Security report](docs/security/AIKIDO.md): Aikido findings, fixes and how we verified them
- [Demo video on YouTube](https://www.youtube.com/watch?v=tmzml-p_Ggs) (2 minutes, also as [mp4](docs/pitch/ClearRoof-demo.mp4))
- [Pitch deck](docs/pitch/ClearRoof-pitch.pdf) ([HTML version](docs/pitch/index.html)) and [demo script](docs/pitch/SCRIPT.md)

---

## Contents

1. [The problem](#the-problem)
2. [What ClearRoof does](#what-clearroof-does)
3. [Technology at a glance](#technology-at-a-glance)
4. [Screenshots](#screenshots)
5. [Demo walkthrough](#demo-walkthrough)
6. [How it works](#how-it-works)
7. [Technical depth](#technical-depth)
8. [Testing](#testing)
9. [Partner technologies](#partner-technologies)
10. [Gemini model documentation](#gemini-model-documentation)
11. [Frameworks, libraries and services](#frameworks-libraries-and-services)
12. [Setup](#setup)
13. [API reference](#api-reference)
14. [Project structure](#project-structure)
15. [Deployment](#deployment)
16. [Security](#security)
17. [Known limitations](#known-limitations)
18. [Data and licensing](#data-and-licensing)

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
| Unsorted site-visit photos (upload, in-app camera or library) | **Sees:** sorts each photo into its slot, checks its quality, reads facts and risks | Filled checklist, photos in the right slots |
| The conversation (transcript, recording or upload), on-site voice notes 🎙 and a spoken interview | **Listens:** extracts answers with verbatim quotes; measured values beat guesses | **Evidence** for every answer |
| The checklist, in Reonic's own format | **Cross-checks** photo vs. homeowner, then **validates** in plain code | **Findings:** missing, conflict, risk, quality, each with "why it matters" |

**Key features**

- **The house as the map.** A 3D model of the home (with a matching 2D front view) and six zones: customer wishes, roof, building & access, meter & grid, heating & hot water, heat pump spot. Zones glow by status, photos fly into their zone while Gemini reads them, and a click opens the **zone panel**: that zone's questions, photos and findings, editable in place, like Reonic's room-by-room capture.
- **Evidence everywhere.** Every answer links to its source. A photo opens with what the AI saw and its **F13 technical drawing**: walls and roof drawn as clear glass with dark outlines, so you see what is inside. A *Technical drawing (F13) ↔ Real photo* slider moves back and forth on its own until you drag it. A quote jumps to the conversation, where the exact words are highlighted.
- **Photos from another house are caught.** The outside photos (roof, front, garden, heat pump spot) are compared side by side in one Gemini vision call. A photo is reported only when the model is confident and names visible differences (floors, roof covering and colour, facade, windows, garage, house number), e.g. *"Photo 4 may show a different house than Photo 1: anthracite tiles and an attached garage instead of a grey corrugated roof without garage (house number 8 vs 12)."* It even caught that some of our own AI-generated test photos do not show the same house.
- **Conflicts side by side.** "📷 Photos show" next to "💬 Homeowner said". One click on the right option resolves it.
- **Human in the loop.** Answer options are clickable chips. A correction is applied **instantly** (no AI call) and never changes other answers. Changed items flash, and a message summarises what changed.
- **Fill the gaps, sorted by who answers.** Everything still open is grouped: **questions for the homeowner** (only what the homeowner can answer), **photos still needed**, and **checks for the consultant on site** (e.g. "Can scaffolding be put up?"). Questions that Reonic's checklist asks twice (solar and heat pump parts) are listed once, and optional notes are left out. On a Reonic visit this turned 38 "open questions" into 7 real questions, 16 photos and 5 on-site checks. A ready-made email to the homeowner (questions, photos and "please confirm") opens in your own email app.
- **Live check.** Talk on site: every few seconds ClearRoof transcribes what you said (Gradium) and shows which checklist questions it heard answered, with the exact words, marked "new", "same as checklist" or "differs". A suggestion appears only if its quote really is in what was said and its answer is one of the item's options. Nothing is saved until "Add to the visit", which runs the full pipeline.
- **Emails as a source.** Paste the homeowner's reply or open an `.eml`/`.txt` file. Quoted earlier messages and the signature are dropped; the rest joins the conversation as *"Email from …"*, so answers from it need a verbatim quote from the email, and evidence shows "✉ email".
- **Ask by voice.** ClearRoof reads the open questions aloud one by one (Gradium text-to-speech), the homeowner answers, and the answer is transcribed (Gradium speech-to-text). The answers are added to the conversation and the checklist updates, quoting the spoken words as evidence.
- **Ready to sign.** Each section shows Reonic's completion rule ("3/4 required answered" or "✓ Ready for your signature"). The AI never signs.
- **Why this matters.** Critical findings come with the rule behind them and sources (via Tavily), e.g. *"PV mounting on asbestos cement roofs is not permitted under TRGS 519."*
- **Checklist library.** All checklists in one place (Reonic's example, our short test checklist, and your uploads), each with a preview of its sections and questions. Upload a checklist once (Reonic's format or a simple list of items); it is checked, saved to your library and offered in the dropdown on every new visit.
- **Home, All visits, New visit.** After signing in you land on **Home** (what ClearRoof does and how to start a visit in 3 steps: choose the checklist for the visit's purpose, add the conversation, add photos). **All visits** lists your own visits (named by customer or address, with progress at a glance) and the demo visits; **+ New visit** is the form. Sign in with Google; each consultant sees only their own visits.
- **Planner report.** The main "Share" action on the review screen shows its state (**Draft**, **1 of 2 approved**, **✓ Final**). The report itself is one styled, printable document (save as PDF, colours included): a header with the % answered, stat tiles, numbered critical findings with "why it matters", what is still open (homeowner questions, photos, on-site checks), every answer with its evidence and status, and the photos.
- **Final review and approval.** In the report, "Review & correct" lets the consultant or planner fix any answer right in the report (instant, no AI call). Both then approve with their name; the report is marked **Final** only when both approvals match the current checklist. Any later change cancels the approval.
- **Export for Reonic (JSON)** with Reonic's item and option ids, evidence and findings, ready to import.
- **Works on a phone.** Sign-in page, review screen, photo viewer, house legend, demo cards and the report fit a phone screen, for use on site.
- **Clear flow on the review screen:** *1 · Complete* (Fill the gaps, Add photo from the device or the ready photo library, Voice note, Live check, Add email) → *2 · Share* (Planner report, Export for Reonic). The checklist updates automatically after every change.

## Technology at a glance

| Purpose | Technology | Notes |
|---|---|---|
| **Language** | TypeScript (strict) | Server and web app |
| **Runtime** | Node.js 22, `tsx` | Runs the TypeScript server directly, also in production |
| **Backend framework** | Express 5 | REST API, also serves the built web app |
| **Frontend framework** | React 19 | Single-page app |
| **Build tool / dev server** | Vite | Dev server with hot reload, production build |
| **Styling** | Plain CSS with design tokens | No CSS framework; Inter font (Google Fonts) |
| **3D graphics** | Three.js | The 3D house: zones, real photos, install routes, X-ray |
| **2D graphics** | Hand-drawn SVG | The 2D house, also the fallback without 3D |
| **Authentication** | Google Sign-In (Google Identity Services) + `google-auth-library` | ID token verified on the server, HMAC-signed httpOnly session cookie, visits private per person |
| **Database / storage** | No database: one JSON file per visit + Google Cloud Storage | Files in `runs/` locally, mirrored to a private Cloud Storage bucket in production |
| **AI: vision and reasoning** | Google Gemini (`gemini-4-hydrogen`, `@google/genai` SDK) | Reads every photo, extracts answers with verbatim quotes (conversation, emails, live speech), cross-checks photo vs. homeowner |
| **AI: test data** | Gemini image model (`gemini-3.1-flash-image`) | Generated the fictional photos for our test visits |
| **Validation (no AI)** | Plain TypeScript | Quotes must exist, answers must be valid options, Reonic's show/hide conditions and required items, domain rules |
| **Speech-to-text** | Gradium | Voice notes, recordings, live check, voice interview answers |
| **Text-to-speech** | Gradium | The voice interview reads open questions aloud |
| **Web search** | Tavily | "Why this matters": the rule behind a critical finding, with sources |
| **Technical drawings** | F13 | Vector drawing of each photo, shown as a glass-style see-through view in a sliding *Technical drawing ↔ Real photo* comparison; drawn in the background after the photos are read |
| **Audio in the browser** | MediaRecorder + Web Audio API | Recording and conversion to 24 kHz mono WAV |
| **Email parsing** | Own parser (`server/email.ts`) | `.eml`/text: headers, quoted-printable, quoted replies and signatures |
| **Sending email** | The user's own email app (`mailto:`) | "Send email" opens it with everything filled in; no mail server needed |
| **File uploads** | `multer` | In memory, size and count limits |
| **Security** | `helmet` (CSP, headers), `express-rate-limit`, path and input validation | Scanned with **Aikido** (code, dependencies, secrets) |
| **Configuration** | `dotenv` locally, environment variables + **Google Secret Manager** in production | Keys never in git |
| **Hosting** | Google Cloud Run (Frankfurt) | One container: API + web app |
| **Container and build** | Docker, Google Cloud Build, Artifact Registry | Built from the committed code (`git archive`) |
| **CI** | GitHub Actions | Type check, dependency audit, production and container build on every push |
| **Testing** | Own evaluation (`npm run eval`, `server/eval.ts`) | Scores the pipeline against answers written before running |
| **Docs tooling** | Headless Chrome | README screenshots and the PDF pitch deck |

Details on each library and API: [Frameworks, libraries and services](#frameworks-libraries-and-services).

## Screenshots

| | |
|---|---|
| **Sign in** with Google: *technical drawing (F13) ↔ real photo* slides while a checklist fills itself ![Sign-in](docs/images/signin.png) | **Home:** what ClearRoof does and how to start in 3 steps ![Home](docs/images/home.png) |
| **All visits:** my visits and demo visits ![All visits](docs/images/start.png) | **Planner report:** styled, printable, Draft until approved ![Planner report](docs/images/report.png) |
| **New visit:** checklist, conversation, photos ![New visit](docs/images/new-visit.png) | **Filling the checklist:** 5 steps, photos land in their zone ![Progress](docs/images/progress.png) |
| **Review in 3D:** what is still open, real photos on each zone, *1 · Complete → 2 · Share* ![Review 3D](docs/images/review-3d.png) | **The same house in 2D**, for browsers without 3D ![Review 2D](docs/images/review-2d.png) |
| **Zone panel:** a conflict between photo and homeowner, in the meter cabinet ![Zone panel](docs/images/zone-panel.png) | **Fill the gaps:** photos to take, answers to confirm, the email to the homeowner ![Fill the gaps](docs/images/fill-the-gaps.png) |
| **Technical drawing (F13) ↔ Real photo:** the meter cabinet as a see-through drawing, sliding against the photo ![Technical drawing](docs/images/drawing.png) | |
| **Live check:** what was said, and the checklist answers heard, each with its exact words ![Live check](docs/images/live-check.png) | **Final review** in the planner report: consultant and planner approve ![Final review](docs/images/final-review.png) |

## Demo walkthrough

🎬 Watch the [2-minute demo video](https://www.youtube.com/watch?v=tmzml-p_Ggs) first.

The five-minute demo Reonic asked for, step by step:

1. **A visit happens.** Sign in, open **All visits** and start a demo visit (e.g. *Reonic visit 2 · oil heating & solar thermal*, or *Asbestos roof & old meter cabinet* with photos), or create a new visit with your own photos and conversation.
2. **The checklist fills itself.** A five-step tracker runs while the photos fly into the house. On the photo case this takes about 40 seconds; a full Reonic visit with a 30-minute conversation under a minute.
3. **Gaps and conflicts.** ClearRoof flags:
   - the **asbestos roof**: corrugated fibre cement from 1978, with the TRGS 519 rule behind it
   - the **old meter cabinet** the homeowner calls "fine": photo and quote side by side
   - the **hot water conflict**: the homeowner says "a small heater under the sink", the photo shows a tank
   - the **missing house connection box photo**, and a **blurry photo with a finger** in it

   Click a zone of the house to open its panel, click the right answer, and the checklist updates instantly. Use **🎙 Live check** and say *"they definitely want smart energy management"*: the answer appears with your exact words, and "Add to the visit" fills it. Paste the homeowner's reply with **✉ Add email**, or open **"Fill the gaps"** and press **🎙 Ask by voice**: ClearRoof asks each open question aloud. Sections switch to **"Ready for your signature"** once their required questions are answered. **📄 Planner report** gives the planner one printable document; in **Review & correct** the consultant and planner fix anything left and approve it as **Final**.
4. **How we know it works.** `npm run eval` scores Reonic's 3 real transcripts (48/48) and our own photo visits, including a control house where ClearRoof must not invent problems. See [Testing](#testing).

## How it works

A **pipeline of separate, inspectable steps**, not one big prompt. Each step has one job, and its output is stored and visible in the UI.

```mermaid
flowchart LR
    P[📷 Photos] --> T1
    C[💬 Transcript<br/>+ 🎙 voice + ✉ emails] --> T2
    V[🎙 Voice note · live check ·<br/>voice interview] -->|Gradium STT| C
    E[✉ Email reply] -->|parsed, quotes kept| C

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
- **Corrections are cheap.** A human correction only re-runs step 4 on the stored cross-check (about 0.1 s, no AI call). New photos or new conversation lines re-run the AI steps, and only new photos are analysed.
- **Any checklist.** [`server/checklist.ts`](server/checklist.ts) flattens any JSON built from Reonic's building blocks (`Title`, `Description`, `Radio`, `Checkbox`, `Freetext`, `Image`, `Signature`) into items, whatever the nesting. Nothing about the example checklist is hard-coded.

**Item statuses**

| Status | Meaning |
|---|---|
| 🟢 `filled` | Answer with verified evidence |
| 🟠 `conflict` | Photo and conversation disagree. Both sides are shown |
| 🟣 `needs_human` | Weak or unverifiable evidence, or low confidence |
| 🔴 `missing` | Nothing supports an answer, or no photo for a slot |
| ⚪ `skipped` | Signatures, which a person signs |

## Technical depth

**Why a pipeline and not one prompt.** Each problem that a single "fill this checklist" prompt has is handled by a specific design decision:

| What goes wrong with one big prompt | What ClearRoof does instead | Where |
|---|---|---|
| The model mixes up what it *saw* and what it *heard*, so contradictions disappear | Photos and conversation are read by **separate steps that never see each other's input**; a third step compares their structured results | `triage.ts`, `extract.ts`, `fuse.ts` |
| Invented quotes or photos as "evidence" | Every quote is checked against the transcript (whole words, ±2 lines), every photo against the visit; unverifiable answers become "to check" | `validate.ts`, `transcript.ts` |
| Fuzzy answers ("unknown" read as "No") | Answers must match an option **exactly**, otherwise a human decides | `validate.ts` |
| A guess overrides a measurement | Extraction prefers measured values, nameplates and invoices over estimates, and keeps the guess as a weaker claim | `extract.ts` |
| Critical risks get lost in a long answer | Domain rules in plain code guarantee the asbestos, meter cabinet and hot-water-tank findings | `validate.ts` |
| Checklist logic is ignored | Reonic's `conditionalAction` (show/hide) and `required` are evaluated on validated answers, in checklist order | `checklist.ts`, `validate.ts` |
| Every correction re-asks the model and can change other answers | The cross-check result is stored; a correction only re-validates (**~0.1 s**, no AI call) | `run.ts` |
| One slow or failed call breaks everything | One run per visit at a time (queued), retries and timeouts, photos analysed in parallel and cached, failed photos retried | `run.ts`, `gemini.ts`, `triage.ts` |

**Measured, not assumed.** The pipeline is scored by `npm run eval` against answers written before the run (see [Testing](#testing)). A code review and an Aikido scan found real issues (fuzzy option matching, a negation filter hiding a warning, overlapping runs, an authentication bypass); all are fixed and documented.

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
| Reonic transcript 3 (oil heating, terraced house) | Pitch "forty, I think", then 35° from the roofer's invoice; guessed 6 m, measured 3.60 m; EEBUS, module 1, no second meter | **13–14 / 14** |
| [`case-01-asbestos-old-meter`](data/cases/case-01-asbestos-old-meter) | Asbestos roof; old meter cabinet the homeowner calls "fine"; hot water conflict; missing house connection box photo; blurry photo with a finger | 19–21 / 21 |
| [`case-02-clean-modern-house`](data/cases/case-02-clean-modern-house) | **Control case:** modern house, sources agree. ClearRoof must **not** invent problems | 15–19 / 19 |
| [`case-03-combi-boiler-bad-photos`](data/cases/case-03-combi-boiler-bad-photos) | Homeowner claims "a big tank", photo shows a combi boiler; meter cabinet photo too dark; heating photo ruined by a reflection; neighbour wall 3 m away | **14 / 14** |

Model: `gemini-4-hydrogen`, about 55 s per Reonic visit. Reonic's transcripts score 47–48 of 48 across runs (the one borderline item is a correct "Not sure" that is sometimes left as "to check"). On the generated photo visits, results vary by a few checks between runs: the model sometimes marks a correct answer as "conflict" because the generated photos of one "house" are not fully consistent with each other.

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
| **Gradium** | 🎙 Voice in both directions. **Speech-to-text** (`POST /api/speech/asr`): voice notes and recordings are converted in the browser to 24 kHz mono WAV, transcribed and added to the conversation. **Live check:** while the consultant talks, 5-second recordings are transcribed and checked against the checklist, showing answers with their exact words as they are said. **Text-to-speech** (`POST /api/speech/tts`): in the **voice interview**, ClearRoof reads each open question aloud; the spoken answer is transcribed and added as *"Homeowner (voice answer)"*, and the checklist updates. | [`server/voice.ts`](server/voice.ts), [`server/briefing.ts`](server/briefing.ts), [`web/src/VoiceNote.tsx`](web/src/VoiceNote.tsx), [`web/src/VoiceInterview.tsx`](web/src/VoiceInterview.tsx) |
| **Tavily** | 🔎 **Why this matters.** Looks up the regulation or guidance behind critical flags (e.g. TRGS 519 for asbestos, VDE-AR-N 4100 for meter cabinets, noise rules for heat pumps) and shows a short answer with sources. | [`server/pipeline/research.ts`](server/pipeline/research.ts) |
| **F13** | ✏️ **Technical drawings.** F13's model turns a site photo into a clean vector drawing, with labels and risky parts named, so a planner sees the meter cabinet or heating room as a sketch. Walls and roof are styled as clear glass; a self-sliding *Technical drawing (F13) ↔ Real photo* comparison is in the photo viewer and on the sign-in page. Drawings are made in the background as soon as the photos are read (~15–20 s each at F13), so they are usually ready when opened. | [`server/f13.ts`](server/f13.ts), [`web/src/Drawing.tsx`](web/src/Drawing.tsx) |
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
| Photo triage (step 1) | `gemini-4-hydrogen` (set in `.env.example` and in deployment) | Multimodal, about **4 s per photo**. In our timing on the same photo, `gemini-4-carbon` took about 11 s and `gemini-4-neon` about 13 s, with comparable descriptions. Speed matters because a visit has many photos. |
| Conversation extraction (step 2) | `gemini-4-hydrogen` | Text-only structured extraction with verbatim quotes. |
| Cross-check (step 3) | `gemini-4-hydrogen` | Reasons over compact structured facts, not raw images, so the call stays small and traceable. |
| Test photo generation | `gemini-3.1-flash-image` | Fictional site-visit photos for our test cases (`scripts/gen-images.ts`). |

- **Switching models:** set `GEMINI_MODEL` in `.env`. Every step uses it, and `npm run eval` scores the change.
- **Listing the models your key can use:** `npx tsx scripts/models.ts`.

## Frameworks, libraries and services

| Layer | Technology |
|---|---|
| Language | TypeScript (strict), Node.js 22 (20+ works) |
| Frontend | React 19, Vite, plain CSS with design tokens, Three.js (3D house), hand-drawn SVG (2D house), MediaRecorder + Web Audio (recording, WAV conversion) |
| Backend | Express 5, multer (uploads), helmet (security headers), express-rate-limit |
| Storage | One JSON file per visit in `runs/`, mirrored to Cloud Storage in production (no database needed) |
| Tooling | `tsx` (runs TypeScript directly), `concurrently`, GitHub Actions CI, Docker, headless Chrome for screenshots and the PDF pitch |

**Libraries** (from [`package.json`](package.json))

| Package | Version | Used for |
|---|---|---|
| `@google/genai` | 3.6 | Gemini SDK: all AI calls ([`server/gemini.ts`](server/gemini.ts)) |
| `express` | 5.3 | HTTP API and serving the built UI |
| `multer` | 2.5 | Photo and file uploads (in memory, size limits) |
| `helmet` | 8.3 | Content-Security-Policy and security headers |
| `express-rate-limit` | 8.7 | Rate limits, tighter on paid AI calls |
| `google-auth-library` | 11.3 | Verifies "Sign in with Google" ID tokens server-side |
| `@google-cloud/storage` | 9.0 | Cloud Storage mirror of visits and photos |
| `dotenv` | 18.0 | Loads `.env` |
| `react`, `react-dom` | 19.3 | UI |
| `three` | 0.170 | 3D house model |
| `tsx` | 4.23 | Runs the TypeScript server (also in production) |
| `vite`, `@vitejs/plugin-react` | 8.4, 6.3 | Dev server and production build |
| `typescript` | 7.0 | Type checking (`npm run typecheck`) |
| `concurrently` | 10.0 | Runs API and UI together in development |

**External APIs**

| Service | Endpoint | Used for | Without its key |
|---|---|---|---|
| Google Gemini | `@google/genai` SDK, model `gemini-4-hydrogen` | Photo triage, conversation extraction, cross-check; test photo generation | Required |
| Gradium speech-to-text | `POST https://api.gradium.ai/api/speech/asr` (WAV body, NDJSON response) | Voice notes, recordings, live check, voice interview answers | Voice requests return "Voice is not configured" |
| Gradium text-to-speech | `POST https://api.gradium.ai/api/speech/tts` (`voice_id`, `output_format: wav`) | Voice interview: reads the open questions aloud | Same |
| Tavily | `POST https://api.tavily.com/search` | "Why this matters": rules and sources for critical findings | Step 5 skipped |
| F13 | OpenAI-compatible endpoint (`F13_BASE_URL`) | Vector drawings of photos | No drawings |
| Google Identity Services | "Sign in with Google" button + ID token | Sign-in | Login off (local development) |
| Google Cloud | Cloud Run, Cloud Build, Cloud Storage, Secret Manager, Artifact Registry | Hosting, see [Deployment](#deployment) | Runs locally |

## Setup

**Prerequisites:** Node.js 20 or newer (22 recommended), npm, and a [Gemini API key](https://aistudio.google.com/apikey). Everything else is optional: each feature switches off without its key. `GET /api/features` shows which ones are active.

```bash
git clone https://github.com/sevtechcodes/Clearroof.git
cd Clearroof
npm install
cp .env.example .env       # then add your keys
npm run dev                # API on :8787, UI on http://localhost:5173
```

Open http://localhost:5173 and start one of the demo visits. With `GOOGLE_CLIENT_ID` empty, login is off, which is meant for local development only.

**Optional keys**
- **Tavily:** [app.tavily.com](https://app.tavily.com)
- **Gradium:** [gradium.ai](https://gradium.ai)
- **Google sign-in:** create an OAuth client of type "Web application" in the Google Cloud console and add `http://localhost:5173` as an authorised JavaScript origin

**Run the production container locally**

```bash
docker build -t clearroof .
docker run --env-file .env -p 8080:8080 clearroof   # http://localhost:8080
```

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Gemini API key |
| `GEMINI_MODEL` | | Model for all pipeline steps. `.env.example` sets `gemini-4-hydrogen`, the model we tested; the code falls back to `gemini-4-neon` |
| `GEMINI_TIMEOUT_MS` | | Per-call timeout (default `90000`) |
| `TAVILY_API_KEY` | | Enables "Why this matters" |
| `GRADIUM_API_KEY` | | Enables 🎙 voice notes, the live check and the voice interview |
| `GRADIUM_VOICE_ID` | | Voice for text-to-speech (default: a Gradium English voice) |
| `F13_API_KEY`, `F13_BASE_URL`, `F13_LANGUAGE` | | Enables F13 vector drawings of photos |
| `GOOGLE_CLIENT_ID` | for deployment | "Sign in with Google" OAuth client id (public). **Login is on when set**; empty = open dev server |
| `SESSION_SECRET` | for deployment | Signs the session cookie. Without it a random one is used and sessions end on restart |
| `ALLOWED_EMAILS` | | Allowlist: emails and/or `@domains`, comma separated. Empty = any verified Google account |
| `STORAGE_BUCKET` | | Cloud Storage bucket for visits and photos. Empty = local `runs/` folder only |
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
| `npx tsx scripts/gradium-tts-test.ts out.wav` | Test Gradium text-to-speech |
| `npx tsx scripts/tavily-test.ts` | Test the Tavily key |
| `npx tsx scripts/ping.ts` | Test the Gemini key and model |
| `npx tsx scripts/models.ts` | List the Gemini models your key can use |
| `npx tsx scripts/one-photo.ts <photo>` | Time one Gemini vision call |

**Using Reonic's example data:** put it in `data/reonic/` (git-ignored). Checklists, transcripts and photos found under `data/` appear automatically in the start screen.

## API reference

All endpoints are JSON unless noted. When sign-in is on, every endpoint except `/api/auth/*` needs the session cookie (otherwise `401`), and a visit is only visible to the person who created it (otherwise `404`). Endpoints that call paid APIs (Gemini, Gradium, Tavily) are limited to 20 requests per minute per IP, and all `/api` routes to 600 per minute.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/auth/me` | Sign-in state and the Google client id |
| `POST` | `/api/auth/google` | Google ID token → session cookie (`remember: true` = 30 days) |
| `POST` | `/api/auth/logout` | End the session |
| `GET` | `/api/samples` | Checklists, conversations, photos and demo visits the app offers |
| `GET` | `/api/data/*path` | A sample file listed by `/api/samples` (allowlisted, no other files) |
| `GET` | `/api/features` | Which optional features are enabled and the active model |
| `GET` | `/api/visits` | **My visits**: the signed-in person's visits, newest first, with progress summaries |
| `POST` | `/api/visits` | Create a visit and start the pipeline. `multipart/form-data`: `name`, `checklist` or `checklistFile`, `transcript` / `conversation` / `transcriptText` / `transcriptFile`, `photos[]` and/or `sampleImages`. Returns `{ id }` |
| `GET` | `/api/visits/:id` | Visit state: checklist, photos, transcript, triage, `result.items`, `result.flags`, `status`, `log` |
| `PATCH` | `/api/visits/:id` | Rename a visit (customer / address) |
| `GET` | `/api/visits/:id/photos/:file` | A photo of the visit |
| `POST` | `/api/visits/:id/photos` | Add photos; only new ones are analysed |
| `PATCH` | `/api/visits/:id/items/:itemId` | Correct an item: `{ value }`, or `{ clear: true }` to undo. Instant re-validation |
| `GET` | `/api/checklists` | Checklist library: the app's checklists (duplicates listed once) and your uploaded ones, with question, photo-slot and section counts |
| `GET` | `/api/checklists/preview?id=` | Sections and questions of one checklist (`sample:<path>` or `mine:<file>`) |
| `POST` | `/api/checklists` | Upload a checklist into your library: `{ name, text }` (the JSON file's text). Rejected when it has no questions |
| `DELETE` | `/api/checklists/:file` | Remove one of your uploaded checklists. A new visit uses one with `checklist=mine:<file>` |
| `POST` | `/api/visits/:id/approve` | Final review: `{ role: "consultant" \| "planner", name }` approves the report as it is now (stored with a fingerprint of the checklist) |
| `DELETE` | `/api/visits/:id/approve/:role` | Withdraw an approval. `GET /api/visits/:id` returns `approvals` with `valid: false` once the checklist changed |
| `POST` | `/api/visits/:id/email` | Email as a source: `{ text }` (pasted text or a raw `.eml`). Headers, quoted-printable/base64 parts, quoted replies and signatures are handled; the paragraphs join the conversation as "Email from …", then the pipeline re-runs |
| `POST` | `/api/visits/:id/live/:session/audio` | Live check: one short WAV recording → Gradium transcript → checked against the checklist in the background. Returns the session state |
| `GET` | `/api/visits/:id/live/:session` | Live check state: what was heard, and suggestions that passed the quote and option checks (`new` / `confirms` / `differs`) |
| `POST` | `/api/visits/:id/live/:session/commit` | Adds the live lines to the conversation and runs the full pipeline |
| `DELETE` | `/api/visits/:id/live/:session` | Discards a live check |
| `POST` | `/api/visits/:id/voice` | Voice note: WAV audio → Gradium transcript → added to the conversation → pipeline re-runs |
| `POST` | `/api/visits/:id/speak` | Gradium text-to-speech, returns `audio/wav`. `{ mode: "ask", itemIds: [id], n, total }` reads one open question ("Question 1 of 3. …"); without `mode`, a short spoken summary of what is still open. The server composes the text from the visit; the client cannot send its own. The text is also in the `X-Briefing-Text` header |
| `POST` | `/api/visits/:id/listen` | Voice interview: WAV answer → `{ text }`. Transcribes only, stores nothing, so the answer can be checked first |
| `POST` | `/api/visits/:id/interview` | Voice interview: `{ answers: [{ itemId, text }] }` (max 30). Each question and answer is added to the conversation, then the pipeline re-runs. `409` while an update is running |
| `GET` | `/api/visits/:id/drawings/:file` | F13 vector drawing of a photo (`?retry=1` to redraw, rate limited) |
| `POST` | `/api/visits/:id/rerun` | Start over: analyse all photos and the conversation again (corrections are kept) |
| `GET` / `POST` / `DELETE` | `/api/conversations` | Saved conversations (recordings, uploads, pasted text) of the signed-in person |
| `POST` | `/api/transcribe` | Transcribe a recording or audio file with Gradium |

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
  auth.ts               Sign in with Google, sessions, per-person visit ownership
  env.ts                .env loading; blank values count as unset
  checklist.ts          Reonic checklist format (exact) + generic loader, show/hide conditions
  transcript.ts         Transcript loader (JSON or text) + quote grounding
  conversations.ts      Saved conversations (recordings, uploads, pasted text)
  checklists.ts         Checklist library: uploaded checklists per person, previews
  gemini.ts             Gemini client: JSON calls, retries, timeout, concurrency pool
  voice.ts              Gradium speech-to-text and text-to-speech
  email.ts              Emails as a source: .eml/plain-text parsing, quoted replies and signatures removed
  live.ts               Live check: short recordings checked against the checklist, quotes verified
  briefing.ts           What ClearRoof says aloud: one open question, or a summary of what is open
  f13.ts                F13 vector drawings of photos (queue, cache, SVG sanitising)
  store.ts              Visits on disk + Cloud Storage mirror, summaries for "My visits"
  eval.ts               Scores the pipeline against expected answers
  pipeline/
    triage.ts           1 · photo analysis (vision)
    samehouse.ts        1b · do the outside photos show the same house? (vision, cached per photo set)
    extract.ts          2 · conversation extraction
    fuse.ts             3 · cross-check
    validate.ts         4 · deterministic validation, conditions, domain rules
    research.ts         5 · Tavily "why it matters"
    run.ts              orchestration: one run per visit, instant corrections
web/src/
  App.tsx, Login.tsx    Shell and Google sign-in page
  Setup.tsx             Start: my visits, demo visits, new visit (camera, recording, uploads)
  VisitView.tsx         Review: overview, checklist, findings, photos, conversation, export
  Report.tsx            Printable planner report (?visit=<id>&report=1)
  ZonePanel.tsx         Zone detail panel and "ready to sign" per section
  House3D.tsx           3D house (Three.js) with zones and installations
  HouseMap.tsx          The same house as a 2D front view; zone mapping
  houseFacts.ts         What both house views draw from (asbestos, old meter, tank, …)
  FollowUp.tsx          "Fill the gaps": what to ask, photograph or confirm, and the homeowner email
  MoreSources.tsx       "Add email" and "Live check" dialogs
  ChecklistLibrary.tsx  Checklist library: preview, pick, upload, delete
  PhotoLibrary.tsx      Ready-made photo library and the "Add photo" menu
  VoiceInterview.tsx    Voice interview: asks the open questions aloud, records and transcribes answers
  sectionNames.ts       Short section names; houseRoutes.ts, RouteLegend.tsx: install routes on the house
  Drawing.tsx           F13 drawing viewer (photo / compare / drawing), glass styling, auto-sliding comparison
web/public/demo/        Sign-in page example: a test-visit photo and its technical drawing
  VoiceNote.tsx, Camera.tsx   Recording and in-app camera
  SafeView.tsx, resize.ts     WebGL fallback, photo shrinking before upload
.github/workflows/      CI: type check, dependency audit, production and container build
data/cases/             Self-built test visits (photos, transcript, checklist, expected answers)
scripts/                GCP setup, deploy, image generation, batch triage, API tests
docs/                   Screenshots, security report, pitch deck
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

ClearRoof handles customer photos and conversations, so we scanned it with **Aikido** from the start and fixed every finding we could in code.

- Strict **Content-Security-Policy** and security headers (helmet). `x-powered-by` is disabled.
- **Rate limits**, tighter on endpoints that trigger paid AI calls.
- **Path traversal protection.** Visit IDs must match the generated format. Every file name and path segment is validated (no `..`, no slashes, safe characters only) before any file access, and files are served through `sendFile`'s `root` option with dotfiles denied.
- **Prototype pollution protection.** Corrections are only accepted for real checklist item IDs.
- **Sign-in and ownership.** Google ID tokens are verified server-side; the session is an HMAC-signed, httpOnly cookie. Each visit belongs to the person who created it, checked on every request.
- **Uploads:** JPEG, PNG and WebP only, 15 MB per file, 40 files, 30 MB per request; files are renamed on the server.
- **Paid voice API.** The text ClearRoof speaks is composed on the server from the visit, never sent by the browser, and capped in length.
- **Secrets** live only in `.env` (git-ignored). The full git history contains no keys.
- `npm audit`: **0 vulnerabilities**.
- **Final Aikido scan:** 1 open issue (Low: `raw-body` DoS, a transitive Express 5 dependency with no compatible fixed version yet, mitigated by body limits and rate limits), 6 issues solved. No critical, high or medium findings.

Full report, including each Aikido finding, the fix and how we verified it: **[docs/security/AIKIDO.md](docs/security/AIKIDO.md)**.

## Known limitations

- **Speed.** A full Reonic visit (78 items, a 30-minute conversation) takes about 55 seconds, because checklist sections are extracted and cross-checked in parallel (it was ~2½ minutes as one call). Corrections afterwards are instant, because they re-validate without calling the AI again.
- **LLM variance.** Borderline items can change between `conflict` and `to check` from run to run.
- **Live check** works in 5-second pieces (Gradium REST), so answers appear a few seconds after they are said; true streaming (Gradium's WebSocket API) is the next step.
- **Emails** are read as text: attachments (e.g. photos in a reply) are not imported yet; add those photos with "Add photo".
- **F13 drawings** take about 15–20 seconds each (F13 generates the vector drawing); they are made in the background, but a photo opened right after upload may still show "drawing…".
- **Rate limits are per IP address**, not per person. Everyone on a shared Wi-Fi shares one limit.
- **Synthetic test photos.** Our test photos are AI-generated, so photos within one case are not always fully consistent. Reonic's example photos and transcripts are not from the same houses, so combining them produces conflicts that would not occur on a real visit.
- **Sign-in** is "Sign in with Google" with per-person visits. Any Google account can sign in unless `ALLOWED_EMAILS` is set; a production version would add installer organisations and roles.

## Data and licensing

- [`data/conversations/`](data/conversations/) has four more **fictional example conversations** for the Conversation dropdown (wallbox and battery in a new build, a listed half-timbered house, a flat-roof bungalow that needs a heat pump first, and an unsure homeowner whose guesses are corrected by an invoice and measurements). They are written for Reonic's checklist; in our run of the last one, the invoice's 38° beat the guessed 30°, the forgotten balcony kit and both spelled-out meter numbers were found, and "not sure" stayed unanswered.
- All data is **fictional**. Our test photos are AI-generated (see `photos.prompts.json` in each case), and transcripts and checklists are written by us.
- Reonic's example data was used **only for this hackathon** and is **not** part of this repository (`data/reonic/` is git-ignored).
- No real personal data is processed or stored.

---

**ClearRoof: one visit is enough.** Built at Big Berlin Hack 2026 for the Reonic track.
