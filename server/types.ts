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
  /** Reonic part ids, parallel to `options` (Radio / Checkbox), so answers can be exported in Reonic's format. */
  optionIds?: string[];
  description?: string;
  required?: boolean;
  /** For an Image slot: the Reonic item and part it belongs to. */
  parentId?: string;
  partId?: string;
  maxAttachments?: number;
  /** Signature: who signs (User / Customer / Other). */
  signer?: string;
  /** Show/hide conditions inherited from block, segment and item (all must allow the item to show). */
  conditions?: ItemCondition[];
  /** Raw condition from a non-Reonic schema, kept for display. */
  condition?: unknown;
}

/** Reonic conditionalAction, resolved to the referenced item and option text. */
export interface ItemCondition {
  action: "show" | "hide";
  itemId: string;
  partId: string;
  /** Option text of the referenced Radio/Checkbox part, if known. */
  partText?: string;
  filled: boolean;
  /** Where the condition was defined. */
  level: "block" | "segment" | "item";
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
  /** For unanswered items: the question to ask the homeowner. */
  ask?: string;
  /** Hidden by one of the checklist's show/hide conditions (not part of this house's checklist). */
  hidden?: boolean;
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
  /** Customer or address, e.g. "Fischer · Lindenweg 4". Optional, editable. */
  name?: string;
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
  /** F13 labelled drawings of the photos, by photo file. The SVG itself lives in runs/<id>/drawings/. */
  drawings?: Record<string, Drawing>;
  /** Same-house check of the outside photos (cached per photo set). */
  sameHouse?: import("./pipeline/samehouse.js").SameHouseResult;
  result?: VisitResult;
  /** Cross-check output (step 3), kept so a human correction only re-validates instead of asking the AI again. */
  fused?: { items: Record<string, ItemResult>; flags: Flag[] };
  /** Fingerprint of the inputs `fused` was computed from (photos, transcript, claims). */
  fusedFrom?: string;
  /** Completed pipeline runs; the UI waits for this to grow after an action (no clock comparison). */
  runs?: number;
  /** Final review: who approved the report, and the checklist state they approved (any change voids it). */
  approvals?: { role: "consultant" | "planner"; name: string; account?: string; at: string; fingerprint: string }[];
  status: "idle" | "running" | "done" | "error";
  log: { at: string; step: string; msg: string }[];
  error?: string;
}

/** F13 drawing of one photo. */
export interface Drawing {
  status: "pending" | "done" | "error";
  labels?: string[];
  /** Labels that point at something a photo risk talks about, with that risk. */
  risky?: { label: string; risk: string }[];
  error?: string;
  ms?: number;
}
