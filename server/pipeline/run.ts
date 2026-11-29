import crypto from "node:crypto";
import { triagePhotos } from "./triage.js";
import { extractClaims } from "./extract.js";
import { fuse } from "./fuse.js";
import { validate } from "./validate.js";
import { research } from "./research.js";
import { Visit } from "../types.js";
import { saveVisit } from "../store.js";
import { queueAllDrawings, refreshRisky } from "../f13.js";
import { checkSameHouse, sameHouseFlags } from "./samehouse.js";

const log = (v: Visit, step: string, msg: string) => {
  v.log.push({ at: new Date().toISOString(), step, msg });
  console.log(`[${v.id}] ${step}: ${msg}`);
};

/** What the cross-check (step 3) depends on, apart from human corrections. */
const inputsOf = (v: Visit) =>
  crypto
    .createHash("sha1")
    .update(JSON.stringify([v.photos.map((p) => p.file), v.transcript.length, v.claims, Object.keys(v.triage).sort()]))
    .digest("hex");

/* One run at a time per visit. Requests that arrive during a run are merged and run right after it. */
const inFlight = new Map<string, Promise<void>>();
const queued = new Map<string, { reextract: boolean }>();

/**
 * Full pipeline. Steps 1 and 2 run in parallel (photos vs. conversation are independent),
 * step 3 cross-checks them, step 4 validates deterministically, step 5 explains critical flags.
 *
 *  - `reextract` = false skips step 2 when only photos or corrections changed.
 *  - When only human corrections changed, step 3 is not asked again: the stored cross-check is
 *    re-validated with the corrections, so a correction is instant and never changes other answers.
 *  - Never throws (it runs detached from the HTTP request).
 */
export function runPipeline(v: Visit, opts: { reextract?: boolean } = {}): Promise<void> {
  const reextract = opts.reextract ?? true;
  if (inFlight.has(v.id)) {
    const q = queued.get(v.id);
    queued.set(v.id, { reextract: reextract || !!q?.reextract });
    log(v, "queued", "Another update is running; this one follows right after.");
    return inFlight.get(v.id)!;
  }
  v.status = "running"; // set synchronously, before any await
  v.error = undefined;
  const p = runOnce(v, reextract)
    .catch((err) => console.error(`[${v.id}] pipeline crashed:`, err))
    .finally(() => {
      inFlight.delete(v.id);
      const next = queued.get(v.id);
      if (next) {
        queued.delete(v.id);
        void runPipeline(v, next);
      }
    });
  inFlight.set(v.id, p);
  return p;
}

async function runOnce(v: Visit, reextract: boolean) {
  // Persist the request first (e.g. a correction or a voice note), so a restart mid-run loses nothing.
  await saveVisit(v).catch(() => undefined);
  try {
    const t0 = Date.now();
    const onlyCorrections = !reextract && !!v.fused && !!v.result && v.fusedFrom === inputsOf(v) && v.photos.every((p) => v.triage[p.file]);

    if (onlyCorrections) {
      log(v, "4 · validate", "Applying your correction…");
    } else {
      log(v, "start", `${v.photos.length} photos, ${v.transcript.length} transcript segments, ${v.checklist.items.length} checklist items`);
      const [, claims] = await Promise.all([
        // As soon as the photos are read, F13 starts drawing them in the background (does not block the checklist).
        triagePhotos(v.checklist, v.photos, v.triage, (m) => log(v, "1 · photos", m)).then(async () => {
          refreshRisky(v);
          queueAllDrawings(v);
          // Do the outside photos show the same house? (one call per new photo set; never blocks the checklist on failure)
          try {
            v.sameHouse = await checkSameHouse(v);
            if (v.sameHouse?.mismatches.length) log(v, "1 · photos", `${v.sameHouse.mismatches.length} photo(s) may show a different house`);
          } catch (err) {
            log(v, "1 · photos", `Same-house check skipped: ${(err as Error).message}`);
          }
        }),
        reextract || !v.claims.length
          ? extractClaims(v.checklist, v.transcript).then((c) => {
              log(v, "2 · conversation", `${c.length} claims extracted`);
              return c;
            })
          : Promise.resolve(v.claims),
      ]);
      v.claims = claims;

      log(v, "3 · cross-check", "Combining photo observations and conversation claims…");
      v.fused = await fuse(v.checklist, v.triage, v.claims, v.overrides);
      v.fusedFrom = inputsOf(v);
    }

    v.result = validate(v.checklist, v.photos, v.transcript, v.triage, v.fused!, v.overrides);
    v.result.flags.push(...sameHouseFlags(v.sameHouse));
    const counts = Object.values(v.result.items).reduce<Record<string, number>>((a, r) => ((a[r.status] = (a[r.status] ?? 0) + 1), a), {});
    log(v, "4 · validate", `${JSON.stringify(counts)}, ${v.result.flags.length} flags`);
    await research(v, v.result.flags, (m) => log(v, "5 · why it matters", m));
    log(v, "done", `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    v.status = "done";
  } catch (err) {
    v.status = "error";
    v.error = (err as Error).message;
    log(v, "error", v.error);
  }
  v.runs = (v.runs ?? 0) + 1;
  await saveVisit(v).catch((err) => console.error(`[${v.id}] could not save visit:`, (err as Error).message));
}

/** Corrections only: re-validate around them (no AI call when nothing else changed). */
export async function applyOverrides(v: Visit) {
  return runPipeline(v, { reextract: false });
}
