import "dotenv/config";
import fs from "node:fs/promises";
import { transcribe } from "../server/voice.js";

const t0 = Date.now();
const text = await transcribe(await fs.readFile(process.argv[2]), "audio/wav", "en");
console.log(`${Date.now() - t0}ms:`, text);
