/**
 * Gradium speech-to-text for on-site voice notes.
 * POST raw WAV to https://api.gradium.ai/api/speech/asr; response is NDJSON with {"type":"text","text":...} lines.
 */
export async function transcribe(audio: Buffer, contentType = "audio/wav", language = "en", timeoutMs = 60_000): Promise<string> {
  const key = process.env.GRADIUM_API_KEY;
  if (!key) throw new Error("GRADIUM_API_KEY is not set");
  const url = `https://api.gradium.ai/api/speech/asr?json_config=${encodeURIComponent(JSON.stringify({ language }))}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": contentType },
    body: new Uint8Array(audio),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Gradium ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const parts: string[] = [];
  for (const line of (await res.text()).split("\n")) {
    if (!line.trim()) continue;
    try {
      const m = JSON.parse(line);
      if (m.type === "text" && m.text) parts.push(String(m.text).trim());
      if (m.type === "error") throw new Error(m.message ?? "Gradium error");
    } catch (e) {
      if ((e as Error).message?.startsWith("Gradium")) throw e;
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Gradium text-to-speech ("talks back"): POST https://api.gradium.ai/api/speech/tts, WAV back.
 * Only ever called with text the server composed itself (see briefing.ts), never with user text.
 */
export async function speak(text: string, timeoutMs = 30_000): Promise<Buffer> {
  const key = process.env.GRADIUM_API_KEY;
  if (!key) throw new Error("GRADIUM_API_KEY is not set");
  const res = await fetch("https://api.gradium.ai/api/speech/tts", {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice_id: process.env.GRADIUM_VOICE_ID || "Bla6SbVMczYnOhfK", output_format: "wav", only_audio: true }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Gradium TTS ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return Buffer.from(await res.arrayBuffer());
}
