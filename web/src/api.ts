export type Evidence =
  | { type: "photo"; file: string; detail?: string }
  | { type: "transcript"; segment: number; quote: string }
  | { type: "human"; detail?: string };

export type Status = "filled" | "missing" | "conflict" | "needs_human" | "skipped";

export interface Item {
  id: string;
  type: "Title" | "Description" | "Radio" | "Checkbox" | "Freetext" | "Image" | "Signature";
  label: string;
  block: string;
  segment: string;
  options: string[];
  description?: string;
  /** Reonic: must be answered (or marked not applicable) before the section can be signed. */
  required?: boolean;
}

export interface ItemResult {
  value: unknown;
  status: Status;
  confidence?: number;
  evidence: Evidence[];
  note?: string;
  source?: "ai" | "human";
}

export interface Flag {
  level: "high" | "medium" | "low";
  kind: string;
  text: string;
  itemId?: string;
  evidence?: Evidence[];
  why?: string;
  sources?: { title: string; url: string }[];
}

export interface Triage {
  file: string;
  category: string;
  description: string;
  slots: string[];
  quality: { usable: boolean; issues: string[] };
  observations: { fact: string; confidence: number }[];
  risks: string[];
}

export interface Visit {
  id: string;
  name?: string;
  createdAt?: string;
  checklist: { name: string; items: Item[] };
  photos: { file: string }[];
  transcript: { index: number; speaker: string; time?: string; text: string }[];
  triage: Record<string, Triage>;
  overrides: Record<string, { value: unknown }>;
  result?: { items: Record<string, ItemResult>; flags: Flag[] };
  status: "idle" | "running" | "done" | "error";
  log: { at: string; step: string; msg: string }[];
  error?: string;
  runs?: number;
  /** Final review of the report; `valid` is false when the checklist changed after approving. */
  approvals?: Approval[];
}

export interface Approval {
  role: "consultant" | "planner";
  name: string;
  at: string;
  valid: boolean;
}

export interface DrawingInfo {
  status: "pending" | "done" | "error";
  svg?: string;
  labels?: string[];
  risky?: { label: string; risk: string }[];
  error?: string;
  ms?: number;
}

export interface SavedConversation {
  name: string;
  source: "paste" | "recording" | "upload";
  media?: string;
  createdAt: string;
  segments: number;
  preview: string;
}

export interface Samples {
  checklists: string[];
  transcripts: string[];
  images: string[];
  cases: string[];
}

async function j<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? r.statusText);
  return body as T;
}

/** One card in "My visits". */
export interface VisitSummary {
  id: string;
  name?: string;
  createdAt: string;
  status: "idle" | "running" | "done" | "error";
  checklist: string;
  photos: number;
  cover?: string;
  answered: number;
  open: number;
  critical: number;
}

export interface ChecklistEntry {
  id: string;
  name: string;
  source: "reonic" | "test" | "mine";
  questions: number;
  photoSlots: number;
  sections: number;
  blocks: string[];
  createdAt?: string;
}
export interface LiveSuggestion {
  itemId: string;
  label: string;
  block: string;
  segment_name: string;
  value: unknown;
  quote: string;
  segment: number;
  kind: "new" | "confirms" | "differs";
  current?: unknown;
}
export interface LiveState {
  segments: { index: number; text: string }[];
  suggestions: LiveSuggestion[];
  checking: boolean;
  checkedUpTo: number;
  error?: string;
}

export const api = {
  visits: () => fetch("/api/visits").then((r) => j<VisitSummary[]>(r)),
  renameVisit: (id: string, name: string) =>
    fetch(`/api/visits/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }).then((r) =>
      j<{ name: string | null }>(r),
    ),
  samples: () => fetch("/api/samples").then((r) => j<Samples>(r)),
  createVisit: (fd: FormData) => fetch("/api/visits", { method: "POST", body: fd }).then((r) => j<{ id: string }>(r)),
  visit: (id: string) => fetch(`/api/visits/${id}`).then((r) => j<Visit>(r)),
  addPhotos: (id: string, fd: FormData) => fetch(`/api/visits/${id}/photos`, { method: "POST", body: fd }).then((r) => j(r)),
  setItem: (id: string, itemId: string, body: { value?: unknown; clear?: boolean }) =>
    fetch(`/api/visits/${id}/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => j(r)),
  voice: (id: string, wav: Blob) =>
    fetch(`/api/visits/${id}/voice`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav }).then((r) => j<{ text: string; segment: number }>(r)),
  transcribe: (wav: Blob, name: string, source: "recording" | "upload") =>
    fetch(`/api/transcribe?name=${encodeURIComponent(name)}&source=${source}`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav }).then((r) =>
      j<{ text: string; conversation: { name: string } }>(r),
    ),
  conversations: () => fetch("/api/conversations").then((r) => j<SavedConversation[]>(r)),
  saveConversation: (name: string, text: string) =>
    fetch("/api/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, text }) }).then((r) => j<{ name: string }>(r)),
  deleteConversation: (name: string) => fetch(`/api/conversations/${encodeURIComponent(name)}`, { method: "DELETE" }).then((r) => j(r)),
  features: () => fetch("/api/features").then((r) => j<{ voice: boolean; research: boolean; model: string }>(r)),
  rerun: (id: string) => fetch(`/api/visits/${id}/rerun`, { method: "POST" }).then((r) => j(r)),
  checklists: () => fetch("/api/checklists").then((r) => j<ChecklistEntry[]>(r)),
  checklistPreview: (id: string) =>
    fetch(`/api/checklists/preview?id=${encodeURIComponent(id)}`).then((r) =>
      j<Omit<ChecklistEntry, "sections"> & { sections: { block: string; segment: string; items: { label: string; type: string }[] }[] }>(r),
    ),
  uploadChecklist: (name: string, text: string) =>
    fetch("/api/checklists", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, text }) }).then((r) => j<ChecklistEntry>(r)),
  deleteChecklist: (file: string) => fetch(`/api/checklists/${encodeURIComponent(file)}`, { method: "DELETE" }).then((r) => j(r)),
  approve: (id: string, role: Approval["role"], name: string) =>
    fetch(`/api/visits/${id}/approve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role, name }) }).then((r) =>
      j<{ approvals: Approval[] }>(r),
    ),
  unapprove: (id: string, role: Approval["role"]) => fetch(`/api/visits/${id}/approve/${role}`, { method: "DELETE" }).then((r) => j<{ approvals: Approval[] }>(r)),
  addEmail: (id: string, text: string) =>
    fetch(`/api/visits/${id}/email`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).then((r) =>
      j<{ lines: number; from: string | null; subject: string | null }>(r),
    ),
  liveAudio: (id: string, session: string, wav: Blob) =>
    fetch(`/api/visits/${id}/live/${session}/audio`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav }).then((r) => j<LiveState & { text: string }>(r)),
  liveState: (id: string, session: string) => fetch(`/api/visits/${id}/live/${session}`).then((r) => j<LiveState>(r)),
  liveCommit: (id: string, session: string) => fetch(`/api/visits/${id}/live/${session}/commit`, { method: "POST" }).then((r) => j<{ added: number }>(r)),
  liveDiscard: (id: string, session: string) => fetch(`/api/visits/${id}/live/${session}`, { method: "DELETE" }).then((r) => j(r)),
  drawing: (id: string, file: string, retry = false) =>
    fetch(`/api/visits/${id}/drawings/${encodeURIComponent(file)}${retry ? "?retry=1" : ""}`).then((r) => j<DrawingInfo>(r)),
  photoUrl: (id: string, file: string) => `/api/visits/${id}/photos/${encodeURIComponent(file)}`,
  dataUrl: (rel: string) => `/api/data/${rel.split("/").map(encodeURIComponent).join("/")}`,
};
