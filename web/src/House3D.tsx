import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { houseRoutes, STATE_COLOR } from "./houseRoutes";
import RouteLegend from "./RouteLegend";
import { FRONT_WINDOWS, Zone, ZONES, zoneOfItem, zoneOfPhoto, zoneStatus } from "./HouseMap";
import { api, Visit } from "./api";

/**
 * 3D model of the visited house with every installation in place, generated from what the
 * pipeline found (roof material, meter cabinet age, boiler/tank, existing PV, wishes).
 * Drag to rotate, scroll to zoom, click an installation to fly to it and see its evidence.
 */

const STATUS_COLOR: Record<string, string> = {
  filled: "#22c58b",
  conflict: "#ffc21a",
  needs_human: "#9b8cff",
  missing: "#ff5468",
  none: "#7b86b8",
  skipped: "#7b86b8",
};
const STATUS_TEXT: Record<string, string> = {
  filled: "All clear",
  conflict: "Conflict to resolve",
  needs_human: "Needs a human check",
  missing: "Missing information",
  none: "Nothing to check",
  skipped: "Nothing to check",
};

/* ---------- what the AI found, as house facts ---------- */

interface Facts {
  asbestos: boolean;
  darkRoof: boolean;
  oldMeter: boolean;
  tank: boolean;
  combi: boolean;
  existingPv: boolean;
  battery: boolean;
  heatPump: boolean;
}

export function houseFacts(v: Visit): Facts {
  const seen = Object.values(v.triage)
    .flatMap((t) => [t.category, t.description, ...t.observations.map((o) => o.fact), ...t.risks])
    .join(" ")
    .toLowerCase();
  const answers = Object.values(v.result?.items ?? {})
    .map((r) => JSON.stringify(r.value ?? ""))
    .join(" ")
    .toLowerCase();
  const said = v.transcript.map((s) => s.text).join(" ").toLowerCase();
  const all = `${seen} ${answers}`;
  // Clause by clause, so "no wooden board" or "instead of screw-in fuses" does not count as a finding.
  const NEG = /\b(no|not|without|instead of|rather than|free of|none)\b/;
  const has = (re: RegExp, text = all) =>
    text.split(/[.;,()|\n]+/).some((c) => {
      const m = c.match(re);
      return !!m && !NEG.test(c.slice(0, m.index)); // "no wooden board" is negated, "wooden board without a cabinet" is not
    });
  // Hazards come from the verified flags (validate.ts rules + cross-check), the same source as the flags panel,
  // so the house never shows a hazard the planner can't see in the list.
  const flags = (v.result?.flags ?? []).filter((f) => f.level === "high" || f.kind === "risk").map((f) => f.text.toLowerCase());
  const flagged = (re: RegExp) => flags.some((t) => re.test(t) && !/\b(no|not|without)\s+(sign|evidence|indication)s?\s+of\b/.test(t));
  return {
    asbestos: flagged(/asbestos/),
    darkRoof: has(/anthracite|black (roof|tile)|slate/),
    oldMeter: flagged(/outdated meter cabinet|meter cabinet.*replace|wooden board|screw-in fuse/),
    combi: has(/combi/),
    tank: has(/tank|cylinder/),
    existingPv: has(/existing (pv|solar)|(pv|solar) (modules|system|panels) (is |are )?(already )?installed|already (has|have) (pv|solar)|equipped with pv/),
    battery: /battery|speicher/.test(said + answers),
    heatPump: /heat pump|wärmepumpe/.test(said + answers + seen),
  };
}

/* ---------- installations: where they sit, which checklist zone they belong to ---------- */

type Key = "roof" | "pv" | "meter" | "inverter" | "battery" | "boiler" | "tank" | "hp" | "building" | "customer";
interface Spot {
  key: Key;
  zone: Zone;
  label: string;
  icon: string;
  at: [number, number, number];
  planned?: boolean;
  /** Only labelled when zoomed in or its zone is selected (keeps the overview readable). */
  minor?: boolean;
  /** Sits on the upper house, hidden in the cutaway. */
  upper?: boolean;
}

// House: 10 m wide (x), 8 m deep (z), basement -2.6..0, two floors 0..5.6, ridge at 8.6. Street side is +z.
const W = 10, D = 8, FL = 2.8, BASE = -2.6, EAVE = 5.6, RIDGE = 8.6, OVER = 0.6;

function spots(f: Facts): Spot[] {
  const s: Spot[] = [
    { key: "roof", zone: "roof", label: "Roof", icon: "☀", at: [-2.8, 8.0, 1.2], upper: true },
    { key: "pv", zone: "roof", label: "Planned solar (PV)", icon: "▦", at: [1.8, 7.4, 2.4], planned: true, upper: true },
    { key: "meter", zone: "meter", label: f.oldMeter ? "Meter · wooden board" : "Meter cabinet", icon: "⚡", at: [-3.8, -0.2, -3.7] },
    { key: "inverter", zone: "meter", label: "Inverter", icon: "∿", at: [-2.0, -1.8, -3.7], planned: true, minor: true },
    { key: "boiler", zone: "heating", label: f.combi ? "Combi boiler" : "Boiler", icon: "🔥", at: [2.8, -0.6, -3.6] },
    { key: "hp", zone: "hp", label: "Heat pump spot", icon: "❄", at: [6.9, 1.3, 0.8], planned: true },
    { key: "building", zone: "building", label: "Access & scaffold", icon: "🏗", at: [-6.0, 3.2, 3.6] },
    { key: "customer", zone: "customer", label: "Customer wishes", icon: "💬", at: [0.6, 1.4, 4.7] },
  ];
  if (f.tank && !f.combi) s.push({ key: "tank", zone: "heating", label: "Hot water tank", icon: "◍", at: [1.6, -0.4, -3.2], minor: true });
  if (f.battery) s.push({ key: "battery", zone: "meter", label: "Home battery", icon: "▮", at: [-0.9, -1.2, -3.4], planned: true, minor: true });
  return s;
}

/* ---------- roof material: clear until chosen, then drawn as that material ---------- */

export type RoofKind = "clear" | "beaver" | "flat" | "hollow" | "frankfurt" | "other";

export function roofKindOf(option?: unknown): RoofKind {
  const o = String(option ?? "").toLowerCase();
  if (!o) return "clear";
  if (/beaver|biber/.test(o)) return "beaver";
  if (/flat|flach/.test(o)) return "flat";
  if (/hollow|hohl/.test(o)) return "hollow";
  if (/frankfurt/.test(o)) return "frankfurt";
  return "other";
}

const ROOF_LOOK: Record<RoofKind, { swatch: string; name: string }> = {
  clear: { swatch: "transparent", name: "not chosen" },
  beaver: { swatch: "#a9472a", name: "beaver tail" },
  flat: { swatch: "#50555e", name: "flat tile" },
  hollow: { swatch: "#c0602f", name: "hollow pan" },
  frankfurt: { swatch: "#8a3a2b", name: "Frankfurt pan" },
  other: { swatch: "#a8afb2", name: "other / fibre cement" },
};

/** A small tiled canvas texture per roof covering: rows run along the eaves, corrugation down the slope. */
function roofTexture(kind: RoofKind): THREE.Texture | null {
  if (kind === "clear") return null;
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  g.fillStyle = ROOF_LOOK[kind].swatch;
  g.fillRect(0, 0, 256, 256);
  const shade = (a: number) => `rgba(0,0,0,${a})`;
  const light = (a: number) => `rgba(255,255,255,${a})`;
  if (kind === "other") {
    for (let x = 0; x < 256; x += 16) {
      const gr = g.createLinearGradient(x, 0, x + 16, 0);
      gr.addColorStop(0, shade(0.18)); gr.addColorStop(0.5, light(0.22)); gr.addColorStop(1, shade(0.18));
      g.fillStyle = gr;
      g.fillRect(x, 0, 16, 256);
    }
  } else if (kind === "beaver") {
    for (let row = 0; row < 8; row++)
      for (let i = -1; i < 9; i++) {
        const x = i * 32 + (row % 2 ? 16 : 0), y = row * 32;
        g.beginPath();
        g.moveTo(x + 2, y); g.lineTo(x + 2, y + 20); g.arc(x + 16, y + 20, 14, Math.PI, 0, true); g.lineTo(x + 30, y);
        g.fillStyle = light(0.06 + ((i + row) % 3) * 0.04); g.fill();
        g.strokeStyle = shade(0.35); g.lineWidth = 2; g.stroke();
      }
  } else if (kind === "flat") {
    for (let row = 0; row < 8; row++) {
      g.fillStyle = shade(0.35); g.fillRect(0, row * 32 + 29, 256, 3);
      for (let i = 0; i < 5; i++) { g.fillStyle = shade(0.25); g.fillRect(i * 64 + (row % 2 ? 32 : 0), row * 32, 2, 32); }
    }
  } else {
    // hollow pan / Frankfurt pan: waves across, rows down
    const waves = kind === "frankfurt" ? 2 : 1;
    for (let x = 0; x < 256; x += 32 / waves) {
      const gr = g.createLinearGradient(x, 0, x + 32 / waves, 0);
      gr.addColorStop(0, shade(0.3)); gr.addColorStop(0.35, light(0.2)); gr.addColorStop(1, shade(0.3));
      g.fillStyle = gr;
      g.fillRect(x, 0, 32 / waves, 256);
    }
    for (let y = 0; y < 256; y += 32) { g.fillStyle = shade(0.4); g.fillRect(0, y + 28, 256, 4); }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(W / 2, 3);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * ClearRoof: with X-ray on the roof is glass like the walls, so the house shows through it. Unanswered it is
 * the walls' frosted glass; once the covering is known it is glass tinted with that covering's tiles.
 * X-ray off makes it solid, like the walls.
 */
function roofMaterial(kind: RoofKind, xray = true): THREE.MeshStandardMaterial {
  if (kind === "clear")
    return mat(xray ? "#eef7ff" : "#efe6d3", { transparent: true, opacity: xray ? 0.08 : 0.96, depthWrite: !xray, side: THREE.DoubleSide });
  return new THREE.MeshStandardMaterial({
    map: roofTexture(kind),
    side: THREE.DoubleSide,
    roughness: 0.85,
    transparent: xray,
    opacity: xray ? 0.18 : 1,
    depthWrite: !xray,
  });
}

/* ---------- scene building ---------- */

const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...extra });

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

function outline(mesh: THREE.Mesh, color = "#ffffff", opacity = 0.35) {
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
  e.position.copy(mesh.position);
  e.rotation.copy(mesh.rotation);
  return e;
}

interface Built {
  scene: THREE.Scene;
  walls: THREE.Material[];
  pickables: THREE.Object3D[];
  glow: { mat: THREE.MeshStandardMaterial; zone: Zone }[];
  ring: THREE.MeshBasicMaterial;
  roofPlanes: THREE.Mesh[];
  roofLines: THREE.LineSegments[];
  pvMat: THREE.MeshStandardMaterial;
  flows: { curve: THREE.CatmullRomCurve3; dots: THREE.Mesh[]; speed: number }[];
  /** Ring where the heat pump pipes go through the wall; its colour follows the checklist. */
  penetration: THREE.MeshBasicMaterial;
  upper: THREE.Group;
}

function buildScene(f: Facts, status: Record<Zone, string>, list: Spot[]): Built {
  const scene = new THREE.Scene();
  const walls: THREE.Material[] = [];
  const pickables: THREE.Object3D[] = [];
  const glow: Built["glow"] = [];
  const roofPlanes: THREE.Mesh[] = [];
  const roofLines: THREE.LineSegments[] = [];
  const flows: Built["flows"] = [];
  // Everything above the basement ceiling: lifted away for the cutaway view.
  const upper = new THREE.Group();
  scene.add(upper);

  scene.add(new THREE.HemisphereLight("#cfd8ff", "#1b2a1f", 1.1));
  const sun = new THREE.DirectionalLight("#fff1d6", 2.2);
  sun.position.set(14, 22, 16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20 });
  scene.add(sun);

  // Ground with a hole where the basement is, so the basement stays visible.
  const g = new THREE.Shape();
  g.moveTo(-30, -30); g.lineTo(30, -30); g.lineTo(30, 30); g.lineTo(-30, 30); g.lineTo(-30, -30);
  const hole = new THREE.Path();
  hole.moveTo(-W / 2, -D / 2); hole.lineTo(-W / 2, D / 2); hole.lineTo(W / 2, D / 2); hole.lineTo(W / 2, -D / 2); hole.lineTo(-W / 2, -D / 2);
  g.holes.push(hole);
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(g), mat("#24553f", { side: THREE.DoubleSide, transparent: true, opacity: 0.92 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  // driveway + garden path
  const drive = box(3.2, 0.04, 9, mat("#8a8f99"), -W / 2 - 2.4, 0.02, 3.5);
  scene.add(drive);
  const grid = new THREE.GridHelper(60, 60, "#3c7a5d", "#2e664c");
  grid.position.y = 0.01;
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.25;
  scene.add(grid);

  // Basement: soil-coloured shell, see-through.
  const soil = mat("#4a3b30", { transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
  const bWalls = new THREE.Mesh(new THREE.BoxGeometry(W, -BASE, D), soil);
  bWalls.position.set(0, BASE / 2, 0);
  scene.add(bWalls, outline(bWalls, "#c7a27a", 0.5));
  scene.add(box(W, 0.2, D, mat("#5d5148"), 0, BASE, 0));

  // Two floors: walls are glass-like ("X-ray") so the installations inside show.
  const wallMat = mat("#efe6d3", { transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });
  walls.push(wallMat);
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, EAVE, D), wallMat);
  body.position.set(0, EAVE / 2, 0);
  upper.add(body, outline(body, "#ffffff", 0.55));
  for (const y of [0, FL]) upper.add(box(W - 0.1, 0.18, D - 0.1, mat("#d9cdb6", { transparent: true, opacity: 0.45, depthWrite: false }), 0, y, 0));
  // Windows on every side (the street side matches the 2D front view), door in the middle of the street side.
  const glass = mat("#9cc4ff", { transparent: true, opacity: 0.55, emissive: "#29407a", emissiveIntensity: 0.4 });
  const frame = mat("#ffffff");
  const sill = mat("#c9ccd2");
  /** One window facing out of the wall: frame, glass, glazing bars and a sill. yaw turns it to its wall. */
  const addWindow = (x: number, y: number, z: number, yaw: number, w: number, h: number) => {
    const g = new THREE.Group();
    g.add(box(w + 0.16, h + 0.16, 0.06, frame, 0, 0, 0.02));
    g.add(box(w, h, 0.08, glass, 0, 0, 0.05));
    g.add(box(0.06, h, 0.1, frame, 0, 0, 0.07));
    g.add(box(w, 0.06, 0.1, frame, 0, h * 0.18, 0.07));
    g.add(box(w + 0.3, 0.08, 0.22, sill, 0, -h / 2 - 0.1, 0.1));
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    upper.add(g);
  };
  for (const [x, y, w, h] of FRONT_WINDOWS) addWindow(x, y, D / 2, 0, w, h); // street side
  for (const y of [1.5, 4.2]) {
    for (const x of [-3, 3]) addWindow(x, y, -D / 2, Math.PI, 1.3, 1.2); // garden side: 2 per floor
    addWindow(W / 2, y, 0, Math.PI / 2, 1.1, 1.2); // gable ends: 1 per floor
    addWindow(-W / 2, y, 0, -Math.PI / 2, 1.1, 1.2);
  }
  upper.add(box(1.1, 2.1, 0.1, mat("#6b4a2f"), 0, 1.05, D / 2 + 0.03));

  // Gable roof (ridge along x). Starts clear; its material is set from the checklist answer.
  const slopeLen = Math.hypot(D / 2 + OVER, RIDGE - EAVE);
  const angle = Math.atan2(RIDGE - EAVE, D / 2 + OVER);
  for (const side of [1, -1]) {
    const plane = new THREE.Mesh(new THREE.BoxGeometry(W + 2 * OVER, 0.16, slopeLen), roofMaterial("clear"));
    plane.position.set(0, (EAVE + RIDGE) / 2 - 0.1, (side * (D / 2 + OVER)) / 2);
    plane.rotation.x = side * angle;
    plane.castShadow = true;
    plane.userData.spot = "roof";
    pickables.push(plane);
    const line = outline(plane, "#bfe6ff", 0.8);
    roofPlanes.push(plane);
    roofLines.push(line);
    upper.add(plane, line);
  }
  // gable triangles
  const tri = new THREE.Shape();
  tri.moveTo(-D / 2, 0); tri.lineTo(D / 2, 0); tri.lineTo(0, RIDGE - EAVE); tri.lineTo(-D / 2, 0);
  for (const x of [-W / 2, W / 2]) {
    const gab = new THREE.Mesh(new THREE.ShapeGeometry(tri), wallMat);
    gab.rotation.y = Math.PI / 2;
    gab.position.set(x, EAVE, 0);
    upper.add(gab, outline(gab as unknown as THREE.Mesh, "#ffffff", 0.45));
  }
  // chimney
  upper.add(box(0.7, 2.2, 0.7, mat("#8a4b3a"), -2.8, RIDGE - 0.2, -1));

  // Solar panels on the street-facing (+z) slope; red and ghosted when asbestos blocks them.
  const pvMat = mat("#14214f", { metalness: 0.4, roughness: 0.3, transparent: true, opacity: 0.95, emissive: "#2b4bd6", emissiveIntensity: 0.25 });
  const pv = new THREE.Group();
  for (let c = 0; c < 6; c++)
    for (let r = 0; r < 2; r++) {
      const p = box(1.05, 0.05, 1.7, pvMat, -2.6 + c * 1.15, 0, -0.95 + r * 1.85);
      p.userData.spot = "pv";
      pickables.push(p);
      pv.add(p, outline(p, "#9fb4ff", 0.5));
    }
  pv.position.set(1.0, (EAVE + RIDGE) / 2 + 0.05, (D / 2 + OVER) / 2);
  pv.rotation.x = angle;
  upper.add(pv);
  if (f.existingPv) {
    // existing small array on the garage roof
    upper.add(box(4, 2.6, 5.5, mat("#d8d2c4"), -W / 2 - 2.4, 1.3, -2));
    for (let c = 0; c < 3; c++) upper.add(box(1.0, 0.05, 1.6, mat("#1b2440", { metalness: 0.4 }), -W / 2 - 3.6 + c * 1.15, 2.66, -2));
  }

  // Installations (their status colour glows on them)
  const glowMat = (spot: Key, base: string) => {
    const s = list.find((x) => x.key === spot);
    const zone = s?.zone ?? "customer";
    const m = mat(base, { emissive: new THREE.Color(STATUS_COLOR[status[zone]] ?? STATUS_COLOR.none), emissiveIntensity: 0.35, transparent: !!s?.planned, opacity: s?.planned ? 0.9 : 1 });
    glow.push({ mat: m, zone });
    return m;
  };
  const add = (key: Key, mesh: THREE.Mesh) => {
    mesh.userData.spot = key;
    pickables.push(mesh);
    scene.add(mesh, outline(mesh, "#ffffff", 0.6));
    return mesh;
  };

  add("meter", box(0.9, 1.2, 0.22, glowMat("meter", f.oldMeter ? "#8b5a2b" : "#c9ccd2"), -3.6, -1.2, -D / 2 + 0.2));
  if (f.oldMeter) for (let i = 0; i < 6; i++) scene.add(box(0.1, 0.1, 0.08, mat("#e8e0cf"), -3.95 + i * 0.14, -0.75, -D / 2 + 0.34));
  add("inverter", box(0.5, 0.7, 0.18, glowMat("inverter", "#e8ecf3"), -2.2, -1.1, -D / 2 + 0.2));
  if (f.battery) add("battery", box(0.65, 1.1, 0.4, glowMat("battery", "#f4f6fb"), -0.9, -1.95, -D / 2 + 0.35));
  add("boiler", box(0.65, 0.95, 0.45, glowMat("boiler", "#f1f1ee"), 2.8, -0.9, -D / 2 + 0.3));
  if (f.tank && !f.combi) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.5, 28), glowMat("tank", "#e4e8ee"));
    tank.position.set(1.6, -1.75, -D / 2 + 0.55);
    tank.castShadow = true;
    add("tank", tank);
  }
  // heat pump outside the east wall, with its clearance ring
  const hp = add("hp", box(1.15, 0.85, 0.45, glowMat("hp", "#e9edf2"), 6.9, 0.45, 0.8));
  const fan = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.04, 8, 32), mat("#4a5160"));
  fan.position.set(6.6, 0.45, 1.04);
  scene.add(fan);
  hp.userData.fan = fan;
  const ringMat = new THREE.MeshBasicMaterial({ color: STATUS_COLOR[status.hp] ?? "#7b86b8", transparent: true, opacity: 0.6, side: THREE.DoubleSide });
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.9, 3.0, 64), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(6.9, 0.03, 0.8);
  scene.add(ring);
  // neighbour fence + hedge to make the distance meaningful
  scene.add(box(0.1, 1.2, 14, mat("#6e5a45"), 10.6, 0.6, 0), box(1.0, 1.6, 12, mat("#2f6b45"), 11.4, 0.8, 0));
  // scaffold on the street-west corner
  const scaffold = new THREE.Group();
  for (const x of [-W / 2 - 0.9, -W / 2 - 0.2]) for (const z of [D / 2 - 0.5, D / 2 + 0.8]) scaffold.add(box(0.06, EAVE + 0.8, 0.06, mat("#c9ced8"), x, (EAVE + 0.8) / 2, z));
  for (let y = 1; y < EAVE + 0.6; y += 1.4) scaffold.add(box(0.9, 0.05, 1.5, mat("#b9824e"), -W / 2 - 0.55, y, D / 2 + 0.15));
  upper.add(scaffold);

  // Energy flows: roof -> inverter -> meter; heat pump -> boiler room.
  const flow = (pts: [number, number, number][], color: string, speed: number) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.06, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6 }));
    scene.add(tube);
    const dots = Array.from({ length: 7 }, () => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), new THREE.MeshBasicMaterial({ color }));
      scene.add(d);
      return d;
    });
    flows.push({ curve, dots, speed });
  };
  if (!f.asbestos) flow([[4.2, EAVE + 0.4, D / 2 + 0.3], [W / 2 + 0.15, EAVE, D / 2 - 0.4], [W / 2 + 0.15, 0.2, -1], [W / 2 - 0.3, -0.6, -D / 2 + 0.6], [-2.2, -0.8, -D / 2 + 0.35]], "#ffc53d", 0.12);
  flow([[-2.2, -1.3, -D / 2 + 0.3], [-3.0, -1.5, -D / 2 + 0.3], [-3.6, -1.3, -D / 2 + 0.3]], "#ffc53d", 0.25);
  flow([[6.9, 0.45, 0.5], [W / 2 + 0.2, 0.2, -1.5], [W / 2 - 0.3, -0.5, -D / 2 + 0.6], [2.8, -0.9, -D / 2 + 0.55]], "#5ad1ff", 0.1);
  // heat pump power: meter cabinet -> along the basement ceiling -> through the east wall -> repair switch -> outdoor unit
  flow([[-3.6, -0.6, -D / 2 + 0.3], [-3.0, -0.35, -D / 2 + 0.35], [W / 2 - 0.4, -0.35, -D / 2 + 0.4], [W / 2 - 0.4, -0.25, -1.7], [W / 2 + 0.25, 0.25, -1.3], [6.0, 0.85, 0.8], [6.4, 0.5, 0.75]], "#c084fc", 0.1);
  // isolator switches: solar DC isolator before the inverter, repair switch on a post next to the heat pump
  const isolator = (x: number, y: number, z: number, rotY = 0) => {
    const g = new THREE.Group();
    g.add(box(0.22, 0.3, 0.1, mat("#ffffff"), 0, 0, 0));
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 16), mat("#ef4444"));
    knob.rotation.x = Math.PI / 2;
    knob.position.set(0, 0, 0.07);
    g.add(knob, box(0.03, 0.12, 0.02, mat("#fde047"), 0, 0, 0.1));
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    scene.add(g);
  };
  isolator(-1.6, -1.0, -D / 2 + 0.14);
  scene.add(box(0.08, 0.85, 0.08, mat("#8a8f99"), 6.0, 0.42, 0.8));
  isolator(6.0, 0.95, 0.86);
  // existing lines between the floors (reused, context only): heating riser with radiators, hot water, electric
  const riserMat = new THREE.MeshBasicMaterial({ color: "#9ca3af", transparent: true, opacity: 0.5 });
  const riser = (x: number, y0: number, y1: number, z: number) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, y1 - y0, 8), riserMat);
    m.position.set(x, (y0 + y1) / 2, z);
    upper.add(m);
  };
  riser(2.05, -0.9, FL + 0.6, -D / 2 + 0.3);
  if (f.tank && !f.combi) riser(1.45, -1.0, FL + 2.1, -D / 2 + 0.3);
  riser(-4.35, -0.9, FL + 2.3, -D / 2 + 0.3);
  for (const y of [0.45, FL + 0.45]) upper.add(box(1.0, 0.5, 0.08, new THREE.MeshStandardMaterial({ color: "#f5f6f8", transparent: true, opacity: 0.8 }), 3.0, y, -D / 2 + 0.2));
  // hot water: boiler -> tank
  if (f.tank && !f.combi) flow([[2.45, -1.0, -D / 2 + 0.55], [2.1, -1.4, -D / 2 + 0.6], [1.98, -1.7, -D / 2 + 0.6]], "#ff8a5c", 0.2);
  // wall penetration of the heat pump pipes on the east wall
  const penetration = new THREE.MeshBasicMaterial({ color: "#7b86b8" });
  const pen = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 10, 32), penetration);
  pen.rotation.y = Math.PI / 2;
  pen.position.set(W / 2 + 0.03, 0.2, -1.5);
  pen.userData.spot = "hp";
  pickables.push(pen);
  scene.add(pen);

  return { scene, walls, pickables, glow, ring: ringMat, roofPlanes, roofLines, pvMat, flows, upper, penetration };
}

/* ---------- camera presets ---------- */

const VIEWS: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
  home: { pos: [17, 13, 19], target: [0, 2, 0] },
  front: { pos: [0, 4, 24], target: [0, 3, 0] },
  top: { pos: [0.01, 30, 6], target: [0, 0, 0] },
  basement: { pos: [7, 8, 11], target: [0, -1.6, -1.5] },
};

export default function House3D(props: {
  visit: Visit;
  active?: Zone | null;
  onZone?: (z: Zone | null) => void;
  onPhoto?: (f: string) => void;
  /** Answer a checklist item (same as clicking its chip in the checklist). */
  onSetItem?: (itemId: string, value: unknown) => void;
}) {
  const { visit: v, active, onZone, onPhoto, onSetItem } = props;
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<Record<string, HTMLButtonElement | null>>({});
  const fly = useRef<(view: { pos: [number, number, number]; target: [number, number, number] }) => void>(() => {});
  const wallsRef = useRef<THREE.Material[]>([]);
  const cutRef = useRef(false);
  const activeRef = useRef<Zone | null>(null);
  activeRef.current = active ?? null;
  const [cut, setCut] = useState(false);
  cutRef.current = cut;
  const [xray, setXray] = useState(true);
  const [hint, setHint] = useState(true);
  // keep the latest callback without rebuilding the scene
  const onZoneRef = useRef(onZone);
  onZoneRef.current = onZone;

  const facts = useMemo(() => houseFacts(v), [v]);
  const items = v.checklist.items;
  const results = v.result?.items ?? {};
  const status = useMemo(() => {
    const s = {} as Record<Zone, string>;
    for (const z of Object.keys(ZONES) as Zone[]) s[z] = v.result ? zoneStatus(items, results, z).status : "none";
    return s;
  }, [v, items, results]);
  const open = useMemo(() => {
    const s = {} as Record<Zone, number>;
    for (const z of Object.keys(ZONES) as Zone[]) s[z] = v.result ? zoneStatus(items, results, z).open : 0;
    return s;
  }, [v, items, results]);
  const list = useMemo(() => spots(facts), [facts]);
  const routes = useMemo(() => houseRoutes(v, facts), [v, facts]);
  const routesRef = useRef(routes);
  routesRef.current = routes;
  // Rebuild only when the house itself changes. Status colours and the roof update in place.
  const sceneKey = JSON.stringify(facts);
  const statusRef = useRef(status);
  statusRef.current = status;

  const roofItem = useMemo(() => items.find((i) => i.type === "Radio" && /roof (tile|covering|type)|dacheindeckung|ziegel/i.test(`${i.id} ${i.label}`)), [items]);
  const roofResult = roofItem ? results[roofItem.id] : undefined;
  const human = roofItem ? v.overrides[roofItem.id]?.value : undefined;
  const chosen = human ?? (roofResult?.status === "filled" ? roofResult.value : undefined);
  const aiGuess = human === undefined && roofResult?.value ? String(roofResult.value) : null;
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => setPick(null), [human]); // the saved answer has caught up with the click
  const roofKind = roofKindOf(pick ?? chosen);
  const pvBlocked = facts.asbestos && (roofKind === "clear" || roofKind === "other");
  const busy = v.status === "running";
  const builtRef = useRef<Built | null>(null);
  const camRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.prepend(renderer.domElement);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    if (camRef.current) {
      // a rebuild keeps the view where the user left it
      camera.position.copy(camRef.current.pos);
      controls.target.copy(camRef.current.target);
    } else {
      camera.position.set(...VIEWS.home.pos);
      controls.target.set(...VIEWS.home.target);
    }
    controls.enableDamping = true;
    controls.minDistance = 6;
    controls.maxDistance = 48;
    controls.maxPolarAngle = Math.PI * 0.62; // a little below ground, to look into the basement
    controls.autoRotate = !camRef.current;
    controls.autoRotateSpeed = 0.6;
    controls.addEventListener("start", () => {
      controls.autoRotate = false;
      setHint(false);
    });

    const built = buildScene(facts, status, list);
    wallsRef.current = built.walls;
    builtRef.current = built;
    const { scene, pickables, glow, ring, flows, upper, penetration } = built;

    // camera flights
    let flight: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; t0: number } | null = null;
    fly.current = (view) => {
      controls.autoRotate = false;
      flight = { from: camera.position.clone(), to: new THREE.Vector3(...view.pos), tFrom: controls.target.clone(), tTo: new THREE.Vector3(...view.target), t0: performance.now() };
    };

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // click an installation
    const ray = new THREE.Raycaster();
    const isUpper = (o: THREE.Object3D) => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === upper) return true;
      return false;
    };
    let down = { x: 0, y: 0 };
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return; // that was a drag
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObjects(pickables.filter((o) => !(cutRef.current && isUpper(o))), false)[0];
      const spot = list.find((s) => s.key === hit?.object.userData.spot);
      if (spot) onZoneRef.current?.(spot.zone);
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointerup", onUp);

    const v3 = new THREE.Vector3();
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (flight) {
        const k = Math.min(1, (now - flight.t0) / 900);
        const e = 1 - Math.pow(1 - k, 3);
        camera.position.lerpVectors(flight.from, flight.to, e);
        controls.target.lerpVectors(flight.tFrom, flight.tTo, e);
        if (k >= 1) flight = null;
      }
      controls.update();
      // cutaway: the upper house floats up and fades out
      const lift = cutRef.current ? 1 : 0;
      upper.userData.k = (upper.userData.k ?? 0) + (lift - (upper.userData.k ?? 0)) * 0.12;
      const k = upper.userData.k as number;
      upper.position.y = k * 9;
      upper.visible = k < 0.45; // gone halfway through the lift
      const s = (Math.sin(now / 320) + 1) / 2;
      // status colours come from the latest result, without a rebuild
      for (const gl of glow) {
        const st = statusRef.current[gl.zone] ?? "none";
        gl.mat.emissive.set(STATUS_COLOR[st] ?? STATUS_COLOR.none);
        gl.mat.emissiveIntensity = st !== "filled" && st !== "none" ? 0.25 + 0.65 * s : 0.3;
      }
      ring.color.set(STATUS_COLOR[statusRef.current.hp] ?? STATUS_COLOR.none);
      penetration.color.set(STATE_COLOR[routesRef.current.penetration.state] ?? STATE_COLOR.none);
      camRef.current = { pos: camera.position.clone(), target: controls.target.clone() };
      for (const fl of flows) fl.dots.forEach((d, i) => d.position.copy(fl.curve.getPointAt(((now / 1000) * fl.speed + i / fl.dots.length) % 1)));
      const hp = pickables.find((o) => o.userData.fan)?.userData.fan as THREE.Object3D | undefined;
      if (hp) hp.rotation.z = now / 200;
      renderer.render(scene, camera);
      // pin the HTML labels to their 3D spots
      const w = el.clientWidth, h = el.clientHeight;
      for (const sp of list) {
        const lab = labels.current[sp.key];
        if (!lab) continue;
        v3.set(...sp.at).project(camera);
        const dist = camera.position.distanceTo(controls.target);
        const hidden = v3.z > 1 || (sp.upper && k > 0.5) || (sp.minor && dist > 17 && activeRef.current !== sp.zone);
        lab.style.transform = `translate(-50%, -50%) translate(${((v3.x + 1) / 2) * w}px, ${((1 - v3.y) / 2) * h}px)`;
        lab.style.opacity = hidden ? "0" : "1";
        lab.style.pointerEvents = hidden ? "none" : "auto";
        lab.style.zIndex = String(Math.round((1 - v3.z) * 1000));
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      builtRef.current = null;
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointerup", onUp);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []).forEach((x) => x.dispose());
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey]);

  // Roof: glass like the walls (tinted with the covering once chosen). PV turns red when asbestos blocks it.
  useEffect(() => {
    const b = builtRef.current;
    if (!b) return;
    for (const p of b.roofPlanes) {
      const old = p.material as THREE.MeshStandardMaterial;
      p.material = roofMaterial(roofKind, xray);
      old.map?.dispose();
      old.dispose();
    }
    const edge = roofKind === "clear" ? "#ffffff" : roofKind === "other" && facts.asbestos ? "#ff8a8a" : "#ffd6c4";
    for (const l of b.roofLines) {
      (l.material as THREE.LineBasicMaterial).color.set(edge);
      (l.material as THREE.LineBasicMaterial).opacity = roofKind === "clear" ? 0.7 : 0.6; // near-invisible glass: the edges carry the shape
    }
    b.pvMat.color.set(pvBlocked ? "#ff5468" : "#14214f");
    b.pvMat.emissive.set(pvBlocked ? "#ff5468" : "#2b4bd6");
    b.pvMat.opacity = pvBlocked ? 0.45 : 0.95;
  }, [roofKind, pvBlocked, facts.asbestos, sceneKey, xray]);

  // X-ray toggle: walls see-through or solid
  useEffect(() => {
    for (const m of wallsRef.current) {
      (m as THREE.MeshStandardMaterial).opacity = xray ? 0.2 : 0.96;
      m.depthWrite = !xray;
      m.needsUpdate = true;
    }
  }, [xray, sceneKey]);

  // fly to the selected zone; basement installations open the cutaway
  useEffect(() => {
    if (!active) return;
    const sp = list.find((s) => s.zone === active);
    if (!sp) return;
    const [x, y, z] = sp.at;
    const below = y < 0;
    setCut(below);
    const pos: [number, number, number] = below ? [x + 4, y + 7.5, z + 10] : [x * 1.3 + 6, y + 5, z + 12];
    fly.current({ pos, target: [x, y, z] });
  }, [active, list]);

  const photosOf = (z: Zone) => v.photos.map((p) => p.file).filter((f) => zoneOfPhoto(v, f) === z);
  const flagsOf = (z: Zone) =>
    (v.result?.flags ?? []).filter((fl) => {
      const it = fl.itemId ? items.find((i) => i.id === fl.itemId) : undefined;
      return it ? zoneOfItem(it) === z : false;
    });

  return (
    <div className="h3d" ref={host}>
      {list.map((sp) => {
        const st = status[sp.zone];
        return (
          <button
            key={sp.key}
            ref={(n) => { labels.current[sp.key] = n; }}
            className={"h3d-label" + (active === sp.zone ? " on" : "") + (sp.planned ? " planned" : "") + (st !== "filled" && st !== "none" ? " alert" : "")}
            style={{ borderColor: STATUS_COLOR[st] }}
            onClick={() => onZone?.(active === sp.zone ? null : sp.zone)}
          >
            <span className="ic" style={{ background: STATUS_COLOR[st] }}>{sp.icon}</span>
            {sp.key === "roof" ? (roofKind === "clear" ? "Roof · choose material" : `Roof · ${ROOF_LOOK[roofKind].name}`) : sp.key === "pv" && pvBlocked ? "Solar (PV) blocked by asbestos" : sp.label}
            {open[sp.zone] > 0 && (sp.key === list.find((x) => x.zone === sp.zone)?.key) && <b className="cnt" style={{ background: STATUS_COLOR[st] }}>{open[sp.zone]}</b>}
            {/* The zone's real photos, like in the 2D view (on the zone's main label only). */}
            {sp.key === list.find((x) => x.zone === sp.zone)?.key && photosOf(sp.zone).length > 0 && (
              <span className="h3d-thumbs">
                {photosOf(sp.zone).slice(0, 3).map((f) => (
                  <span
                    key={f}
                    role="button"
                    tabIndex={0}
                    className="h3d-thumb"
                    title="Open photo"
                    onClick={(e) => (e.stopPropagation(), onPhoto?.(f))}
                    onKeyDown={(e) => e.key === "Enter" && (e.stopPropagation(), onPhoto?.(f))}
                  >
                    <img src={api.photoUrl(v.id, f)} alt="" loading="lazy" />
                  </span>
                ))}
                {photosOf(sp.zone).length > 3 && <span className="h3d-more">+{photosOf(sp.zone).length - 3}</span>}
              </span>
            )}
          </button>
        );
      })}

      <div className="h3d-tools">
        <button onClick={() => (onZone?.(null), setCut(false), fly.current(VIEWS.home))}>⟲ Reset</button>
        <button onClick={() => (setCut(false), fly.current(VIEWS.front))}>Front</button>
        <button onClick={() => (setCut(false), fly.current(VIEWS.top))}>Top</button>
        <button className={cut ? "on" : ""} onClick={() => (setCut(true), fly.current(VIEWS.basement))}>Basement</button>
        <button className={xray ? "on" : ""} onClick={() => setXray((x) => !x)}>◌ X-ray</button>
      </div>
      <RouteLegend routes={routes} active={active} onZone={onZone} />
      {hint && <div className="h3d-hint">Drag to rotate · scroll to zoom · click an installation</div>}

      {active && (
        <div className="h3d-pop">
          <div className="row between">
            <b>{ZONES[active].icon} {ZONES[active].label}</b>
            <button className="link light" onClick={() => onZone?.(null)}>✕</button>
          </div>
          <div className="h3d-st" style={{ color: STATUS_COLOR[status[active]] }}>
            ● {STATUS_TEXT[status[active]]}{open[active] ? ` · ${open[active]} open` : ""}
          </div>
          {active === "roof" && roofItem && (
            <div className="h3d-roof">
              <div className="h3d-roof-q">{busy ? <span className="h3d-saving">Saving · the checklist is updating…</span> : null}{roofItem.label}{aiGuess && roofKind === "clear" ? <span> · AI suggests <b>{aiGuess}</b>, please confirm</span> : null}</div>
              <div className="h3d-chips">
                {roofItem.options.map((o) => {
                  const k = roofKindOf(o);
                  const on = String(pick ?? chosen ?? "") === o;
                  return (
                    <button
                      key={o}
                      className={"h3d-chip" + (on ? " on" : "") + (aiGuess === o && !on ? " ai" : "")}
                      disabled={busy}
                      onClick={() => {
                        if (busy) return;
                        setPick(o);
                        onSetItem?.(roofItem.id, o);
                      }}
                    >
                      <i style={{ background: ROOF_LOOK[k].swatch }} />
                      {o}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {flagsOf(active).slice(0, 2).map((fl, i) => (
            <p key={i} className="h3d-flag">⚠ {fl.text}</p>
          ))}
          {photosOf(active).length > 0 && (
            <div className="h3d-photos">
              {photosOf(active).slice(0, 4).map((f) => (
                <button key={f} onClick={() => onPhoto?.(f)} title="Open photo ⇆ F13 technical drawing">
                  <img src={api.photoUrl(v.id, f)} alt="" />
                  <span>⇆</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
