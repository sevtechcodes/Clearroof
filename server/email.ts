/**
 * Emails as a source: a pasted email or an .eml file becomes conversation lines
 * ("Email from …"), so answers from it go through the same quote checks as the visit conversation.
 * Plain-text parsing only: headers, quoted-printable / base64 text parts, quoted replies and
 * signatures are handled; HTML-only emails are reduced to their text.
 */
export interface ParsedEmail {
  from?: string;
  subject?: string;
  paragraphs: string[];
}

const MAX_PARAGRAPHS = 60;

function decodeQuotedPrintable(s: string): string {
  const bytes: number[] = [];
  const src = s.replace(/=\r?\n/g, "");
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "=" && /^[0-9A-F]{2}$/i.test(src.slice(i + 1, i + 3))) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(...Buffer.from(src[i], "utf8"));
  }
  return Buffer.from(bytes).toString("utf8");
}

function parseHeaders(block: string): Record<string, string> {
  const h: Record<string, string> = {};
  let last = "";
  for (const line of block.split("\n")) {
    if (/^\s/.test(line) && last) h[last] += " " + line.trim();
    else {
      const m = line.match(/^([A-Za-z-]+):\s*(.*)$/);
      if (m) h[(last = m[1].toLowerCase())] = m[2];
    }
  }
  return h;
}

const looksLikeHeaders = (block: string) => /^(from|to|subject|date|received|return-path|mime-version|message-id):/im.test(block);

function decodePart(headers: Record<string, string>, body: string): string {
  const enc = (headers["content-transfer-encoding"] ?? "").toLowerCase();
  if (enc.includes("quoted-printable")) return decodeQuotedPrintable(body);
  if (enc.includes("base64")) return Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  return body;
}

const stripHtml = (s: string) =>
  s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/** The readable text of a (possibly multipart) body. */
function bodyText(headers: Record<string, string>, body: string): string {
  const type = headers["content-type"] ?? "";
  const boundary = type.match(/boundary="?([^";]+)"?/i)?.[1];
  if (!boundary) return /text\/html/i.test(type) ? stripHtml(decodePart(headers, body)) : decodePart(headers, body);
  const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith("--"));
  const decoded = parts.map((p) => {
    const t = p.replace(/^\n/, "");
    const cut = t.indexOf("\n\n");
    const ph = parseHeaders(cut >= 0 ? t.slice(0, cut) : "");
    return { type: ph["content-type"] ?? "text/plain", text: bodyText(ph, cut >= 0 ? t.slice(cut + 2) : t) };
  });
  const plain = decoded.find((d) => /text\/plain/i.test(d.type) || /multipart/i.test(d.type));
  if (plain) return plain.text;
  const html = decoded.find((d) => /text\/html/i.test(d.type));
  return html ? stripHtml(html.text) : "";
}

/** Drop quoted earlier messages and the signature: only what this email says counts. */
function ownText(text: string): string {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (/^-- ?$/.test(line) || /^-{3,}\s*(original message|ursprüngliche nachricht)/i.test(t)) break;
    if (/^(on .+ wrote:|am .+ schrieb .+:)$/i.test(t)) break;
    if (/^from:\s.+/i.test(t) && out.length > 2) break; // forwarded/quoted header block in a reply
    if (t.startsWith(">")) continue;
    out.push(line);
  }
  return out.join("\n");
}

export function parseEmail(input: string): ParsedEmail {
  let text = input.replace(/\r\n?/g, "\n").replace(/ /g, " ").trim();
  let from: string | undefined;
  let subject: string | undefined;
  const cut = text.indexOf("\n\n");
  if (cut > 0 && looksLikeHeaders(text.slice(0, cut))) {
    const h = parseHeaders(text.slice(0, cut));
    from = h.from?.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || undefined;
    subject = h.subject?.trim() || undefined;
    text = bodyText(h, text.slice(cut + 2));
  }
  const paragraphs = ownText(text)
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 1)
    .slice(0, MAX_PARAGRAPHS)
    .map((p) => (p.length > 1500 ? p.slice(0, 1500) + "…" : p));
  return { from, subject, paragraphs };
}
