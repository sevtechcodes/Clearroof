import "dotenv/config";
import { generateJson, imagePart, model } from "../server/gemini.js";

const file = process.argv[2];
const t0 = Date.now();
const r = await generateJson<unknown>("Describe the photo. Return JSON {\"category\": string, \"description\": string}.", [
  { text: "What is in this photo?" },
  await imagePart(file, "image/jpeg"),
], 0);
console.log(model(), ((Date.now() - t0) / 1000).toFixed(1) + "s", JSON.stringify(r));
