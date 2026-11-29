import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, DrawingInfo } from "./api";

/** Polls the F13 drawing of a photo until it is ready. */
export function useDrawing(visitId: string, file: string, enabled: boolean) {
  const [d, setD] = useState<DrawingInfo | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    setD(null);
    const tick = async (retry: boolean) => {
      try {
        const r = await api.drawing(visitId, file, retry);
        if (stop) return;
        setD(r);
        if (r.status === "pending") timer = setTimeout(() => tick(false), 2000);
      } catch (e) {
        if (!stop) setD({ status: "error", error: (e as Error).message });
      }
    };
    tick(nonce > 0);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [visitId, file, enabled, nonce]);
  return { d, retry: () => setNonce((n) => n + 1) };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * F13's SVG as DOM nodes, without innerHTML: parsed as XML, then everything that could run code is
 * removed (scripts, foreign HTML, event handlers, javascript: links). The server cleans it too (f13.ts);
 * this is the second layer, in the browser.
 */
const BLOCKED_TAGS = new Set(["script", "foreignobject", "iframe", "object", "embed", "style", "animate", "set", "animatemotion", "animatetransform", "handler", "listener"]);
function safeSvg(markup: string): SVGSVGElement | null {
  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || doc.getElementsByTagName("parsererror").length) return null;
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (BLOCKED_TAGS.has(el.localName.toLowerCase())) {
      el.remove();
      continue;
    }
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      const value = a.value.trim().toLowerCase();
      const isLink = name === "href" || name === "xlink:href" || name === "src";
      if (name.startsWith("on") || (isLink && !value.startsWith("#") && !value.startsWith("data:image/")) || /javascript:|expression\(/.test(value)) el.removeAttribute(a.name);
    }
  }
  for (const a of Array.from(root.attributes)) if (a.name.toLowerCase().startsWith("on")) root.removeAttribute(a.name);
  return document.importNode(root, true) as unknown as SVGSVGElement;
}

/**
 * The F13 drawing, inlined so its labels can be styled: risky labels get a red pill,
 * the hovered label (from the side panel) gets a highlight.
 */
/** F13 part names drawn as glass. Pipes, lamps, trims and windows keep their own look. */
const GLASS_ROOF = /^(roof|roof tiles?|roof surface|roofing|roof panel)$/;
const GLASS_WALL = /^((exterior|house|concrete|garage|gable|side|front|grey building|building|facade) ?wall|wall|gable|facade)$/;

export function DrawingView({ d, highlight, onRetry, viewBox }: { d: DrawingInfo | null; highlight?: string | null; onRetry: () => void; viewBox?: string }) {
  const box = useRef<HTMLDivElement>(null);

  // Put the (cleaned) drawing into the box first; the styling effect below then works on it.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const svg = d?.svg ? safeSvg(d.svg) : null;
    el.replaceChildren(...(svg ? [svg] : []));
  }, [d?.svg, d?.status]);

  useLayoutEffect(() => {
    const root = box.current?.querySelector("svg");
    if (!root || !d?.svg) return;
    if (viewBox) {
      root.setAttribute("viewBox", viewBox);
      root.setAttribute("preserveAspectRatio", "xMidYMid meet");
    }
    // Walls and roof as clear glass (like the glass-roof house): F13 names each part in a comment.
    root.querySelectorAll("g[data-component-id]").forEach((g) => {
      const walker = document.createTreeWalker(g, NodeFilter.SHOW_COMMENT);
      const name = (walker.nextNode()?.nodeValue ?? "").trim().toLowerCase();
      const roof = GLASS_ROOF.test(name), wall = !roof && GLASS_WALL.test(name);
      g.classList.toggle("cr-glass", roof || wall);
      g.classList.toggle("roof", roof);
    });
    root.querySelectorAll(".cr-pill").forEach((n) => n.remove());
    const risky = new Map((d.risky ?? []).map((r) => [norm(r.label), r.risk]));
    const hl = highlight ? norm(highlight) : null;
    root.querySelectorAll("text").forEach((t) => {
      const label = norm(t.textContent ?? "");
      const isRisk = risky.has(label);
      const isHl = hl === label;
      t.classList.toggle("cr-risk", isRisk);
      t.classList.toggle("cr-hl", isHl);
      if (!isRisk && !isHl) return;
      const b = t.getBBox();
      const pad = Math.max(3, b.height * 0.25);
      const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      r.setAttribute("class", "cr-pill" + (isRisk ? " risk" : "") + (isHl ? " hl" : ""));
      r.setAttribute("x", String(b.x - pad));
      r.setAttribute("y", String(b.y - pad / 2));
      r.setAttribute("width", String(b.width + pad * 2));
      r.setAttribute("height", String(b.height + pad));
      r.setAttribute("rx", String((b.height + pad) / 2));
      if (isRisk) {
        const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        title.textContent = risky.get(label)!;
        r.appendChild(title);
      }
      t.parentNode?.insertBefore(r, t);
    });
  }, [d?.svg, d?.risky, highlight, viewBox]);

  if (!d || d.status === "pending")
    return (
      <div className="drawing-wait">
        <div className="pencil">✏</div>
        <b>F13 is drawing this photo…</b>
        <span className="muted sm">Usually 10–20 seconds</span>
      </div>
    );
  if (d.status === "error" || !d.svg)
    return (
      <div className="drawing-wait">
        <b>No drawing</b>
        <span className="muted sm">{d.error ?? "F13 returned nothing"}</span>
        <button className="btn sm" onClick={onRetry}>Try again</button>
      </div>
    );
  return <div ref={box} className="drawing-svg" />;
}

/** Side panel: what F13 labelled, risky parts first. Hover a label to find it in the drawing. */
export function DrawingLabels({ d, onHover }: { d: DrawingInfo | null; onHover: (l: string | null) => void }) {
  if (!d || d.status !== "done" || !d.labels?.length) return null;
  const risky = new Set((d.risky ?? []).map((r) => norm(r.label)));
  const rest = [...new Set(d.labels)].filter((l) => !risky.has(norm(l)));
  return (
    <>
      <h4>✏ Drawn by F13</h4>
      {(d.risky ?? []).length > 0 && (
        <ul className="risks">
          {d.risky!.map((r) => (
            <li key={r.label} onMouseEnter={() => onHover(r.label)} onMouseLeave={() => onHover(null)}>
              <b>{r.label}</b>: {r.risk}
            </li>
          ))}
        </ul>
      )}
      <div className="row wrap" style={{ marginTop: 6 }}>
        {rest.map((l) => (
          <span key={l} className="tag" onMouseEnter={() => onHover(l)} onMouseLeave={() => onHover(null)}>{l}</span>
        ))}
      </div>
      {!!d.ms && <p className="muted sm">Drawn in {(d.ms / 1000).toFixed(0)} s · labels are live vector text</p>}
    </>
  );
}

/* ---------- Compare: technical drawing ⇆ real photo, with a draggable divider ---------- */

/** F13 draws in the photo's own frame, scaled so the longer side is 1024. */
function usePhotoFrame(url: string) {
  const [frame, setFrame] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    setFrame(null);
    const img = new Image();
    img.onload = () => {
      const k = 1024 / Math.max(img.naturalWidth, img.naturalHeight);
      setFrame({ w: img.naturalWidth * k, h: img.naturalHeight * k });
    };
    img.src = url;
  }, [url]);
  return frame;
}

const parseViewBox = (svg?: string) => {
  const m = svg?.match(/<svg\b[^>]*\bviewBox="([^"]+)"/);
  const n = m?.[1].split(/[\s,]+/).map(Number);
  return n && n.length === 4 && n.every(Number.isFinite) ? n : null;
};

/** Auto-play timeline (ms): hold the drawing, slide to the photo, hold, slide back, rest; then again. */
const AUTO = { hold: 1200, sweep: 2200, show: 1400, rest: 3200 };
const AUTO_TOTAL = AUTO.hold + AUTO.sweep + AUTO.show + AUTO.sweep + AUTO.rest;
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
function autoPos(e: number) {
  let t = e % AUTO_TOTAL;
  if ((t -= AUTO.hold) < 0) return 100;
  if (t < AUTO.sweep) return 100 - 100 * easeInOut(t / AUTO.sweep);
  if ((t -= AUTO.sweep) < AUTO.show) return 0;
  if ((t -= AUTO.show) < AUTO.sweep) return 100 * easeInOut(t / AUTO.sweep);
  return 100;
}

export function WipeView({ photoUrl, d, highlight, onRetry, auto, value }: { photoUrl: string; d: DrawingInfo | null; highlight?: string | null; onRetry: () => void; auto?: "resume" | "stop"; value?: number }) {
  const frame = usePhotoFrame(photoUrl);
  const [pos, setPos] = useState(100);
  const [drag, setDrag] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const ready = d?.status === "done" && !!d.svg && !!frame;
  // auto: when the viewer last touched the slider (auto-play waits a few seconds after that)
  const touched = useRef(-Infinity);
  const posRef = useRef(pos);
  posRef.current = pos;

  // auto: slide between drawing and photo by itself, again and again.
  // "resume" (sign-in page) pauses while someone drags and carries on after; "stop" (photo viewer) stops for good
  // once the viewer takes the slider, until the next photo.
  useEffect(() => {
    if (!auto || !ready) return;
    touched.current = -Infinity;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setPos(50);
    let raf = 0;
    let t0 = performance.now();
    let back: { from: number; at: number } | null = null; // gliding back to the drawing after a drag
    const step = (t: number) => {
      raf = requestAnimationFrame(step);
      if (auto === "stop" && touched.current > -Infinity) return cancelAnimationFrame(raf);
      if (t - touched.current < 5000) {
        back = { from: posRef.current, at: t };
        t0 = t - AUTO.hold - 2 * AUTO.sweep - AUTO.show; // then carry on with the rest
        return;
      }
      if (back && t - back.at < 700) return setPos(back.from + (100 - back.from) * easeInOut((t - back.at) / 700));
      back = null;
      setPos(autoPos(t - t0));
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [auto, ready, photoUrl]);

  // On a new drawing, sweep the divider in from the left edge to the middle.
  useEffect(() => {
    if (auto || value !== undefined) return;
    if (!ready) return setPos(0);
    let raf = 0;
    const t0 = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 1100);
      setPos(100 - 50 * (1 - Math.pow(1 - k, 3))); // ease-out from all drawing to 50/50
      if (k < 1) raf = requestAnimationFrame(step);
    };
    setPos(100);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [ready, d?.svg]);

  // One shared frame: the photo plus whatever the drawing's labels need around it.
  let vb = frame ? [0, 0, frame.w, frame.h] : [0, 0, 1024, 576];
  const dvb = parseViewBox(d?.svg);
  if (frame && dvb) {
    const x0 = Math.min(0, dvb[0]), y0 = Math.min(0, dvb[1]);
    const x1 = Math.max(frame.w, dvb[0] + dvb[2]), y1 = Math.max(frame.h, dvb[1] + dvb[3]);
    vb = [x0 - 12, y0 - 12, x1 - x0 + 24, y1 - y0 + 24];
  }
  const viewBox = vb.join(" ");
  // value: the page drives the divider (sign-in timeline); the viewer can still take it over for a moment
  const shown = value !== undefined && !drag && performance.now() - touched.current > 5000 ? value : pos;

  const move = (clientX: number) => {
    const r = wrap.current?.getBoundingClientRect();
    if (r) setPos(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };

  return (
    <div
      ref={wrap}
      className={"wipe" + (drag ? " dragging" : "")}
      onPointerDown={(e) => {
        if (!ready) return;
        touched.current = performance.now();
        (e.target as Element).setPointerCapture?.(e.pointerId);
        setDrag(true);
        move(e.clientX);
      }}
      onPointerMove={(e) => drag && ((touched.current = performance.now()), move(e.clientX))}
      onPointerUp={() => setDrag(false)}
      onKeyDown={(e) => (touched.current = performance.now(), e.key === "ArrowLeft" ? setPos(Math.max(0, shown - 5)) : e.key === "ArrowRight" ? setPos(Math.min(100, shown + 5)) : null)}
      tabIndex={0}
      role="slider"
      aria-label="Technical drawing versus real photo"
      aria-valuenow={Math.round(shown)}
    >
      <svg className="wipe-photo" viewBox={viewBox} preserveAspectRatio="xMidYMid meet">
        {frame && <image href={photoUrl} x={0} y={0} width={frame.w} height={frame.h} />}
      </svg>
      {ready ? (
        <>
          <div className="wipe-drawing" style={{ clipPath: `inset(0 ${100 - shown}% 0 0)` }}>
            <DrawingView d={d} highlight={highlight} onRetry={onRetry} viewBox={viewBox} />
          </div>
          <div className="wipe-bar" style={{ left: `${shown}%` }}>
            <span className="wipe-knob" style={shown < 5 ? { transform: "translate(0, -50%)" } : shown > 95 ? { transform: "translate(-100%, -50%)" } : undefined}>⇆</span>
          </div>
          <span className="wipe-tag l" style={{ opacity: shown > 12 ? 1 : 0 }}>Technical drawing (F13)</span>
          <span className="wipe-tag r" style={{ opacity: shown < 88 ? 1 : 0 }}>Real photo</span>
        </>
      ) : (
        <div className="wipe-wait">
          {d?.status === "error" ? (
            <>
              <span>No drawing: {d.error}</span>
              <button className="btn sm" onClick={onRetry}>Try again</button>
            </>
          ) : (
            <>
              <span className="pencil">✏</span> F13 is drawing this photo…
            </>
          )}
        </div>
      )}
    </div>
  );
}
