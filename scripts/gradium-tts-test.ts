/** Test Gradium text-to-speech: writes a WAV file. Usage: npx tsx scripts/gradium-tts-test.ts out.wav */
import "dotenv/config";
import fs from "node:fs/promises";

const t0 = Date.now();
const res = await fetch("https://api.gradium.ai/api/speech/tts", {
  method: "POST",
  headers: { "x-api-key": process.env.GRADIUM_API_KEY ?? "", "Content-Type": "application/json" },
  body: JSON.stringify({
    text: "Still missing: a photo of the house connection box. Please ask the homeowner whether they received a competing offer.",
    voice_id: process.env.GRADIUM_VOICE_ID || "Bla6SbVMczYnOhfK",
    output_format: "wav",
    only_audio: true,
  }),
});
const buf = Buffer.from(await res.arrayBuffer());
console.log(res.status, res.headers.get("content-type"), buf.length, "bytes", `${Date.now() - t0} ms`);
if (res.ok) await fs.writeFile(process.argv[2] ?? "tts.wav", buf);
else console.log(buf.toString("utf8").slice(0, 200));
