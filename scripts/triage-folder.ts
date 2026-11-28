/** Triage every photo in a folder and print a summary. Usage: npx tsx scripts/triage-folder.ts <dir> [checklist.json] */
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeChecklist } from "../server/checklist.js";
import { triagePhotos } from "../server/pipeline/triage.js";

const dir = process.argv[2];
const cl = normalizeChecklist(JSON.parse(await fs.readFile(process.argv[3] ?? "data/cases/case-01-asbestos-old-meter/checklist.json", "utf8")));
const files = (await fs.readdir(dir)).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
const t0 = Date.now();
const out = await triagePhotos(cl, files.map((f) => ({ file: f, path: path.join(dir, f), mimeType: "image/jpeg" })), {}, () => {});
await fs.writeFile(path.join(dir, "..", "triage.json"), JSON.stringify(out, null, 2));
for (const f of files) {
  const t = out[f];
  console.log(`${f.replace("Gemini_Generated_Image_", "").slice(0, 14).padEnd(14)} ${t.category.padEnd(20)} ${t.quality.usable ? "ok " : "BAD"} ${t.quality.issues.join(",").padEnd(18)} ${t.risks[0]?.slice(0, 70) ?? ""}`);
}
console.log(`\n${files.length} photos in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
