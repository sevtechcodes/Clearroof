# ClearRoof: 5-minute pitch script

Open [`index.html`](index.html) in a browser. Use ← → or click to move between slides, **N** to show speaker notes and **F** for fullscreen. [`ClearRoof-pitch.pdf`](ClearRoof-pitch.pdf) is the same deck for the submission.

The structure follows Reonic's brief: the demo shows (1) a visit happens, (2) the checklist fills itself, (3) gaps and conflicts get fixed, and (4) how we know it works. The judging criteria are technical depth, user fit, business impact, and execution and demo.

| Time | Slide | Say |
|---|---|---|
| 0:00 | 1 · Title | "Hi, I'm Sevim. This is ClearRoof, a site-visit copilot for Reonic. One visit is enough." |
| 0:15 | 2 · Problem | After a home visit, someone fills out the installer checklist by hand. It's slow, and the expensive things slip through: an old meter cabinet, an asbestos roof, a photo nobody took, a homeowner who remembers their heating wrong. They come back as a second visit or a surprise on installation day. |
| 0:45 | 3 · Solution | Photos, transcript and voice notes go in. ClearRoof sees, listens, cross-checks and validates. What comes out is a checklist where every answer has evidence, and flags for what's missing, conflicting or risky. |
| 1:05 | 6 · **Live demo** (switch to the app) | Pick *"Asbestos old meter"* and start it. **While it runs (~40 s):** go back to slide 5 and explain the pipeline. |
| 1:10 | 5 · Pipeline | Five steps, not one giant prompt. Photos and conversation are read in parallel and never see each other, so a contradiction is detected, not blended away. Step 4 is plain code: quotes must exist, options must be valid, weak evidence goes to a human. Gaps are flagged, never invented. |
| 1:45 | App: review screen | The house X-ray shows the critical findings. **Asbestos roof**, with the TRGS 519 source. **Meter cabinet** the homeowner calls fine: photo and quote side by side. |
| 2:30 | App: fix a conflict | Click **"Hot water tank"**: the conflict resolves, the flag disappears and the summary updates. |
| 2:50 | App: voice note | Record *"The house connection box is behind a locked door."* Gradium transcribes it and the checklist updates again. |
| 3:20 | 7 · Testing | Reonic's data has no ground truth, so we built three visits with expected answers written first, including a control house where nothing may be invented. **54/54.** Testing caught a real false alarm, which we fixed, and twice our own ground truth was wrong while ClearRoof was right. |
| 4:00 | 8 · Value | The consultant talks instead of typing, the planner can trace every answer, and the surprises are found during the visit. It works with any checklist built from Reonic's building blocks. |
| 4:30 | 9 · Partners | Gemini runs the core pipeline, Gradium the voice notes, Tavily the "why it matters" lookups, and Aikido scans the repository. (Skip slide 10 if time is short.) |
| 4:45 | 11 · Close | "Every answer with evidence. Every gap flagged, never invented. One visit is enough. Thank you." |

**Backup:** if the live run is slow or the network fails, open a visit that already ran from the start screen, or show slide 4 (screenshot) and slide 6 (findings).

**Likely questions**

- *How do you avoid hallucinations?* Step 4 is deterministic: every quote is matched against the transcript and every photo must exist. Anything unverifiable becomes `needs_human`.
- *Does it only work for your checklist?* The loader reads any nesting of Reonic's building blocks. The full Reonic `schema.json` is the next test.
- *Cost and speed?* About 4 s per photo with `gemini-4-hydrogen`, about 40 s for a visit. A correction only re-runs steps 3 to 5.
- *What about real photos?* We triaged all 48 Reonic example photos in 88 s, and every photo got a sensible category.
