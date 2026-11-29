import { Item, ItemResult, Status, Visit } from "./api";
import "./VisitFixes.css";
import { houseFacts } from "./houseFacts";
import { houseRoutes, Route, STATE_COLOR } from "./houseRoutes";

/** The six places a consultant looks at during a visit. Checklist items and photos are mapped onto them. */
export type Zone = "customer" | "roof" | "building" | "meter" | "heating" | "hp";

// Hotspots sit on the same parts as in the 3D view (see the front elevation below).
export const ZONES: Record<Zone, { label: string; icon: string; x: number; y: number }> = {
  customer: { label: "Customer wishes", icon: "💬", x: 70, y: 74 },
  roof: { label: "Roof", icon: "☀", x: 196, y: 92 },
  building: { label: "Building & access", icon: "🏗", x: 120, y: 200 },
  meter: { label: "Meter & grid", icon: "⚡", x: 200, y: 322 },
  heating: { label: "Heating & hot water", icon: "🔥", x: 378, y: 318 },
  hp: { label: "Heat pump spot", icon: "❄", x: 493, y: 222 },
};

/*
 * The 2D house is the street-side front elevation of the 3D model (House3D), drawn to scale:
 * 1 m = 28 px, house centre at x = 300, ground at y = 290. The 3D house is 10 m wide, eaves at 5.6 m,
 * ridge at 8.6 m (ridge running left-right, so the front shows the roof slope), basement 2.6 m deep,
 * two floors with 2 + 3 windows and a centre door, chimney at -2.8 m, 6x2 solar panels on the front
 * slope, basement installations and the heat pump with its clearance ring at the same positions.
 */
const SCALE = 28;
/** Street-side windows [x, y (centre), width, height] in metres. Shared by the 2D front view and the 3D house. */
export const FRONT_WINDOWS: [number, number, number, number][] = [
  [-3, 1.5, 1.3, 1.2], [3, 1.5, 1.3, 1.2],
  [-3, 4.2, 1.3, 1.2], [0, 4.2, 1.3, 1.2], [3, 4.2, 1.3, 1.2],
];
const px = (m: number) => 300 + m * SCALE;
const py = (m: number) => 290 - m * SCALE;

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
  conflict: "#ffc21a",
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
  /** Sign-in page: a see-through glass roof with the attic visible ("ClearRoof"). */
  glassRoof?: boolean;
}) {
  const { visit: v, active, onZone, live, onPhoto, glassRoof } = props;
  const results = v?.result?.items ?? {};
  const items = v?.checklist.items ?? [];
  // Same facts as the 3D view: asbestos, old meter, tank / combi, battery, existing PV.
  const f = v ? houseFacts(v) : { asbestos: false, darkRoof: false, oldMeter: false, tank: true, combi: false, existingPv: false, battery: false, heatPump: true };

  const routes = houseRoutes(v, f);
  const route = (k: Route["key"]) => routes.list.find((r) => r.key === k);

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
        <linearGradient id="glassRoof" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e6fbff" stopOpacity="0.4" />
          <stop offset="0.5" stopColor="#9fe3f5" stopOpacity="0.18" />
          <stop offset="1" stopColor="#5cc4e6" stopOpacity="0.3" />
        </linearGradient>
        <radialGradient id="atticLight" cx="0.5" cy="0.75" r="0.6">
          <stop offset="0" stopColor="#ffd77a" stopOpacity="1" />
          <stop offset="1" stopColor="#e9b04d" stopOpacity="0.55" />
        </radialGradient>
        <pattern id="tiles" width="12" height="8" patternUnits="userSpaceOnUse">
          <path d="M0 8 Q6 0 12 8" fill="none" stroke="#7a2e1c" strokeWidth="1.2" />
        </pattern>
      </defs>

      {/* sky + sun */}
      <rect width="640" height="290" fill="url(#sky)" />
      {[[470, 34, 0.75], [92, 170, 0.6]].map(([x, y, k], i) => (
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
      {!f.asbestos && (
        <g className="beams">
          <line x1="528" y1="78" x2="420" y2="78" />
          <line x1="532" y1="90" x2="430" y2="104" />
        </g>
      )}

      {/* ground, driveway, basement shell */}
      <rect y="290" width="640" height="90" fill="url(#earth)" />
      <rect y="284" width="640" height="8" fill="#4f9a3c" />
      <rect x={px(-7.4) - 45} y="285" width="90" height="6" fill="#8a8f99" />
      <rect x={px(-5)} y={py(0)} width={10 * SCALE} height={2.6 * SCALE} fill="#8a8178" stroke="#c9c0b4" strokeWidth="2" strokeDasharray="5 4" />
      <text x="300" y="376" className="h-lbl" textAnchor="middle">BASEMENT</text>

      {/* existing PV on a garage (3D shows the same garage when the AI found existing panels) */}
      {f.existingPv && (
        <g>
          <rect x={px(-7.4) - 56} y={py(2.6)} width="112" height={2.6 * SCALE} fill="#d8d2c4" stroke="#b5ad9c" />
          {[0, 1, 2].map((c) => <rect key={c} x={px(-8.6) - 14 + c * 32} y={py(2.6) - 5} width="28" height="5" fill="#1b2440" />)}
        </g>
      )}

      {/* chimney (behind the ridge, so only its top shows above the roof) */}
      <rect x={px(-2.8) - 10} y={py(9.5)} width="20" height={py(8.4) - py(9.5)} fill="#8a4b3a" stroke="#6b3a2c" />

      {/* house body: two floors */}
      <rect x={px(-5)} y={py(5.6)} width={10 * SCALE} height={5.6 * SCALE} fill="#efe4cf" stroke="#b9a684" strokeWidth="2" />
      <line x1={px(-5)} y1={py(2.8)} x2={px(5)} y2={py(2.8)} stroke="#d8c9ad" strokeWidth="1.5" />
      {/* windows: 2 on the ground floor, 3 upstairs, same as the street side of the 3D house */}
      {FRONT_WINDOWS.map(([x, y, w, h], i) => {
        const ww = w * SCALE, hh = h * SCALE, l = px(x) - ww / 2, t = py(y) - hh / 2;
        return (
          <g key={i} className="win-g">
            <rect x={l - 2.5} y={t - 2.5} width={ww + 5} height={hh + 5} rx="1.5" className="win-frame" />
            <rect x={l} y={t} width={ww} height={hh} className="win" />
            <path d={`M${l} ${t} l${ww * 0.45} 0 l${-ww * 0.45} ${hh * 0.45} z`} className="win-shine" />
            <line x1={px(x)} y1={t} x2={px(x)} y2={t + hh} className="win-bar" />
            <line x1={l} y1={t + hh * 0.32} x2={l + ww} y2={t + hh * 0.32} className="win-bar" />
            <rect x={l - 5} y={t + hh + 2} width={ww + 10} height="3.5" rx="1" className="win-sill" />
          </g>
        );
      })}
      {/* door in the middle */}
      <rect x={px(0) - 15.5} y={py(2.1)} width="31" height={2.1 * SCALE} rx="2" fill="#7a5235" stroke="#5a3a24" />

      {/* roof: the front slope of a gable roof whose ridge runs left-right */}
      {glassRoof ? (
        <g className="glass-roof">
          {/* the attic seen through the glass: warm light, rafters, a ceiling beam */}
          <polygon points={`${px(-5.6)},${py(5.6) + 3} ${px(5.6)},${py(5.6) + 3} ${px(5.25)},${py(8.6)} ${px(-5.25)},${py(8.6)}`} fill="url(#atticLight)" />
          {[-4.5, -3, -1.5, 0, 1.5, 3, 4.5].map((x) => (
            <line key={x} x1={px(x * 1.04)} y1={py(5.6) + 3} x2={px(x * 0.97)} y2={py(8.6)} stroke="#9a6a36" strokeWidth="5" opacity="0.95" />
          ))}
          <line x1={px(-5.4)} y1={py(6.7)} x2={px(5.4)} y2={py(6.7)} stroke="#7d5229" strokeWidth="6" opacity="0.9" />
          {/* the glass */}
          <polygon
            points={`${px(-5.6)},${py(5.6) + 3} ${px(5.6)},${py(5.6) + 3} ${px(5.25)},${py(8.6)} ${px(-5.25)},${py(8.6)}`}
            fill="url(#glassRoof)"
            stroke="#e9fbff"
            strokeWidth="2.5"
          />
          {[-4.2, -1.2, 1.8].map((x) => (
            <line key={x} x1={px(x)} y1={py(5.6)} x2={px(x + 1.6)} y2={py(8.5)} stroke="#ffffff" strokeWidth="5" opacity="0.35" strokeLinecap="round" />
          ))}
          <line x1={px(-5.25)} y1={py(8.6)} x2={px(5.25)} y2={py(8.6)} stroke="#d9f6ff" strokeWidth="4" strokeLinecap="round" />
        </g>
      ) : (
        <>
          <polygon
            points={`${px(-5.6)},${py(5.6) + 3} ${px(5.6)},${py(5.6) + 3} ${px(5.25)},${py(8.6)} ${px(-5.25)},${py(8.6)}`}
            fill={f.asbestos ? "#9aa0a6" : "#b5492d"}
            stroke={f.asbestos ? "#6b7178" : "#7a2e1c"}
            strokeWidth="2"
          />
          <polygon points={`${px(-5.6)},${py(5.6) + 3} ${px(5.6)},${py(5.6) + 3} ${px(5.25)},${py(8.6)} ${px(-5.25)},${py(8.6)}`} fill="url(#tiles)" opacity="0.6" />
          <line x1={px(-5.25)} y1={py(8.6)} x2={px(5.25)} y2={py(8.6)} stroke={f.asbestos ? "#5f656b" : "#6e2818"} strokeWidth="4" strokeLinecap="round" />
        </>
      )}
      {/* 6 x 2 solar panels on the front slope, red when asbestos blocks mounting */}
      <g className={"pv" + (f.asbestos ? " blocked" : "")} opacity={glassRoof ? 0.8 : 1}>
        {[0, 1, 2, 3, 4, 5].flatMap((c) =>
          [0, 1].map((r) => (
            <rect key={`${c}-${r}`} x={px(-1.6 + c * 1.15) - 14.5} y={r ? 93 : 64} width="29" height="27" rx="1.5" fill={f.asbestos ? "#c2414f" : "#14214f"} opacity={f.asbestos ? 0.55 : 0.95} stroke={f.asbestos ? "#ffb3bc" : "#9fb4ff"} strokeWidth="0.8" />
          )),
        )}
      </g>

      {/* scaffold on the street-west corner */}
      <g stroke="#8a8f99" strokeWidth="1.5" opacity="0.95">
        <line x1={px(-5.9)} y1={py(6.4)} x2={px(-5.9)} y2="290" />
        <line x1={px(-5.2)} y1={py(6.4)} x2={px(-5.2)} y2="290" />
        {[1, 2.4, 3.8, 5.2].map((y) => <line key={y} x1={px(-6.0)} y1={py(y)} x2={px(-5.1)} y2={py(y)} stroke="#b9824e" strokeWidth="3" />)}
      </g>

      {/* basement installations, same positions as 3D: meter, inverter, (battery), (tank), boiler */}
      <rect x={px(-3.6) - 12.5} y={py(-1.2) - 17} width="25" height="34" rx="2" fill={f.oldMeter ? "#8b5a2b" : "#c9ccd2"} stroke="#3a3f4b" />
      {f.oldMeter && [0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={px(-3.95) + i * 4} y={py(-0.75)} width="3" height="3" fill="#e8e0cf" />)}
      <rect x={px(-2.2) - 7} y={py(-1.1) - 10} width="14" height="20" rx="1.5" fill="#e8ecf3" stroke="#3a3f4b" />
      {f.battery && <rect x={px(-0.9) - 9} y={py(-1.95) - 15.5} width="18" height="31" rx="2" fill="#f4f6fb" stroke="#3a3f4b" />}
      {f.tank && !f.combi && <rect x={px(1.6) - 10.5} y={py(-1.75) - 21} width="21" height="42" rx="10" fill="#e4e8ee" stroke="#3a3f4b" />}
      <rect x={px(2.8) - 9} y={py(-0.9) - 13.5} width="18" height="27" rx="2" fill="#f1f1ee" stroke="#3a3f4b" />

      {/* heat pump outside the east wall with its clearance ring */}
      <ellipse cx={px(6.9)} cy="290" rx={2.9 * SCALE} ry="9" fill="none" stroke="#7b86b8" strokeDasharray="4 4" opacity="0.8" />
      <g transform={`translate(${px(6.9) - 16} ${py(0.85) - 1})`}>
        <rect width="32" height="24" rx="3" fill="#e9edf2" stroke="#3a3f4b" />
        <g className="fan-blades" transform="translate(11 12)">
          {[0, 90, 180, 270].map((r) => <path key={r} d="M0 0 Q4 -3 2 -7 Q-1.5 -4.5 0 0" fill="#4a5160" transform={`rotate(${r})`} />)}
        </g>
      </g>

      {/* install routes (same paths as the 3D house): solar cable, heat pump pipes, hot water pipe */}
      {(() => {
        const solar = route("solar")!, hp = route("hp")!, power = route("power")!, water = route("water");
        const yPow = py(-0.55);
        const yRun = py(-0.25), yHp = py(0.45);
        const paths: { r: Route; d: string; pipe?: boolean }[] = [
          { r: solar, d: `M${px(4.4)} 120 L${px(5.15)} ${py(5.6)} L${px(5.15)} ${yRun} L${px(-2.2)} ${yRun} L${px(-2.2)} ${py(-1.1) - 10}` },
          { r: solar, d: `M${px(-2.2) - 7} ${py(-1.1)} L${px(-3.6) + 12.5} ${py(-1.1)}` },
          { r: hp, pipe: true, d: `M${px(6.9) - 16} ${yHp} L${px(4.4)} ${yHp} L${px(4.4)} ${py(-0.9)} L${px(2.8) + 9} ${py(-0.9)}` },
          { r: power, d: `M${px(-3.6)} ${py(-1.2) - 17} L${px(-3.6)} ${yPow} L${px(4.75)} ${yPow} L${px(4.75)} ${py(0.3)} L${px(6.9) - 16} ${py(0.3)}` },
          ...(water ? [{ r: water, pipe: true, d: `M${px(1.6) + 10.5} ${py(-1.2)} L${px(2.8) - 9} ${py(-1.2)}` }] : []),
        ];
        return (
          <g className="routes">
            {/* existing pipes and cables between the floors (reused, context only): heating with radiators, hot water, electric */}
            <g className="risers" pointerEvents="none">
              <path d={`M${px(2.8)} ${py(-0.9) - 13.5} L${px(2.8)} ${py(-0.15)} L${px(2.05)} ${py(-0.15)} L${px(2.05)} ${py(3.4)}`} />
              {[0.45, 3.25].map((y) => (
                <g key={y}>
                  <path d={`M${px(2.05)} ${py(y)} L${px(2.5)} ${py(y)}`} />
                  <rect className="radiator" x={px(2.5)} y={py(y) - 7} width={1 * SCALE} height="13" rx="2" />
                </g>
              ))}
              {f.tank && !f.combi && <path d={`M${px(1.45)} ${py(-1.75) - 21} L${px(1.45)} ${py(4.9)}`} />}
              <path d={`M${px(-3.6) - 12.5} ${py(-0.9)} L${px(-4.35)} ${py(-0.9)} L${px(-4.35)} ${py(5.1)}`} />
              <title>Existing heating, hot water and electric lines between the floors (reused)</title>
            </g>
            {paths.map((p, i) => {
              const blocked = p.r.state === "blocked";
              return (
                <g key={i}>
                  {p.pipe && <path d={p.d} className="route" stroke={p.r.color} strokeWidth="6" opacity="0.45" />}
                  <path d={p.d} className={"route" + (blocked ? " blocked" : " flowing")} stroke={blocked ? STATE_COLOR.blocked : p.r.color} />
                  <path d={p.d} className="route-hit" onClick={() => onZone?.(active === p.r.zone ? null : p.r.zone)}>
                    <title>{`${p.r.label}: ${p.r.note}`}</title>
                  </path>
                </g>
              );
            })}
            {/* isolator switches: solar DC isolator before the inverter, repair switch next to the heat pump */}
            {[
              { x: px(-1.2), y: yRun, r: solar, t: "Solar isolator switch (DC), before the inverter" },
              { x: px(5.8), y: py(0.3), r: power, t: "Heat pump repair switch, next to the outdoor unit" },
            ].map((sw) => (
              <g key={sw.t} className="switch" transform={`translate(${sw.x} ${sw.y})`} onClick={() => onZone?.(active === sw.r.zone ? null : sw.r.zone)}>
                <title>{sw.t}</title>
                <rect x="-6" y="-8" width="12" height="16" rx="2.5" />
                <circle r="3.2" />
                <line x1="-2.3" y1="2.3" x2="2.3" y2="-2.3" />
              </g>
            ))}
            {/* where the heat pump pipes go through the wall */}
            <g transform={`translate(${px(5)} ${yHp})`} onClick={() => onZone?.(active === hp.zone ? null : hp.zone)} style={{ cursor: "pointer" }}>
              <title>{routes.penetration.note}</title>
              <circle r="6.5" fill="#ffffff" stroke={STATE_COLOR[routes.penetration.state]} strokeWidth="2.5" />
              <circle r="2" fill={STATE_COLOR[routes.penetration.state]} />
            </g>
          </g>
        );
      })()}

      {/* neighbour: fence and hedge (as in 3D) */}
      <rect x={px(10.6) - 1.5} y={py(1.2)} width="3" height={1.2 * SCALE} fill="#6e5a45" />
      <rect x={px(11.4) - 14} y={py(1.6)} width="28" height={1.6 * SCALE} rx="8" fill="#2f6b45" />

      {/* customer wishes */}
      <rect x="14" y="44" width="116" height="56" rx="12" fill="#ffffff" fillOpacity="0.9" stroke="#8fb3e0" />
      <path d="M44 100 l-6 16 l18 -16 z" fill="#ffffff" fillOpacity="0.9" stroke="#8fb3e0" />
      <rect x="40" y="98" width="20" height="4" fill="#ffffff" />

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
              <rect x={262 + i * 24} y={8} width="40" height="30" rx="3" fill="#fff" opacity="0.9" />
              <image href={`/api/visits/${v!.id}/photos/${encodeURIComponent(f)}`} x={264 + i * 24} y={10} width="36" height="26" preserveAspectRatio="xMidYMid slice" />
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
