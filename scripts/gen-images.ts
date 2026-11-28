/**
 * Generate fictional site-visit photos for a test case with a Gemini image model.
 * Usage: npx tsx scripts/gen-images.ts data/cases/<case>   (reads <case>/photos.prompts.json)
 */
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";

const dir = process.argv[2];
const MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-3.1-flash-image";
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY! });
const prompts: Record<string, string> = JSON.parse(await fs.readFile(path.join(dir, "photos.prompts.json"), "utf8"));
await fs.mkdir(path.join(dir, "images"), { recursive: true });

await Promise.all(
  Object.entries(prompts).map(async ([file, prompt]) => {
    const out = path.join(dir, "images", file);
    try {
      await fs.access(out);
      return console.log("skip", file);
    } catch {}
    const res = await ai.models.generateContent({
      model: MODEL,
      contents: `Realistic smartphone photo taken by a solar installer during a home site visit in Germany. ${prompt} No text overlays, no watermark.`,
    });
    const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) return console.error("no image for", file, res.text?.slice(0, 200));
    const tmp = out + (part.inlineData.mimeType?.includes("png") ? ".png" : ".tmp.jpg");
    await fs.writeFile(tmp, Buffer.from(part.inlineData.data, "base64"));
    execFileSync("sips", ["-s", "format", "jpeg", "-Z", "1280", tmp, "--out", out], { stdio: "ignore" });
    await fs.rm(tmp);
    console.log("ok", file);
  }),
);
