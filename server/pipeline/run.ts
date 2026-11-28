import { triagePhotos } from "./triage.js";
import { extractClaims } from "./extract.js";
import { fuse } from "./fuse.js";
import { validate } from "./validate.js";
import { research } from "./research.js";
import { Visit } from "../types.js";
import { saveVisit } from "../store.js";
import { queueAllDrawings, refreshRisky } from "../f13.js";

const log = (v: Visit, step: string, msg: string) => {
  v.log.push({ at: new Date().toISOString(), step, msg });
  console.log(`[${v.id}] ${step}: ${msg}`);
};

/**
 * Full pipeline. Steps 1 and 2 run in parallel (photos vs. conversation are independent),
 * step 3 cross-checks them, step 4 validates deterministically.
 * `reextract` = false skips step 2 when only photos or overrides changed.
 */
export async function runPipeline(v: Visit, opts: { reextract?: boolean } = {}) {
  const { reextract = true } = opts;
  v.status = "running";
  v.error = undefined;
  try {
    const t0 = Date.now();
    log(v, "start", `${v.photos.length} photos, ${v.transcript.length} transcript segments, ${v.checklist.items.length} checklist items`);

    const [, claims] = await Promise.all([
      // As soon as the photos are read, F13 starts drawing them in the background (does not block the checklist).
      triagePhotos(v.checklist, v.photos, v.triage, (m) => log(v, "1 · photos", m)).then(() => {
        refreshRisky(v);
        queueAllDrawings(v);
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
    const fused = await fuse(v.checklist, v.triage, v.claims, v.overrides);

    v.result = validate(v.checklist, v.photos, v.transcript, v.triage, fused, v.overrides);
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
  await saveVisit(v);
}

/** Overrides only: re-run the deterministic step plus the cheap text-only cross-check. */
export async function applyOverrides(v: Visit) {
  return runPipeline(v, { reextract: false });
}
