export type ItemType =
  | "Title"
  | "Description"
  | "Radio"
  | "Checkbox"
  | "Freetext"
  | "Image"
  | "Signature";

export const ITEM_TYPES: ItemType[] = [
  "Title",
  "Description",
  "Radio",
  "Checkbox",
  "Freetext",
  "Image",
  "Signature",
];

/** One checklist item, flattened out of the Block > Segment > Item tree. */
export interface ChecklistItem {
  id: string;
  type: ItemType;
  label: string;
  block: string;
  segment: string;
  options: string[];
  description?: string;
  /** Raw condition from the schema, kept for display / later evaluation. */
  condition?: unknown;
}

export interface Checklist {
  name: string;
  items: ChecklistItem[];
}

export interface TranscriptSegment {
  index: number;
  speaker: string;
  time?: string;
  text: string;
}

export interface Photo {
  file: string;
  mimeType: string;
  path: string;
}

/** Step 1 output: what Gemini saw in one photo. */
export interface PhotoTriage {
  file: string;
  category: string;
  description: string;
  slots: string[];
  quality: { usable: boolean; issues: string[] };
  observations: { fact: string; confidence: number }[];
  risks: string[];
}

/** Step 2 output: one claim pulled out of the conversation. */
export interface TranscriptClaim {
  itemId: string;
  value: unknown;
  segment: number;
  quote: string;
  confidence: number;
}

export type Evidence =
  | { type: "photo"; file: string; detail?: string }
  | { type: "transcript"; segment: number; quote: string }
  | { type: "human"; detail?: string };

export type ItemStatus = "filled" | "missing" | "conflict" | "needs_human" | "skipped";

export interface ItemResult {
  value: unknown;
  status: ItemStatus;
  confidence?: number;
  evidence: Evidence[];
  note?: string;
  source?: "ai" | "human";
}

export interface Flag {
  level: "high" | "medium" | "low";
  kind: "missing" | "conflict" | "overlooked" | "quality" | "risk";
  text: string;
  itemId?: string;
  evidence?: Evidence[];
  /** Web search query used to explain this flag (Tavily). */
  lookup?: string;
  /** Short explanation + sources found on the web. */
  why?: string;
  sources?: { title: string; url: string }[];
}

export interface VisitResult {
  items: Record<string, ItemResult>;
  flags: Flag[];
}

export interface Visit {
  id: string;
  createdAt: string;
  checklist: Checklist;
  photos: Photo[];
  transcript: TranscriptSegment[];
  triage: Record<string, PhotoTriage>;
  claims: TranscriptClaim[];
  overrides: Record<string, { value: unknown; note?: string }>;
  /** Tavily lookups cached by query. */
  research?: Record<string, { why: string; sources: { title: string; url: string }[] }>;
  voiceNotes?: { at: string; text: string; segments: number[] }[];
  result?: VisitResult;
  status: "idle" | "running" | "done" | "error";
  log: { at: string; step: string; msg: string }[];
  error?: string;
}
