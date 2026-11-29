# ClearRoof: pitch and video scripts

Open [`index.html`](index.html) in a browser. Use ← → or click to move between slides, **N** to show speaker notes and **F** for fullscreen. [`ClearRoof-pitch.pdf`](ClearRoof-pitch.pdf) is the same deck for the submission.

Both scripts follow Reonic's brief: (1) a visit happens, (2) the checklist fills itself, (3) gaps and conflicts get fixed, and (4) how we know it works. The judging criteria are technical depth, user fit, business impact, and execution and demo.

**Slides:** 1 Title · 2 Problem · 3 Solution · 4 Product · 5 Pipeline · 6 Demo visit · 7 Testing · 8 Value · 9 Partners · 10 What's next · 11 Close

## 5-minute pitch (live)

| Time | Slide / screen | Say and do |
|---|---|---|
| 0:00 | 1 · Title | "Hi, I'm Sevim. This is ClearRoof, a site-visit copilot for Reonic. One visit is enough." |
| 0:15 | 2 · Problem | After a home visit, someone fills out the installer checklist by hand. It's slow, and the expensive things slip through: an old meter cabinet, an asbestos roof, a photo nobody took, a homeowner who remembers their heating wrong. They come back as a second visit or a surprise on installation day. |
| 0:45 | 3 · Solution | Photos, the conversation, live speech and even the homeowner's email go in. ClearRoof sees, listens, cross-checks and validates. Out comes a checklist where every answer has evidence, and flags for what's missing, conflicting or risky. |
| 1:05 | **App** | Start the demo visit *"Asbestos roof & old meter cabinet"* (All visits → Demo visits). **While it runs (~40 s):** switch back to slide 5. |
| 1:10 | 5 · Pipeline | Five steps, not one giant prompt. Photos and conversation are read in parallel and never see each other, so a contradiction is detected, not blended away. Step 4 is plain code: quotes must exist, options must be valid, weak evidence goes to a human. Gaps are flagged, never invented. |
| 1:45 | **App:** review screen | The house shows each zone with its real photos. "5 still open", and **⚠ critical findings**: the **asbestos roof** with the TRGS 519 source; the **meter cabinet** the homeowner calls fine, photo and quote side by side. |
| 2:20 | **App:** fix a conflict | Click the meter zone, click the right answer: the conflict resolves **instantly** (no AI call), the section shows its status. Click a meter photo: the **technical drawing (F13) ↔ real photo** slider shows the cabinet as a see-through drawing. |
| 2:40 | **App:** live check | **🎙 Live check** → Start → say *"They definitely want smart energy management, and the meter is in the basement next to the stairs."* The answers appear with your exact words. Pause → **Add to the visit**. |
| 3:10 | **App:** share | **📄 Planner report** → **Review & correct** → approve as consultant and planner → the badge turns **Final**. Mention: any later change cancels the approval. |
| 3:30 | 7 · Testing | We scored ClearRoof on **Reonic's own checklist and their 3 real transcripts**, answers written first: **47–48 of 48 checks**, strict scoring. A homeowner's guess loses to the consultant's measurement; the roofer's invoice beats an estimate. Our photo visits include a control house where nothing may be invented. |
| 4:05 | 8 · Value | The consultant talks instead of typing, the planner can trace every answer and approves the final report, and the surprises are found during the visit. It works with any checklist built from Reonic's building blocks. |
| 4:30 | 9 · Partners | Gemini runs the core pipeline, Gradium the voice in both directions (live check, voice interview), Tavily the "why it matters" lookups, F13 the technical drawings of every photo, and Aikido scans the repository. (Skip slide 10 if time is short.) |
| 4:45 | 11 · Close | "Every answer with evidence. Every gap flagged, never invented. One visit is enough. Thank you." |

**Backup:** if the live run is slow or the network fails, open a visit that already ran (All visits → My visits), or show slide 4 (the product) and slide 6 (the demo visit's findings).

## 2-minute video (Loom)

Before recording: sign in on the live site (the sign-in page itself is a good first shot: the drawing ↔ photo slider and the checklist filling itself), **run the asbestos demo visit once**, open its meter photo once so the F13 drawing is ready so its results are ready, open a finished Reonic visit in a second tab, try 🎙 Live check once, close other tabs and notifications.

| Time | Show | Say |
|---|---|---|
| 0:00 | Home | "Hi, I'm Sevim. This is ClearRoof, built for Reonic. After a home visit, solar installers fill out a long checklist by hand, and important things get missed. Then someone has to go back." |
| 0:15 | Start a demo visit; photos fly into the house | "You give ClearRoof the photos and the conversation from the visit. Gemini looks at every photo and reads the conversation." |
| 0:30 | The visit you ran before: review screen | "Under a minute later the checklist is filled. It found an asbestos roof, with the rule behind it, found by Tavily." |
| 0:45 | Meter zone: the conflict, then click the meter photo | "The homeowner said the meter cabinet is fine, but the photo shows an old one with screw-in fuses. Both sides are shown, and every answer shows where it came from. F13 even turns the photo into a technical drawing." |
| 1:00 | Click the right answer | "I pick the right answer, and the checklist updates instantly." |
| 1:10 | 🎙 Live check: speak, answers appear, Add to the visit | "On site I can just talk. ClearRoof listens with Gradium and shows which questions I answered, with my exact words. Nothing is invented." |
| 1:30 | 📄 Planner report → Review & correct → approve | "The planner gets one clear report, can correct anything right there, and approves it as final." |
| 1:45 | Slide 7 or the Reonic visit | "We tested it on Reonic's real checklist and three real conversations: 47 to 48 of 48 answers right, in under a minute." |
| 1:55 | Back to the house | "It's live on Google Cloud, scanned with Aikido, and works on a phone. ClearRoof: one visit is enough. Thank you." |

## Likely questions

- *How do you avoid hallucinations?* Step 4 is deterministic: every quote is matched against the transcript and every photo must exist. Anything unverifiable becomes `needs_human`. The live check and emails go through the same quote check.
- *Does it only work for your checklist?* It reads Reonic's checklist format exactly (78 items, image parts, `required`, show/hide conditions) and exports answers with Reonic's item and option ids ("Export for Reonic").
- *Cost and speed?* About 4 s per photo with `gemini-4-hydrogen`; checklist sections run in parallel, so a full Reonic visit takes under a minute. A correction re-validates in ~0.1 s without an AI call.
- *Is the live check real streaming?* It transcribes 5-second pieces with Gradium's REST API, so answers appear a few seconds after they are said. True streaming over Gradium's WebSocket API is the next step.
- *What about real photos?* We triaged all 48 Reonic example photos in 88 s, and every photo got a sensible category.
- *Who signs?* People. The AI never signs; consultant and planner approve the report, and any change afterwards cancels the approval.
