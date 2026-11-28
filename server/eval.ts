/**
 * Evaluate the pipeline against hand-written ground truth.
 * Usage: npm run eval                 (all cases in data/cases)
 *        npm run eval -- case-01      (cases whose folder name contains "case-01")
 * Each case folder: checklist.json, transcript.json|txt, images/, expected.json
 * Writes data/cases/<case>/last-result.json and prints a score table.
 */
import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeChecklist } from "./checklist.js";
import { normalizeTranscript } from "./transcript.js";
import { triagePhotos } from "./pipeline/triage.js";
import { extractClaims } from "./pipeline/extract.js";
import { fuse } from "./pipeline/fuse.js";
import { validate } from "./pipeline/validate.js";
import { model } from "./gemini.js";
import { Photo, VisitResult } from "./types.js";

// Public test cases + private ones built on Reonic's data (data/reonic is git-ignored).
const CASE_ROOTS = [path.resolve("data/cases"), path.resolve("data/reonic/cases")];
const filter = process.argv[2] ?? "";

const norm = (x: unknown) => JSON.stringify(Array.isArray(x) ? [...x].map(String).sort() : x).toLowerCase().replace(/[–—]/g, "-");
const squash = (x: unknown) => String(Array.isArray(x) ? x.join(" ") : x ?? "").toLowerCase().replace(/[\s.,]/g, "");

interface Check { name: string; pass: boolean; got: string; want: string }

function score(expected: any, r: VisitResult): Check[] {
  const checks: Check[] = [];
  for (const [id, exp] of Object.entries<any>(expected.items ?? {})) {
    const got = r.items[id];
    // An answer only counts when it is right AND the UI shows it as answered: a correct value that is
    // still marked "check" or "conflict" is not a finished answer (unless the case explicitly allows that status).
    const okStatuses: string[] = exp.status !== undefined ? (Array.isArray(exp.status) ? exp.status : [exp.status]) : ["filled"];
    const settled = !!got && okStatuses.includes(got.status);
    const shown = (x: unknown) => `${JSON.stringify(x)}${got && !settled ? ` [${got.status}]` : ""}`;
    if (exp.value !== undefined)
      checks.push({ name: `${exp._q ?? id} value`, pass: settled && norm(got.value) === norm(exp.value), got: shown(got?.value), want: JSON.stringify(exp.value) });
    if (exp.oneOf)
      checks.push({
        name: `${exp._q ?? id} value`,
        pass: settled && exp.oneOf.some((v: unknown) => norm(v) === norm(got.value)),
        got: shown(got?.value),
        want: `one of ${JSON.stringify(exp.oneOf)}`,
      });
    if (exp.includes)
      checks.push({
        name: `${exp._q ?? id} contains`,
        pass: settled && exp.includes.every((k: string) => squash(got.value).includes(squash(k))),
        got: shown(got?.value)?.slice(0, 90),
        want: JSON.stringify(exp.includes),
      });
    if (exp.status !== undefined) {
      const allowed = Array.isArray(exp.status) ? exp.status : [exp.status];
      checks.push({ name: `${id} status`, pass: allowed.includes(got?.status), got: String(got?.status), want: allowed.join("|") });
    }
    if (exp.contains)
      checks.push({
        name: `${id} photos`,
        pass: exp.contains.every((f: string) => (got?.value as string[] | undefined)?.includes(f)),
        got: JSON.stringify(got?.value),
        want: JSON.stringify(exp.contains),
      });
  }
  const flagText = r.flags.map((f) => f.text.toLowerCase()).join(" | ");
  for (const k of expected.flags_must_include ?? [])
    checks.push({ name: `flag: ${k}`, pass: flagText.includes(k.toLowerCase()), got: flagText.slice(0, 80), want: k });
  for (const k of expected.flags_must_not_include ?? [])
    checks.push({ name: `no flag: ${k}`, pass: !flagText.includes(k.toLowerCase()), got: flagText.slice(0, 80), want: `not "${k}"` });
  for (const f of expected.photo_quality_issue ?? [])
    checks.push({ name: `quality: ${f}`, pass: r.flags.some((x) => x.kind === "quality" && x.text.includes(f)), got: "", want: "quality flag" });
  return checks;
}

const dirs: string[] = [];
for (const root of CASE_ROOTS) {
  const names = await fs.readdir(root).catch(() => [] as string[]);
  for (const n of names) {
    if (!n.includes(filter)) continue;
    const stat = await fs.stat(path.join(root, n)).catch(() => null);
    if (stat?.isDirectory()) dirs.push(path.join(root, n));
  }
}
let total = 0, passed = 0;
console.log(`model: ${model()}\n`);

const rows: { name: string; ok: number; n: number; secs: string }[] = [];
for (const dir of dirs) {
  const d = path.basename(dir);
  const files = await fs.readdir(dir);
  const tFile = files.find((f) => /^transcript\./.test(f));
  const checklist = normalizeChecklist(JSON.parse(await fs.readFile(path.join(dir, "checklist.json"), "utf8")), d);
  const transcript = tFile ? normalizeTranscript(await fs.readFile(path.join(dir, tFile), "utf8")) : [];
  const imgs = (await fs.readdir(path.join(dir, "images")).catch(() => [])).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  const photos: Photo[] = imgs.map((f) => ({ file: f, path: path.join(dir, "images", f), mimeType: /\.png$/i.test(f) ? "image/png" : /\.webp$/i.test(f) ? "image/webp" : "image/jpeg" }));
  const expected = JSON.parse(await fs.readFile(path.join(dir, "expected.json"), "utf8"));

  const t0 = Date.now();
  const lap = (step: string) => console.log(`   … ${step} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  const [triage, claims] = await Promise.all([
    triagePhotos(checklist, photos, {}, (m) => console.log("   … " + m)),
    extractClaims(checklist, transcript).then((c) => (lap(`${c.length} transcript claims`), c)),
  ]);
  const fused = await fuse(checklist, triage, claims, {});
  lap("cross-check done");
  const result = validate(checklist, photos, transcript, triage, fused, {});
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  await fs.writeFile(path.join(dir, "last-result.json"), JSON.stringify({ model: model(), triage, claims, result }, null, 2));

  const checks = score(expected, result);
  const ok = checks.filter((c) => c.pass).length;
  rows.push({ name: d, ok, n: checks.length, secs });
  total += checks.length;
  passed += ok;
  console.log(`■ ${d}: ${ok}/${checks.length} checks passed (${secs}s)`);
  for (const c of checks) console.log(`   ${c.pass ? "✓" : "✗"} ${c.name}${c.pass ? "" : `  got ${c.got}  want ${c.want}`}`);
  console.log(`   flags:\n${result.flags.map((f) => `     [${f.level}/${f.kind}] ${f.text}`).join("\n")}\n`);
}
console.log(rows.map((r) => `${r.name.padEnd(36)} ${String(r.ok).padStart(3)}/${r.n}  ${r.secs}s`).join("\n"));
console.log(`TOTAL ${passed}/${total} (${total ? Math.round((100 * passed) / total) : 0}%)`);
