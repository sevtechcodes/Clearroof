import { GoogleGenAI } from "@google/genai";
import fs from "node:fs/promises";

let client: GoogleGenAI | null = null;

function ai(): GoogleGenAI {
  if (!client) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error("GEMINI_API_KEY is not set. Copy .env.example to .env and add your key.");
    client = new GoogleGenAI({ apiKey, httpOptions: { timeout: Number(process.env.GEMINI_TIMEOUT_MS ?? 90_000) } });
  }
  return client;
}

export const model = () => process.env.GEMINI_MODEL || "gemini-4-neon";

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

export async function imagePart(path: string, mimeType: string): Promise<Part> {
  const data = (await fs.readFile(path)).toString("base64");
  return { inlineData: { mimeType, data } };
}

/** Pull the first JSON value out of a model reply, tolerating ``` fences. */
export function parseJson<T>(text: string): T {
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.search(/[[{]/);
    const end = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1)) as T;
    throw new Error("Model did not return JSON: " + cleaned.slice(0, 200));
  }
}

/** One structured Gemini call with JSON output and retries. */
export async function generateJson<T>(system: string, parts: Part[], retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await ai().models.generateContent({
        model: model(),
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      });
      return parseJson<T>(res.text ?? "");
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Run async tasks with a concurrency limit. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}
