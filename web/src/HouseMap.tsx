import { Item, ItemResult, Status, Visit } from "./api";
import "./VisitFixes.css";

/** The six places a consultant looks at during a visit. Checklist items and photos are mapped onto them. */
export type Zone = "customer" | "roof" | "building" | "meter" | "heating" | "hp";

export const ZONES: Record<Zone, { label: string; icon: string; x: number; y: number }> = {
  customer: { label: "Customer wishes", icon: "💬", x: 70, y: 74 },
  roof: { label: "Roof", icon: "☀", x: 292, y: 112 },
  building: { label: "Building & access", icon: "🏗", x: 120, y: 214 },
  meter: { label: "Meter & grid", icon: "⚡", x: 215, y: 318 },
  heating: { label: "Heating & hot water", icon: "🔥", x: 368, y: 318 },
  hp: { label: "Heat pump spot", icon: "❄", x: 548, y: 204 },
};

/**
 * Which zone of the house a checklist item or photo belongs to. Order matters: the most specific rules first.
 * Items that fit no zone (e.g. "Photo quality check") return null: they show under "All" only, instead of
 * being dumped into a wrong zone.
 */
export function zoneOfText(text: string): Zone | null {
  const t = text.toLowerCase();
  // What the homeowner wants: size, smart energy, timing, offers, wishes.
  if (/customer wish|basic customer|what does the customer want|desired system|smart energy|carried out|be implemented|competing offer|other customer wishes/.test(t))
    return "customer";
  // Grid operator paperwork (Reonic's "Step 1 - Grid operator registration" blocks), before "heat pump" matches heating.
  if (/grid operator|date of birth|property type|power of attorney|14a|control box|meter|fuse|electric|connection box|wallbox|inverter|cabinet|existing pv|balcony solar/.test(t))
    return "meter";
  if (/outdoor|outside|distance|neighbo|heat pump location|hp_location|garden|outdoor unit|terrace/.test(t)) return "hp";
  if (/wall penetration|indoor|core hole|nameplate|passage|boiler room/.test(t)) return "heating";
  if (/roof|tile|module|shading|dormer|skylight|chimney|rafter|solar thermal|collector/.test(t)) return "roof";
  if (/heat|boiler|hot water|heating|radiator|tank|gas|oil/.test(t)) return "heating";
  if (/scaffold|building|listed|heritage|ownership|access|facade|stair|door|exterior|driveway/.test(t)) return "building";
  return null;
}
export const zoneOfItem = (i: Item): Zone | null => zoneOfText(`${i.block} ${i.segment} ${i.label} ${i.id}`);

export function zoneOfPhoto(v: Visit, file: string): Zone | null {
  const t = v.triage[file];
  if (!t) return null;
  const slot = t.slots.map((s) => v.checklist.items.find((i) => i.id === s)).find(Boolean);
  if (slot) return zoneOfItem(slot);
  // The photo's category is the most reliable hint ("heat_pump_location"); the free description only as a fallback.
  return zoneOfText(t.category.replace(/_/g, " ")) ?? zoneOfText(t.description);
}

const RANK: Record<Status | "none", number> = { missing: 4, conflict: 3, needs_human: 2, filled: 1, skipped: 0, none: 0 };
export function zoneStatus(items: Item[], results: Record<string, ItemResult>, zone: Zone): { status: Status | "none"; open: number; total: number } {
  let worst: Status | "none" = "none";
  let open = 0, total = 0;
  for (const i of items) {
    const r = results[i.id];
    if (!r || r.status === "skipped" || zoneOfItem(i) !== zone) continue;
    total++;
    if (r.status !== "filled") open++;
    if (RANK[r.status] > RANK[worst]) worst = r.status;
  }
  return { status: worst, open, total };
}

const COLOR: Record<string, string> = {
  filled: "#22c58b",
  conflict: "#ffab2e",
  needs_human: "#9b8cff",
  missing: "#ff5468",
  none: "#7b86b8",
  skipped: "#7b86b8",
};

export default function HouseMap(props: {
  visit?: Visit;
  active?: Zone | null;
  onZone?: (z: Zone | null) => void;
  live?: boolean;
  onPhoto?: (f: string) => void;
}) {
  const { visit: v, active, onZone, live, onPhoto } = props;
  const results = v?.result?.items ?? {};
  const items = v?.checklist.items ?? [];

  // photos per zone (for the "flying into the house" effect)
  const byZone: Partial<Record<Zone, string[]>> = {};
  const waiting: string[] = [];
  for (const p of v?.photos ?? []) {
    const z = v ? zoneOfPhoto(v, p.file) : null;
    if (z) (byZone[z] ??= []).push(p.file);
    else waiting.push(p.file);
  }

  return (
    <svg className={"house" + (live ? " live" : "")} viewBox="0 0 640 380" role="img" aria-label="House overview">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3f86d6" />
          <stop offset="0.7" stopColor="#8fc3ef" />
          <stop offset="1" stopColor="#cfe6f7" />
        </linearGradient>
        <linearGradient id="earth" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#6b4a32" />
          <stop offset="1" stopColor="#3e2a1c" />
        </linearGradient>
        <radialGradient id="sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="0.45" stopColor="#ffc53d" />
          <stop offset="1" stopColor="#ffc53d" stopOpacity="0" />
        </radialGradient>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="6" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <pattern id="tiles" width="12" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 8 Q6 0 12 8" fill="none" stroke="#7a2e1c" strokeWidth="1.2" />
        </pattern>
      </defs>

      {/* sky + sun */}
      <rect width="640" height="290" fill="url(#sky)" />
      {/* clouds */}
      {[[200, 40, 1], [420, 70, 0.8], [60, 150, 0.7]].map(([x, y, k], i) => (
        <g key={i} transform={`translate(${x} ${y}) scale(${k})`} fill="#fff" opacity={0.85}>
          <ellipse cx="0" cy="0" rx="34" ry="12" />
          <ellipse cx="-14" cy="-8" rx="16" ry="12" />
          <ellipse cx="10" cy="-11" rx="18" ry="14" />
        </g>
      ))}
      <g className="sun" transform="translate(560 58)">
        <circle r="54" fill="url(#sun)" />
        <g className="rays">
          {Array.from({ length: 12 }, (_, i) => (
            <line key={i} x1="0" y1="-30" x2="0" y2="-40" stroke="#ffc53d" strokeWidth="3" strokeLinecap="round" transform={`rotate(${i * 30})`} />
          ))}
        </g>
        <circle r="20" fill="#ffd25e" />
      </g>
      {/* energy beams from the sun to the roof */}
      <g className="beams">
        <line x1="530" y1="80" x2="330" y2="120" />
        <line x1="535" y1="88" x2="360" y2="150" />
      </g>

      {/* ground + basement */}
      <rect y="290" width="640" height="90" fill="url(#earth)" />
      <rect y="282" width="640" height="10" fill="#4f9a3c" />
      <line x1="0" y1="282" x2="640" y2="282" stroke="#6cb84f" strokeWidth="2" />

      {/* house body */}
      <rect x="160" y="170" width="260" height="120" fill="#efe4cf" stroke="#b9a684" strokeWidth="2" />
      <rect x="160" y="290" width="260" height="70" fill="#8a8178" stroke="#c9c0b4" strokeWidth="2" strokeDasharray="5 4" />
      <text x="290" y="374" className="h-lbl" textAnchor="middle">BASEMENT</text>
      {/* windows + door */}
      <rect x="190" y="196" width="36" height="30" rx="3" className="win" />
      <rect x="354" y="196" width="36" height="30" rx="3" className="win" />
      <rect x="273" y="230" width="34" height="60" rx="3" fill="#7a5235" stroke="#5a3a24" />
      {/* roof */}
      <polygon points="140,172 290,72 440,172" fill="#b5492d" stroke="#7a2e1c" strokeWidth="2" />
      <polygon points="140,172 290,72 440,172" fill="url(#tiles)" opacity="0.7" />
      {/* PV panels on roof */}
      <g className="pv">
        {[0, 1, 2].map((i) => (
          <polygon key={i} points={`${318 + i * 30},${110 + i * 20} ${344 + i * 30},${128 + i * 20} ${334 + i * 30},${135 + i * 20} ${308 + i * 30},${117 + i * 20}`} />
        ))}
      </g>
      <rect x="232" y="88" width="18" height="40" fill="#9a8f86" stroke="#6e655d" />
      {/* scaffolding */}
      <g stroke="#8a8f99" strokeWidth="1.5" opacity="0.9">
        <line x1="128" y1="150" x2="128" y2="290" />
        <line x1="148" y1="150" x2="148" y2="290" />
        {[170, 200, 230, 260].map((y) => <line key={y} x1="122" y1={y} x2="154" y2={y} />)}
      </g>
      {/* meter cabinet */}
      <rect x="198" y="300" width="34" height="44" rx="2" fill="#0f1640" stroke="#8b97e8" />
      {[0, 1, 2].map((i) => <circle key={i} cx={207 + i * 8} cy={310} r="2.5" fill="#ffc53d" />)}
      <circle cx="215" cy="328" r="7" fill="none" stroke="#8b97e8" />
      {/* boiler + tank */}
      <rect x="345" y="300" width="22" height="30" rx="3" fill="#0f1640" stroke="#8b97e8" />
      <rect x="373" y="296" width="22" height="50" rx="10" fill="#0f1640" stroke="#8b97e8" />
      {/* heat pump unit */}
      <g transform="translate(548 250)">
        <rect width="52" height="40" rx="4" fill="#0f1640" stroke="#8b97e8" />
        <circle className="fan" cx="20" cy="20" r="13" fill="none" stroke="#8b97e8" />
        <g className="fan-blades" transform="translate(20 20)">
          {[0, 90, 180, 270].map((r) => <path key={r} d="M0 0 Q6 -4 3 -11 Q-2 -7 0 0" fill="#8b97e8" transform={`rotate(${r})`} />)}
        </g>
      </g>
      {/* tree + neighbour */}
      <g>
        <rect x="605" y="190" width="40" height="92" fill="#d9cbb3" stroke="#a8977a" opacity="0.8" />
        <rect x="467" y="244" width="6" height="40" fill="#5a3d28" />
        <circle cx="470" cy="226" r="22" fill="#3f8a3a" />
        <circle cx="462" cy="220" r="10" fill="#57a548" opacity="0.7" />
      </g>
      {/* homeowner + speech bubble */}
      <rect x="14" y="44" width="116" height="56" rx="12" fill="#ffffff" fillOpacity="0.9" stroke="#8fb3e0" />
      <path d="M44 100 l-6 16 l18 -16 z" fill="#ffffff" fillOpacity="0.9" stroke="#8fb3e0" />
      <rect x="40" y="98" width="20" height="4" fill="#ffffff" />
      <g transform="translate(26 196)">
        <circle cx="14" cy="38" r="10" fill="#e8b98f" />
        <path d="M-2 86 Q14 52 30 86 Z" fill="#3c5a9a" />
      </g>

      {/* photos landed in zones */}
      {(Object.keys(byZone) as Zone[]).map((z) =>
        byZone[z]!.slice(0, 4).map((f, i) => {
          const zz = ZONES[z];
          const x = zz.x - 66 + i * 10;
          const y = zz.y - 22 + i * 5;
          const bad = v?.triage[f] && !v.triage[f].quality.usable;
          return (
            <g
              key={f}
              className="landed"
              style={{ transformOrigin: `${x + 22}px ${y + 16}px` }}
              onClick={() => onPhoto?.(f)}
              role="button"
              tabIndex={onPhoto ? 0 : -1}
              aria-label={`Open photo in ${ZONES[z].label}`}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onPhoto?.(f))}
            >
              <rect x={x - 2} y={y - 2} width="48" height="36" rx="4" fill={bad ? "#ffab2e" : "#fff"} />
              <image href={v ? `/api/visits/${v.id}/photos/${encodeURIComponent(f)}` : ""} x={x} y={y} width="44" height="32" preserveAspectRatio="xMidYMid slice" />
            </g>
          );
        }),
      )}

      {/* photos waiting to be read */}
      {live && waiting.length > 0 && (
        <g className="tray">
          {waiting.slice(0, 10).map((f, i) => (
            <g key={f} className="waiting" style={{ animationDelay: `${i * 0.12}s` }}>
              <rect x={196 + i * 24} y={10} width="40" height="30" rx="3" fill="#fff" opacity="0.9" />
              <image href={`/api/visits/${v!.id}/photos/${encodeURIComponent(f)}`} x={198 + i * 24} y={12} width="36" height="26" preserveAspectRatio="xMidYMid slice" />
            </g>
          ))}
        </g>
      )}

      {/* zone hotspots */}
      {(Object.keys(ZONES) as Zone[]).map((z) => {
        const zz = ZONES[z];
        const s = v?.result ? zoneStatus(items, results, z) : { status: "none" as const, open: 0, total: 0 };
        if (v?.result && s.total === 0) return null;
        const color = COLOR[s.status];
        const on = active === z;
        return (
          <g
            key={z}
            className={"hotspot" + (on ? " on" : "") + (s.status !== "none" && s.status !== "filled" ? " alert" : "")}
            onClick={() => onZone?.(on ? null : z)}
            transform={`translate(${zz.x} ${zz.y})`}
            role="button"
            tabIndex={onZone ? 0 : -1}
            aria-pressed={on}
            aria-label={`${zz.label}${s.open ? `, ${s.open} open` : ""}`}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onZone?.(on ? null : z))}
          >
            <circle r="24" fill={color} opacity="0.18" className="halo" />
            <circle r="15" fill="#0d1530" stroke={color} strokeWidth="2.5" filter="url(#glow)" />
            <text y="5" textAnchor="middle" fontSize="13">{zz.icon}</text>
            {s.open > 0 && (
              <g transform="translate(12 -12)">
                <circle r="9" fill={color} />
                <text y="4" textAnchor="middle" className="cnt">{s.open}</text>
              </g>
            )}
            <text y="36" textAnchor="middle" className="z-lbl">{zz.label}</text>
          </g>
        );
      })}
    </svg>
  );
}
