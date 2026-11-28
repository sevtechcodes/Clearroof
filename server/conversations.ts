import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Storage } from "@google-cloud/storage";
import { normalizeTranscript } from "./transcript.js";
import { TranscriptSegment } from "./types.js";

/**
 * Saved conversations: pasted text, browser recordings and transcribed audio/video files, each stored as
 * one JSON file per person so they show up in the Conversation dropdown next time.
 *
 * Locally: conversations/<user>/<name>.json. On Cloud Run (STORAGE_BUCKET set) also mirrored to
 * gs://<bucket>/conversations/<user>/, because the container disk is wiped on restart.
 * <user> is a hash of the signed-in email ("local" without login), so no address ends up in a path.
 */

export interface Conversation {
  name: string; // file name shown in the dropdown, e.g. "interview.json"
  source: "paste" | "recording" | "upload";
  media?: string; // original audio/video file name
  createdAt: string;
  segments: TranscriptSegment[];
}

const ROOT = path.resolve("conversations");
const BUCKET = process.env.STORAGE_BUCKET || "";
let storage: Storage | null = null;
const bucket = () => (BUCKET ? (storage ??= new Storage()).bucket(BUCKET) : null);

const userKey = (email: string) => (email ? crypto.createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 20) : "local");
const userDir = (email: string) => path.join(ROOT, userKey(email));

/** "Interview 03.m4a" -> "Interview_03" ; never a path, never empty. */
const baseName = (raw: string) =>
  (path.basename(String(raw)).replace(/\.[^.]+$/, "").replace(/[^\w\- ]+/g, "_").trim().replace(/\s+/g, "_").slice(0, 80) || "conversation");

/** Only names we generated ourselves are accepted back from the browser. */
export const validName = (n: unknown): n is string => typeof n === "string" && /^[\w-]{1,90}\.json$/.test(n);

const pulled = new Set<string>();
async function pull(email: string) {
  const b = bucket();
  const key = userKey(email);
  if (!b || pulled.has(key)) return;
  pulled.add(key);
  const [files] = await b.getFiles({ prefix: `conversations/${key}/` });
  await fs.mkdir(userDir(email), { recursive: true });
  for (const f of files) {
    const name = f.name.split("/").pop()!;
    if (validName(name)) await f.download({ destination: path.join(userDir(email), name) });
  }
}

export async function listConversations(email: string): Promise<(Omit<Conversation, "segments"> & { segments: number; preview: string })[]> {
  await pull(email).catch((e) => console.warn("conversation pull failed:", e.message));
  const dir = userDir(email);
  const out = [];
  for (const f of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!validName(f)) continue;
    try {
      const c = JSON.parse(await fs.readFile(path.join(dir, f), "utf8")) as Conversation;
      const preview = c.segments.slice(0, 2).map((s) => `${s.speaker}: ${s.text}`).join(" · ").slice(0, 160);
      out.push({ ...c, name: f, segments: c.segments.length, preview });
    } catch {
      /* skip broken file */
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readConversation(email: string, name: string): Promise<Conversation | null> {
  if (!validName(name)) return null;
  await pull(email).catch(() => {});
  try {
    return JSON.parse(await fs.readFile(path.join(userDir(email), name), "utf8"));
  } catch {
    return null;
  }
}

/** Save text as a conversation named after its source; "name (2).json" style suffix when taken. */
export async function saveConversation(email: string, from: { name: string; source: Conversation["source"]; media?: string; text: string }): Promise<Conversation> {
  const segments = normalizeTranscript(from.text);
  if (!segments.length) throw new Error("Nothing to save: the conversation is empty.");
  const dir = userDir(email);
  await fs.mkdir(dir, { recursive: true });
  const base = baseName(from.name);
  let name = `${base}.json`;
  for (let i = 2; await fs.stat(path.join(dir, name)).then(() => true, () => false); i++) name = `${base}-${i}.json`;
  const c: Conversation = { name, source: from.source, media: from.media, createdAt: new Date().toISOString(), segments };
  const file = path.join(dir, name);
  await fs.writeFile(file, JSON.stringify(c, null, 2));
  await bucket()
    ?.upload(file, { destination: `conversations/${userKey(email)}/${name}`, resumable: false })
    .catch((e) => console.warn("conversation upload failed:", e.message));
  return c;
}

export async function deleteConversation(email: string, name: string) {
  if (!validName(name)) return;
  await fs.rm(path.join(userDir(email), name), { force: true });
  await bucket()
    ?.file(`conversations/${userKey(email)}/${name}`)
    .delete()
    .catch(() => {});
}

/** Segments back to editable "Speaker: text" lines. */
export const conversationText = (c: Conversation) => c.segments.map((s) => `${s.time ? `[${s.time}] ` : ""}${s.speaker}: ${s.text}`).join("\n");
