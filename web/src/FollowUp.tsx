import { useEffect, useMemo, useState } from "react";
import { api, ItemResult, Visit } from "./api";
import "./FollowUp.css";
import VoiceInterview from "./VoiceInterview";
import { PhotoLibrary } from "./PhotoLibrary";
import { askerOf } from "./questions";

/**
 * "Fill the gaps": everything the visit still lacks, grouped into photos to take,
 * questions for the homeowner and answers to confirm, plus an email that opens in
 * the user's own email app.
 */

type R = ItemResult & { ask?: string; hidden?: boolean };
export type FollowUpLine = { itemId: string; text: string; detail?: string; team?: boolean };
export type FollowUpList = { photos: FollowUpLine[]; questions: FollowUpLine[]; confirm: FollowUpLine[] };

const SKIP_TYPES = new Set(["Title", "Description", "Signature"]);

export function buildFollowUp(v: Visit): FollowUpList {
  const results = (v.result?.items ?? {}) as Record<string, R>;
  const out: FollowUpList = { photos: [], questions: [], confirm: [] };
  // Reonic's checklist repeats some questions (solar and heat pump parts): list each one once.
  const seen = new Set<string>();
  const once = (k: string) => (seen.has(k) ? false : (seen.add(k), true));
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
  for (const it of v.checklist.items) {
    const r = results[it.id];
    if (!r || r.hidden || r.source === "human" || SKIP_TYPES.has(it.type)) continue;
    const who = askerOf(it);
    if (who === "skip") continue;
    if (it.type === "Image") {
      if (r.status === "missing" && once(`p:${key(it.label)}`)) out.photos.push({ itemId: it.id, text: it.label, detail: "No photo yet" });
      else if (r.status === "needs_human") {
        const files = Array.isArray(r.value) ? (r.value as string[]) : [];
        const issues = [...new Set(files.flatMap((f) => v.triage[f]?.quality.issues ?? []))];
        out.photos.push({ itemId: it.id, text: it.label, detail: issues.length ? `Retake: ${issues.join(", ")}` : "Retake: current photo is not usable" });
      }
    } else if (r.status === "missing") {
      if (!once(`q:${key(it.label)}`)) continue;
      // Things the consultant decides or measures on site are not asked of the homeowner.
      if (who === "team") out.confirm.push({ itemId: it.id, text: it.label, detail: "Check on site (consultant)", team: true });
      else out.questions.push({ itemId: it.id, text: r.ask || it.label, detail: r.ask ? it.label : undefined });
    } else if (r.status === "conflict") {
      out.confirm.push({ itemId: it.id, text: it.label, detail: "Photo and conversation disagree" });
    } else if (r.status === "needs_human") {
      out.confirm.push({ itemId: it.id, text: it.label, detail: r.value != null && r.value !== "" ? `AI's answer: ${Array.isArray(r.value) ? r.value.join(", ") : String(r.value)}` : "No clear evidence" });
    }
  }
  return out;
}

const total = (l: FollowUpList) => l.photos.length + l.questions.length + l.confirm.length;


type Who = "homeowner" | "consultant";

function composeEmail(v: Visit, list: FollowUpList, who: Who) {
  const place = v.name ? ` (${v.name})` : "";
  const lines: string[] = [];
  if (who === "homeowner") {
    lines.push("Hello,", "", `thank you for your time during our visit${place}. To finish planning your system, we still need a few things from you:`, "");
    if (list.photos.length) {
      lines.push("Photos (a phone photo is fine, in daylight or with the flash on):");
      list.photos.forEach((p) => lines.push(`  • ${p.text}${p.detail && p.detail !== "No photo yet" ? ` (${p.detail.replace(/^Retake: /, "the last one was ")})` : ""}`));
      lines.push("");
    }
    if (list.questions.length) {
      lines.push("Questions:");
      list.questions.forEach((q) => lines.push(`  • ${q.text}`));
      lines.push("");
    }
    const toConfirm = list.confirm.filter((c) => !c.team);
    if (toConfirm.length) {
      lines.push("Please confirm (we were not sure we understood correctly):");
      toConfirm.forEach((c) => {
        const r = v.result?.items[c.itemId];
        const val = r && r.value != null && r.value !== "" && !(Array.isArray(r.value) && !r.value.length) ? (Array.isArray(r.value) ? r.value.join(", ") : String(r.value)) : "";
        const q = c.text.trim().replace(/[:.]$/, "");
        lines.push(`  • ${/\?$/.test(q) ? q : q + "?"}${val ? ` We noted: ${val}. Is that right?` : ""}`);
      });
      lines.push("");
    }
    lines.push("Simply reply to this email with the photos and answers.", "", "Kind regards,", "Your installation team");
  } else {
    lines.push("Hi,", "", `the site visit record${place} is not complete yet. Please follow up before planning starts:`, "");
    const sec = (title: string, l: FollowUpLine[]) => {
      if (!l.length) return;
      lines.push(`${title}:`);
      l.forEach((x) => lines.push(`  • ${x.text}${x.detail ? `  [${x.detail}]` : ""}`));
      lines.push("");
    };
    sec("Photos to take", list.photos);
    sec("Questions for the homeowner", list.questions);
    sec("Answers to confirm", list.confirm);
    lines.push("Sent from ClearRoof");
  }
  const n = who === "homeowner" ? list.photos.length + list.questions.length + list.confirm.filter((c) => !c.team).length : total(list);
  const subject = who === "homeowner" ? `A few details to finish your plan${place}` : `Site visit${place}: ${n} item${n === 1 ? "" : "s"} to complete`;
  return { subject, body: lines.join("\n"), n };
}

/** Full list + demo email. */
export function FollowUpDialog({ v, list, onClose, onJump }: { v: Visit; list: FollowUpList; onClose: () => void; onJump: (itemId: string) => void }) {
  const [who, setWho] = useState<Who>("homeowner");
  const [to, setTo] = useState("");
  const draft = useMemo(() => composeEmail(v, list, who), [v, list, who]);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [sent, setSent] = useState<{ to: string; at: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [voice, setVoice] = useState(false);
  const [lib, setLib] = useState(false);
  useEffect(() => {
    setSubject(draft.subject);
    setBody(draft.body);
    setSent(null);
  }, [draft]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [onClose]);

  const placeholder = who === "homeowner" ? "homeowner@example.com" : "consultant@example.com";
  const validTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());

  const group = (icon: string, title: string, hint: string, l: FollowUpLine[]) =>
    l.length > 0 && (
      <section className="fu-group">
        <h4>{icon} {title} <span>{l.length}</span></h4>
        <div className="muted sm">{hint}</div>
        <ul>
          {l.map((x) => (
            <li key={x.itemId}>
              <button className="fu-line" onClick={() => onJump(x.itemId)} title="Show in the checklist">
                <span>{x.text}</span>
                {x.detail && <small>{x.detail}</small>}
                <i>→</i>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <div className="lb" onClick={onClose}>
      <div className="fu-box" role="dialog" aria-label="Fill the gaps" onClick={(e) => e.stopPropagation()} style={{ position: "relative" }}>
        <button className="fu-close" onClick={onClose} aria-label="Close" title="Close">✕</button>
        {voice && (
          <VoiceInterview
            visitId={v.id}
            questions={list.questions.map((x) => ({ itemId: x.itemId, text: x.text }))}
            onClose={() => setVoice(false)}
            // The checklist updates on the server; reload so the review screen follows the new run.
            onSaved={() => location.reload()}
          />
        )}
        <div className="fu-list">
          <div className="row between">
            <h3>Fill the gaps</h3>
          </div>
          {group("📷", "Photos to take", "Missing or unusable photos", list.photos)}
          {list.photos.length > 0 && (
            <button className="btn ghost sm fu-lib" onClick={() => setLib(true)} title="Add ready-made photos from the app's library">
              🖼 Add from photo library
            </button>
          )}
          {lib && (
            <PhotoLibrary
              onClose={() => setLib(false)}
              onAdd={async (images) => {
                const fd = new FormData();
                fd.append("sampleImages", JSON.stringify(images));
                await api.addPhotos(v.id, fd);
                // The photos are analysed on the server; reload so the review screen follows the update.
                location.reload();
              }}
            />
          )}
          {group("💬", "Questions for the homeowner", "Not answered by the photos or the conversation", list.questions)}
          {list.questions.length > 0 && (
            <button className="btn primary sm fu-voice" onClick={() => setVoice(true)} title="ClearRoof reads each question aloud and writes down the spoken answer (Gradium)">
              🎙 Ask by voice
            </button>
          )}
          {group("✔", "To confirm or check on site", "Conflicts, weak evidence, and what the consultant decides or measures", list.confirm)}
          {!total(list) && <p className="muted">🎉 Nothing left. The record is complete.</p>}
        </div>

        <div className="fu-mail">
          <div className="fu-who">
            {(["homeowner", "consultant"] as Who[]).map((w) => (
              <button key={w} className={who === w ? "on" : ""} onClick={() => setWho(w)}>
                {w === "homeowner" ? "To the homeowner" : "To the consultant"}
              </button>
            ))}
          </div>
          <div className="muted sm">
            {who === "homeowner" ? "Photos, questions and answers to confirm, in plain words." : "The full list with internal notes, for a colleague."}
          </div>
          {who === "homeowner" && draft.n === 0 ? (
            <p className="muted">Nothing to ask the homeowner: only internal checks are left. Switch to the consultant.</p>
          ) : (
            <>
              <label>To<input type="email" value={to} placeholder={placeholder} onChange={(e) => (setTo(e.target.value), setSent(null))} /></label>
              <label>Subject<input value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
              <label>Message<textarea rows={14} value={body} onChange={(e) => setBody(e.target.value)} /></label>
              {sent ? (
                <div className="fu-sent">
                  ✓ Opened in your email app for <b>{sent.to}</b> ({sent.at}). Check it there and press send.
                </div>
              ) : null}
              <div className="row fu-actions">
                <button
                  className="btn ghost sm"
                  onClick={() => navigator.clipboard?.writeText(`${subject}\n\n${body}`).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}
                >
                  {copied ? "✓ Copied" : "Copy text"}
                </button>
                <a
                  className={"btn primary sm" + (validTo ? "" : " disabled")}
                  aria-disabled={!validTo}
                  href={validTo ? `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : undefined}
                  title={validTo ? "Opens your email app with everything filled in; you send it from your own address" : "Enter an email address"}
                  onClick={(e) => (validTo ? setSent({ to: to.trim(), at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }) : e.preventDefault())}
                >
                  ✉ Send email
                </a>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

