// Turns an uploaded .txt / .vtt file into the plain line format the import box accepts.
// Pure text handling in the browser: the result lands in the textarea for the user to check before importing.
import { repairMojibake } from './mojibake.js';
export const FILE_LIMIT_BYTES = 1_000_000;

const CUE = /^((?:\d{1,2}:)?\d{2}:\d{2})[.,]\d{3}\s+-->\s+(?:\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/;
const clean = (s) => s.replace(/<[^>]{0,200}>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** WebVTT (Teams / Zoom style) → `S01 | 00:01:20 | Speaker: text`, one line per speaker turn. */
export function vttToLines(raw) {
  const blocks = String(raw).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/);
  const turns = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => CUE.test(l));
    if (at < 0) continue; // header, NOTE, STYLE
    let ts = lines[at].match(CUE)[1];
    if (ts.length === 5) ts = `00:${ts}`;
    const body = lines.slice(at + 1).join(' ');
    const voice = body.match(/<v(?:\.[^\s>]+)*\s+([^>]{1,60})>/);
    let speaker = voice ? voice[1].replace(/[:：|]/g, ' ').replace(/\s+/g, ' ').trim() : null;
    let text = clean(body);
    if (!speaker) {
      const m = text.match(/^([^:：|0-9]{1,40})[:：]\s+(.+)$/);
      if (m) { speaker = m[1].trim(); text = m[2]; }
    }
    if (!text) continue;
    const last = turns[turns.length - 1];
    if (last && speaker && last.speaker === speaker && last.text.length + text.length < 500) last.text += ` ${text}`;
    else turns.push({ ts, speaker, text });
  }
  return turns.map((t, i) => (t.speaker ? `S${String(i + 1).padStart(2, '0')} | ${t.ts} | ${t.speaker}: ${t.text}` : t.text)).join('\n');
}

/** Returns { text } or { error } (Thai message for the user). */
export function fileToTranscript(name, raw) {
  const ext = String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext !== 'txt' && ext !== 'vtt') return { error: 'รองรับเฉพาะไฟล์ .txt และ .vtt' };
  if (String(raw).includes('\u0000')) return { error: 'ไฟล์นี้ไม่ใช่ข้อความล้วน' };
  const text = ext === 'vtt' || /^﻿?WEBVTT/.test(raw) ? vttToLines(raw) : String(raw).replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { error: 'ไม่พบข้อความบันทึกประชุมในไฟล์' };
  return { text };
}

const pad = (n) => String(n).padStart(2, '0');
/** A Date as { date: 'YYYY-MM-DD', time: 'HH:MM' } on the Asia/Bangkok clock (UTC+7, no daylight saving). */
function bangkok(ms) {
  const d = new Date(ms + 7 * 3600_000);
  return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
const bare = (s) => String(s).replace(/^คุณ/, '').trim().toLowerCase();

/**
 * Guesses the meeting form fields from the transcript text, the file and who is importing. Plain rules, no AI:
 * every guess comes with the reason shown to the user, and anything without evidence is left empty.
 * @returns {{ values: object, why: object }} keys: title, date, time, projectId, orgUnitId, seriesId, ownerId, coordinatorId
 */
export function suggestMeta({ text = '', fileName = '', fileModified = null, now = Date.now(), ref, actorId = null }) {
  const values = {};
  const why = {};
  const set = (k, v, reason) => { if (v) { values[k] = v; why[k] = reason; } };
  const body = String(text);

  const stem = repairMojibake(fileName).replace(/\.[^.]+$/, '').trim();
  if (stem) set('title', stem.slice(0, 120), 'จากชื่อไฟล์');

  const m = stem.match(/(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[T_ -]?([01]\d|2[0-3])[-:.]?([0-5]\d))?/);
  if (m) {
    set('date', `${m[1]}-${m[2]}-${m[3]}`, 'จากวันที่ในชื่อไฟล์');
    if (m[4]) set('time', `${m[4]}:${m[5]}`, 'จากเวลาในชื่อไฟล์');
  } else if (Number.isFinite(fileModified)) {
    const b = bangkok(fileModified);
    set('date', b.date, 'เดาจากเวลาแก้ไขไฟล์ล่าสุด');
    set('time', b.time, 'เดาจากเวลาแก้ไขไฟล์ล่าสุด');
  } else {
    set('date', bangkok(now).date, 'ไม่พบวันที่ในบันทึก จึงใส่วันนี้');
  }

  const count = (needle) => (needle ? body.toLowerCase().split(String(needle).toLowerCase()).length - 1 : 0);
  const top = (rows) => {
    const sorted = rows.filter((r) => r.n > 0).sort((a, b) => b.n - a.n);
    return sorted.length && (sorted.length === 1 || sorted[0].n > sorted[1].n) ? sorted[0] : null;
  };
  const project = top((ref?.projects || []).map((p) => ({ p, n: count(p.id) })));
  if (project) set('projectId', project.p.id, `รหัส ${project.p.id} ถูกพูดถึง ${project.n} ครั้ง`);

  // Speakers that are people in the system, in order of first appearance.
  const speakers = [];
  for (const line of body.split('\n')) {
    const label = line.match(/^(?:[A-Za-z0-9_-]{1,20}\s*\|\s*[0-9:.]{1,12}\s*\|\s*)?([^:：|]{1,60})[:：]\s/)?.[1];
    if (!label) continue;
    const same = (ref?.people || []).filter((p) => bare(p.name) === bare(label));
    if (same.length === 1 && !speakers.includes(same[0])) speakers.push(same[0]); // a name shared by two people is not a match
  }
  if (project) set('orgUnitId', project.p.orgUnitId, `หน่วยงานของโปรเจกต์ ${project.p.id}`);
  else {
    const org = top([...new Set(speakers.map((s) => s.orgUnitId))].map((id) => ({ id, n: speakers.filter((s) => s.orgUnitId === id).length })));
    if (org) set('orgUnitId', org.id, 'หน่วยงานของผู้พูดส่วนใหญ่');
  }
  if (speakers[0]) set('ownerId', speakers[0].id, `เดาจากผู้พูดคนแรก (${speakers[0].name})`);

  const me = (ref?.people || []).find((p) => p.id === actorId);
  if (me) {
    const series = [...new Set(me.roles.filter((r) => r.scopeType === 'series').map((r) => r.scopeId))];
    if (series.length === 1) set('seriesId', series[0], `ชุดการประชุมที่ ${me.name} ดูแล`);
  }
  return { values, why };
}

const XML_ENT = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&amp;': '&' };
async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
/**
 * Reads the text of a Word .docx file in the browser: one line per paragraph. Nothing is uploaded; the file is only
 * unpacked in memory. A .docx is a zip, so this walks the zip directory to word/document.xml and strips the XML.
 * @returns {Promise<{ text?: string, error?: string }>}
 */
export async function docxToTranscript(buffer) {
  try {
    const b = new Uint8Array(buffer);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 66000); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return { error: 'ไฟล์นี้ไม่ใช่ไฟล์ Word (.docx) ที่อ่านได้' };
    let at = v.getUint32(eocd + 16, true);
    const count = v.getUint16(eocd + 10, true);
    let xml = null;
    for (let n = 0; n < count && at + 46 <= b.length; n++) {
      if (v.getUint32(at, true) !== 0x02014b50) break;
      const method = v.getUint16(at + 10, true);
      const size = v.getUint32(at + 20, true);
      const full = v.getUint32(at + 24, true);
      const nameLen = v.getUint16(at + 28, true);
      const local = v.getUint32(at + 42, true);
      const name = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
      if (name === 'word/document.xml') {
        if (full > 20_000_000) return { error: 'ไฟล์ Word ใหญ่เกินไป' };
        const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
        const data = b.subarray(start, start + size);
        xml = new TextDecoder().decode(method === 0 ? data : method === 8 ? await inflateRaw(data) : new Uint8Array());
        break;
      }
      at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    if (!xml) return { error: 'ไม่พบเนื้อหาในไฟล์ Word นี้' };
    const lines = [];
    for (const para of xml.split(/<\/w:p>/)) {
      const text = para.replace(/<w:tab\b[^>]*\/>/g, ' ').replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
        .replace(/<w:t\b[^>]*>([^<]*)<\/w:t>|<[^>]+>/g, (m, t) => t ?? '')
        .replace(/&(lt|gt|quot|apos|amp);/g, (m) => XML_ENT[m]).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)));
      for (const line of text.split('\n')) if (line.trim()) lines.push(line.replace(/\s+/g, ' ').trim());
    }
    if (!lines.length) return { error: 'ไม่พบข้อความบันทึกประชุมในไฟล์' };
    return { text: lines.join('\n') };
  } catch {
    return { error: 'อ่านไฟล์ Word นี้ไม่ได้ ลองบันทึกเป็น .txt แล้วอัปโหลดใหม่' };
  }
}
