import { Zone } from "./HouseMap";
import { Routes, STATE_COLOR } from "./houseRoutes";

/** Legend of the install routes drawn in the house. A route opens its zone's checklist items. */
export default function RouteLegend({ routes, active, onZone }: { routes: Routes; active?: Zone | null; onZone?: (z: Zone | null) => void }) {
  return (
    <div className="route-legend" aria-label="Install routes: solar cable, heat pump pipes, heat pump power, hot water">
      {routes.list.map((r) => (
        <button
          key={r.key}
          className={"rl-row" + (active === r.zone ? " on" : "")}
          onClick={() => onZone?.(active === r.zone ? null : r.zone)}
          title={`${r.label}: ${r.note}`}
          aria-label={`${r.label}: ${r.note}`}
        >
          <i className="rl-line" style={{ background: r.color }} />
          <span>{r.label}</span>
          <i className="rl-dot" style={{ background: STATE_COLOR[r.state] }} />
        </button>
      ))}
    </div>
  );
}
