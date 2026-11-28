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

/** Icon and accent colour per section, so each heading is easy to spot. Unknown sections get a neutral look. */
const LOOKS: [RegExp, string, string][] = [
  [/customer|wish/i, "💬", "#3a4ff0"],
  [/scaffold|building/i, "🏗️", "#d97706"],
  [/roof/i, "🏠", "#c2410c"],
  [/meter|cabinet|electric/i, "⚡", "#ca8a04"],
  [/indoor/i, "🔥", "#dc2626"],
  [/outdoor/i, "🌳", "#16a34a"],
  [/basic|planning/i, "📋", "#0891b2"],
  [/^solar$|pv/i, "☀️", "#eab308"],
  [/heat pump|^hp/i, "❄️", "#0284c7"],
];
export function sectionLook(block: string, segment: string): { icon: string; color: string } {
  const name = sectionName(block, segment);
  const hit = LOOKS.find(([re]) => re.test(name));
  return hit ? { icon: hit[1], color: hit[2] } : { icon: "•", color: "#667085" };
}
