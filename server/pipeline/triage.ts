import { generateJson, imagePart, pool } from "../gemini.js";
import { answerable, imageSlots, itemCatalog } from "../checklist.js";
import { Checklist, Photo, PhotoTriage } from "../types.js";

/**
 * Step 1 — photo triage. One Gemini vision call per photo:
 * what is it, which image slots does it belong in, is it usable, what facts and risks does it show.
 * Results are cached per file, so adding a photo later only triages that photo.
 */
const SYSTEM = `You are an experienced German solar / heat pump site-visit consultant reviewing ONE photo from a home visit.
Be factual. Only state what is visible. If something is unclear, say so and lower the confidence.

Domain knowledge to apply:
- Meter cabinet: wooden board, ceramic screw-in fuses (Schmelzsicherungen), no free meter space, old rotary (Ferraris) meter => replacement likely needed before PV / heat pump.
- Roof: identify tile type (beaver tail, flat tile, hollow pan, Frankfurt pan, slate, corrugated fibre cement, metal). Corrugated fibre cement on older houses (pre-1993) may contain asbestos => always a risk.
- Roof obstacles: chimneys, skylights, dormers, satellite dishes, vents (shading, less area).
- Existing systems: PV, solar thermal, wallbox.
- Heating: gas/oil boiler, combi boiler (no tank) vs boiler with hot water tank, age if readable from a type plate.
- Heat pump location: free space, distance to neighbours, ground, wall openings.
- Photo quality: blur, too dark, reflections, finger in frame, subject cut off.

Return JSON:
{
  "category": "short category, e.g. roof_overview | roof_tiles | meter_cabinet | meter | house_connection_box | heating | hot_water | heat_pump_location | wall_opening | building_exterior | other",
  "description": "one or two sentences",
  "slots": ["ids of the Image slots this photo belongs in, from the list given; empty if none fits"],
  "quality": { "usable": true, "issues": ["blur" | "dark" | "reflection" | "finger" | "cut_off" | "wrong_subject"] },
  "observations": [ { "fact": "concrete fact relevant to the checklist, e.g. 'Roof tiles are Frankfurt pan tiles'", "confidence": 0.0-1.0 } ],
  "risks": ["things a planner must know, e.g. 'Screw-in fuses on wooden board: meter cabinet replacement likely'"]
}`;

export async function triagePhotos(
  checklist: Checklist,
  photos: Photo[],
  cache: Record<string, PhotoTriage>,
  onProgress: (msg: string) => void,
): Promise<Record<string, PhotoTriage>> {
  const slots = itemCatalog(imageSlots(checklist));
  const questions = itemCatalog(answerable(checklist));
  // New photos, plus photos whose analysis failed last time (a temporary AI error is not a bad photo).
  const todo = photos.filter((p) => !cache[p.file] || cache[p.file].category === "error");
  let done = 0;

  await pool(todo, 4, async (p) => {
    try {
      const r = await generateJson<Omit<PhotoTriage, "file">>(SYSTEM, [
        {
          text:
            `Photo file name: ${p.file} (the name may hint at content but trust the pixels).\n\n` +
            `Image slots in this checklist:\n${slots}\n\n` +
            `Checklist questions this photo might help answer:\n${questions}`,
        },
        await imagePart(p.path, p.mimeType),
      ]);
      cache[p.file] = {
        file: p.file,
        category: r.category ?? "other",
        description: r.description ?? "",
        // The model's JSON is untrusted: coerce every list so later steps never crash on odd output.
        slots: Array.isArray(r.slots) ? r.slots.map(String) : [],
        quality: {
          usable: r.quality?.usable !== false,
          issues: Array.isArray(r.quality?.issues) ? r.quality.issues.map(String) : typeof r.quality?.issues === "string" ? [r.quality.issues] : [],
        },
        observations: Array.isArray(r.observations)
          ? r.observations.filter((o) => o && typeof o.fact === "string").map((o) => ({ fact: o.fact, confidence: Number(o.confidence) || 0.5 }))
          : [],
        risks: Array.isArray(r.risks) ? r.risks.map(String) : [],
      };
    } catch (err) {
      cache[p.file] = {
        file: p.file,
        category: "error",
        description: `Could not be analysed this time (${(err as Error).message}). It is retried on the next run.`,
        slots: [],
        quality: { usable: true, issues: [] },
        observations: [],
        risks: [],
      };
    }
    onProgress(`Photo ${++done}/${todo.length}: ${p.file} → ${cache[p.file].category}`);
  });

  return cache;
}
