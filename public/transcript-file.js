// Turns an uploaded .txt / .vtt file into the plain line format the import box accepts.
// Pure text handling in the browser: the result lands in the textarea for the user to check before importing.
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
