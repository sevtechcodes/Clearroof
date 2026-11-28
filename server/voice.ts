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
