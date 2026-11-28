import "dotenv/config";
import { generateJson, model } from "../server/gemini.js";

const r = await generateJson<unknown>("Reply with JSON.", [{ text: 'Return {"ok": true}' }], 0);
console.log("model:", model(), "reply:", JSON.stringify(r));
