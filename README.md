# ClearRoof

**One visit is enough.**

ClearRoof is a site visit copilot built for the Reonic track at Big Berlin Hack 2026.

Photos and the conversation from a home visit go in. A filled installer checklist comes out, with the evidence for every answer and flags for what is missing, contradictory or easy to overlook: an asbestos roof, an outdated meter cabinet, a photo nobody took. It is ready before anyone needs a second visit.

## Quick start

```bash
npm install
cp .env.example .env      # add GEMINI_API_KEY
npm run dev               # API on :8787, UI on http://localhost:5173
npm run eval              # run the pipeline on the test cases in data/cases and score it
```

Requires Node 20+.

## How it works

The pipeline has four separate steps, not one big prompt. Every answer can be traced back to a photo or a transcript line.

| Step | File | Model | What it does |
|---|---|---|---|
| 1 · Photo triage | [server/pipeline/triage.ts](server/pipeline/triage.ts) | Gemini vision, one call per photo, in parallel | Category, which image slot the photo belongs in, quality check (blur, dark, finger, reflection), visible facts, risks |
| 2 · Conversation | [server/pipeline/extract.ts](server/pipeline/extract.ts) | Gemini, text only | Answers to checklist questions, each with a word-for-word quote and segment number |
| 3 · Cross-check | [server/pipeline/fuse.ts](server/pipeline/fuse.ts) | Gemini, structured inputs only | Combines photo facts with what was said. Marks each item `filled`, `conflict`, `missing` or `needs_human`, and adds planner flags |
| 4 · Validate | [server/pipeline/validate.ts](server/pipeline/validate.ts) | **No LLM** | Rejects quotes that are not in the transcript and photos that do not exist. Forces answers onto valid options. Turns low-confidence answers into `needs_human`. Sorts photos into slots. Domain rules make sure asbestos and old meter cabinet warnings are never dropped |

Steps 1 and 2 run in parallel.

**Corrections:** a human correction becomes ground truth. Only steps 3 and 4 run again, and only new photos are triaged again, so updates are fast.

**Any checklist:** [server/checklist.ts](server/checklist.ts) flattens any JSON built from Reonic's building blocks (`Radio`, `Checkbox`, `Freetext`, `Image`, `Signature`, …). Nothing about the example checklist is hard-coded.

## Testing

Each folder in `data/cases/<case>/` holds:
- `checklist.json`
- `transcript.json`
- `images/`, generated with a Gemini image model via [scripts/gen-images.ts](scripts/gen-images.ts) from `photos.prompts.json`
- `expected.json`, the answers decided in advance

`npm run eval` scores values, statuses, photo slots, the required flags and the photo-quality flags.

| Case | What it tests | Result |
|---|---|---|
| case-01-asbestos-old-meter | Asbestos roof, old meter cabinet the homeowner calls "fine", hot water conflict (photo shows a tank, homeowner says "small heater under the sink"), missing house connection box photo, blurry photo with a finger in it | 21/21 (gemini-4-hydrogen, ~40 s) |
| case-02-clean-modern-house | Control case: modern house where both sources agree. The copilot must not invent problems (no asbestos or meter cabinet alarm) | 19/19 |
| case-03-combi-boiler-bad-photos | Homeowner claims "a big tank" but the photo shows a combi boiler; meter cabinet photo too dark to use; heating photo ruined by a reflection; neighbour wall 3 m away | 14/14 |

**Total: 54/54 checks** with `gemini-4-hydrogen`.

**What the tests taught us:** the clean-house case caught a false alarm. A domain rule fired on "no replacement needed". The rules now only react to risks the model reports, and never to sentences that negate the problem. The tests also showed the copilot spotting details we hadn't planned, such as existing solar panels the image generator added to a roof.

## Partner technologies

| Partner | Used for |
|---|---|
| **Google DeepMind Gemini** | Core pipeline: photo triage (vision), transcript extraction and cross-checking. Default `gemini-4-hydrogen`, set with `GEMINI_MODEL`. A Gemini image model generated the test photos. |
| **Tavily** | "Why this matters": looks up the rules and guidance behind critical flags (e.g. asbestos, TRGS 519) and attaches sources. Needs `TAVILY_API_KEY`. |
| **Gradium** | On-site voice notes: recorded in the browser, transcribed with Gradium speech-to-text, added to the conversation, then the checklist updates. Needs `GRADIUM_API_KEY`. |
| **Aikido** | Security scanning of this repository. |

## The UI

- **House X-ray:** a cutaway drawing of the home with six zones: customer wishes, roof, building and access, meter cabinet, heating, heat pump spot. Each zone glows by status, and photos fly into their zone while Gemini reads them. Click a zone to filter the checklist to it.
- **One-click fixes:** answer options are clickable chips. Conflicts show "Photos show" next to "Homeowner said". Changed items flash, and a message summarises what changed.
- **Evidence everywhere:** a photo viewer shows what the AI saw. Clicking a quote highlights it in the transcript. "Export for planner" downloads the result as JSON.

## Known limitations

- Conditional checklist items (show item X only if Y) are parsed but not evaluated yet.
- Results vary slightly between runs (LLM). Borderline items can come out as `conflict` in one run and `needs_human` in another.
- All test photos are AI-generated, so photos within one case are not always consistent with each other.

## Data

All Reonic data and generated test data is fictional. Reonic's data is used only for this hackathon.
