import { ReactNode } from "react";
import { api, Evidence, Flag, Item, ItemResult, Visit } from "./api";
import { sectionName } from "./sectionNames";
import { Zone, ZONES, zoneOfItem, zoneOfPhoto } from "./HouseMap";

type R = ItemResult & { ask?: string; hidden?: boolean };

const ANSWERABLE = new Set(["Radio", "Checkbox", "Freetext", "Image"]);

/**
 * Reonic's completion rule for a section: it can be signed once every required task is done.
 * When a checklist marks no item as required (e.g. our short test checklist), every answerable item counts.
 * The AI never signs; this only tells the consultant where a signature is now possible.
 */
export function sectionStatus(items: Item[], results: Record<string, ItemResult>) {
  const live = items.filter((i) => ANSWERABLE.has(i.type) && results[i.id] && !(results[i.id] as R).hidden);
  const marked = live.some((i) => i.required !== undefined);
  const required = marked ? live.filter((i) => i.required) : live;
  const done = required.filter((i) => results[i.id]?.status === "filled").length;
  const hasSignature = items.some((i) => i.type === "Signature");
  return { required: required.length, done, ready: required.length > 0 && done === required.length, hasSignature };
}

export function SectionBadge({ items, results }: { items: Item[]; results: Record<string, ItemResult> }) {
  const s = sectionStatus(items, results);
  if (!s.required) return null;
  return s.ready ? (
    <span className="sec-badge ready" title="Every required question is answered">
      ✓ {s.hasSignature ? "Ready for your signature" : "Complete"}
    </span>
  ) : (
    <span className="sec-badge" title="Required questions answered with evidence or confirmed by you">
      {s.done}/{s.required} required answered
    </span>
  );
}

/** Reonic-style detail panel for one zone of the house: its questions, photos, findings and open questions. */
export default function ZonePanel(props: {
  visit: Visit;
  zone: Zone;
  onClose: () => void;
  renderItem: (item: Item) => ReactNode;
  onPhoto: (file: string) => void;
  onEvidence: (e: Evidence) => void;
  photoName: (file: string) => string;
  humanize: (text: string) => string;
}) {
  const { visit: v, zone } = props;
  const results = v.result?.items ?? {};
  const z = ZONES[zone];

  const items = v.checklist.items.filter((i) => zoneOfItem(i) === zone);
  const live = items.filter((i) => ANSWERABLE.has(i.type) && results[i.id] && !(results[i.id] as R).hidden);
  const answered = live.filter((i) => results[i.id]?.status === "filled").length;
  const open = live.filter((i) => ["conflict", "needs_human", "missing"].includes(results[i.id]?.status ?? "")).length;
  const asks = live.map((i) => (results[i.id] as R).ask).filter((x): x is string => !!x && x.length > 0);

  // Sections of this zone, in checklist order.
  const sections: { key: string; title: string; items: Item[]; all: Item[] }[] = [];
  for (const it of items) {
    const key = `${it.block}|${it.segment}`;
    let s = sections.find((x) => x.key === key);
    if (!s) {
      const all = v.checklist.items.filter((i) => i.block === it.block && i.segment === it.segment);
      s = { key, title: sectionName(it.block, it.segment), items: [], all };
      sections.push(s);
    }
    if (it.type !== "Title" && it.type !== "Description") s.items.push(it);
  }

  const photos = v.photos.map((p) => p.file).filter((f) => zoneOfPhoto(v, f) === zone);
  const ids = new Set(items.map((i) => i.id));
  const photoSet = new Set(photos);
  const findings = (v.result?.flags ?? []).filter(
    (f: Flag) => (f.itemId && ids.has(f.itemId)) || f.evidence?.some((e) => e.type === "photo" && photoSet.has(e.file)),
  );

  return (
    <aside className="zone-panel" aria-label={`${z.label} details`}>
      <header className="zp-head">
        <div>
          <div className="zp-eyebrow">House zone</div>
          <h2>
            <span className="zp-icon">{z.icon}</span> {z.label}
          </h2>
        </div>
        <button className="zp-close" onClick={props.onClose} aria-label="Close zone details">
          ✕
        </button>
      </header>

      <div className="zp-stats">
        <div>
          <b>
            {answered}/{live.length}
          </b>
          <span>answered</span>
        </div>
        <div className={open ? "warn" : ""}>
          <b>{open}</b>
          <span>to review</span>
        </div>
        <div>
          <b>{photos.length}</b>
          <span>photo{photos.length === 1 ? "" : "s"}</span>
        </div>
      </div>

      <div className="zp-body">
        {!live.length && <p className="muted">This checklist has no questions for this part of the house.</p>}

        {sections.map((s, n) => (
          <section key={s.key} className="zp-section">
            <div className="zp-sec-head">
              <span className="zp-num">{n + 1}</span>
              <h3>{s.title}</h3>
              <SectionBadge items={s.all} results={results} />
            </div>
            {s.items.map((it) => (
              <div key={it.id}>{props.renderItem(it)}</div>
            ))}
          </section>
        ))}

        {photos.length > 0 && (
          <section className="zp-section">
            <div className="zp-sec-head">
              <h3>Photos</h3>
            </div>
            <div className="zp-photos">
              {photos.map((f) => (
                <button key={f} onClick={() => props.onPhoto(f)} title={props.photoName(f)}>
                  <img src={api.photoUrl(v.id, f)} alt={props.photoName(f)} loading="lazy" />
                  <span>{props.photoName(f)}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {findings.length > 0 && (
          <section className="zp-section">
            <div className="zp-sec-head">
              <h3>Findings</h3>
            </div>
            <ul className="zp-findings">
              {findings.map((f, i) => (
                <li key={i} className={f.level}>
                  <span className={`lvl ${f.level}`}>{f.level}</span> {props.humanize(f.text)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {asks.length > 0 && (
          <section className="zp-section">
            <div className="zp-sec-head">
              <h3>Ask the homeowner</h3>
              <button className="link" onClick={() => navigator.clipboard?.writeText(asks.map((a) => `• ${a}`).join("\n"))}>
                Copy all
              </button>
            </div>
            <ul className="zp-asks">
              {asks.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </aside>
  );
}
