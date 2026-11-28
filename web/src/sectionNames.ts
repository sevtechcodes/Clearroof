/**
 * Short, plain names for Reonic's checklist blocks and sections, as shown on screen.
 * The ids and raw names stay untouched in the data and the JSON export; this is display only.
 * Unknown names (other checklists) fall back to generic clean-up: no "PV:" / "HP:" prefixes, no "Step 1 -".
 */
const BLOCKS: Record<string, string> = {
  pv: "Solar",
  "heat pump": "Heat pump",
  "step 1 - grid operator registration": "Grid registration",
};

const SECTIONS: Record<string, string> = {
  "basic customer information": "Customer wishes",
  "building and scaffolding": "Building & scaffolding",
  "roof planning": "Roof",
  "meter cabinet": "Meter cabinet",
  "basic planning information": "Basics",
  "indoor technical feasibility": "Indoors",
  "outdoor technical feasibility": "Outdoors",
  "pv system": "Solar",
};

const clean = (s: string) =>
  s
    .replace(/^step \d+\s*[-–:]\s*/i, "")
    .replace(/^(PV|HP|[^:]{1,20}):\s*/, "")
    .replace(/\bPV\b/g, "Solar")
    .replace(/\bHP\b/g, "Heat pump")
    .replace(/\band\b/g, "&")
    .trim();

export function blockName(block: string): string {
  return BLOCKS[block.trim().toLowerCase()] ?? clean(block);
}

export function sectionName(block: string, segment: string): string {
  const s = segment.replace(`${block}: `, "").replace(/^(PV|HP):\s*/, "").trim();
  return SECTIONS[s.toLowerCase()] ?? clean(s);
}
