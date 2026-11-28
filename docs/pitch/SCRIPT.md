# ClearRoof: 5-minute pitch script

Open [`index.html`](index.html) in a browser. Use ← → or click to move between slides, **N** to show speaker notes and **F** for fullscreen. [`ClearRoof-pitch.pdf`](ClearRoof-pitch.pdf) is the same deck for the submission.

The structure follows Reonic's brief: the demo shows (1) a visit happens, (2) the checklist fills itself, (3) gaps and conflicts get fixed, and (4) how we know it works. The judging criteria are technical depth, user fit, business impact, and execution and demo.

| Time | Slide | Say |
|---|---|---|
| 0:00 | 1 · Title | "Hi, I'm Sevim. This is ClearRoof, a site-visit copilot for Reonic. One visit is enough." |
| 0:15 | 2 · Problem | After a home visit, someone fills out the installer checklist by hand. It's slow, and the expensive things slip through: an old meter cabinet, an asbestos roof, a photo nobody took, a homeowner who remembers their heating wrong. They come back as a second visit or a surprise on installation day. |
| 0:45 | 3 · Solution | Photos, transcript and voice notes go in. ClearRoof sees, listens, cross-checks and validates. What comes out is a checklist where every answer has evidence, and flags for what's missing, conflicting or risky. |
| 1:05 | 6 · **Live demo** (switch to the app) | Start the demo visit *"Asbestos roof & old meter cabinet"*. **While it runs (~40 s):** go back to slide 5 and explain the pipeline. Have a finished Reonic visit open in a second tab. |
| 1:10 | 5 · Pipeline | Five steps, not one giant prompt. Photos and conversation are read in parallel and never see each other, so a contradiction is detected, not blended away. Step 4 is plain code: quotes must exist, options must be valid, weak evidence goes to a human. Gaps are flagged, never invented. |
| 1:45 | App: review screen | The house X-ray shows the critical findings. **Asbestos roof**, with the TRGS 519 source. **Meter cabinet** the homeowner calls fine: photo and quote side by side. |
| 2:30 | App: fix a conflict | Click a zone of the house to open its panel, click the right answer: the conflict resolves **instantly**, the section turns "Ready for your signature". Show **"Ask the homeowner"** on a missing answer and the **📄 Planner report**. |
| 2:50 | App: voice | Open **"Complete the record"** and press **🎙 Ask by voice**: ClearRoof asks an open question aloud, answer it, save, and the checklist fills it with your words as evidence. (Alternative: record a voice note, *"The house connection box is behind a locked door."*) |
| 3:20 | 7 · Testing | We scored ClearRoof on **Reonic's own checklist and their 3 real transcripts**, answers written first: **47–48 of 48 checks**, strict scoring. A homeowner's guess loses to the consultant's measurement; the roofer's invoice beats an estimate. Our own photo visits include a control house where nothing may be invented. |
| 4:00 | 8 · Value | The consultant talks instead of typing, the planner can trace every answer, and the surprises are found during the visit. It works with any checklist built from Reonic's building blocks. |
| 4:30 | 9 · Partners | Gemini runs the core pipeline, Gradium the voice in both directions, Tavily the "why it matters" lookups, and Aikido scans the repository. (Skip slide 10 if time is short.) |
| 4:45 | 11 · Close | "Every answer with evidence. Every gap flagged, never invented. One visit is enough. Thank you." |

**Backup:** if the live run is slow or the network fails, open a visit that already ran from the start screen, or show slide 4 (screenshot) and slide 6 (findings).

**Likely questions**

- *How do you avoid hallucinations?* Step 4 is deterministic: every quote is matched against the transcript and every photo must exist. Anything unverifiable becomes `needs_human`.
- *Does it only work for your checklist?* It reads Reonic's checklist format exactly (78 items, image parts, `required`, show/hide conditions) and exports answers with Reonic's item and option ids.
- *Cost and speed?* About 4 s per photo with `gemini-4-hydrogen`; checklist sections run in parallel, so a full Reonic visit takes under a minute. A correction re-validates in ~0.1 s without an AI call.
- *What about real photos?* We triaged all 48 Reonic example photos in 88 s, and every photo got a sensible category.
