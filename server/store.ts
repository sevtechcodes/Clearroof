import fs from "node:fs/promises";
import path from "node:path";
import { Visit } from "./types.js";

export const RUNS_DIR = path.resolve("runs");
const visits = new Map<string, Visit>();

export const visitDir = (id: string) => {
  if (!/^[\w-]{1,64}$/.test(id)) throw new Error("Invalid visit id");
  return path.join(RUNS_DIR, id);
};

export async function saveVisit(v: Visit) {
  visits.set(v.id, v);
  await fs.mkdir(visitDir(v.id), { recursive: true });
  await fs.writeFile(path.join(visitDir(v.id), "visit.json"), JSON.stringify(v, null, 2));
}

export async function getVisit(id: string): Promise<Visit | undefined> {
  if (visits.has(id)) return visits.get(id);
  if (!/^[\w-]{1,64}$/.test(id)) return undefined;
  try {
    const v = JSON.parse(await fs.readFile(path.join(visitDir(id), "visit.json"), "utf8")) as Visit;
    if (v.status === "running") v.status = "idle";
    visits.set(id, v);
    return v;
  } catch {
    return undefined;
  }
}
