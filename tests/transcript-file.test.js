import test from 'node:test';
import assert from 'node:assert/strict';
import { fileToTranscript, suggestMeta, vttToLines } from '../public/transcript-file.js';
import { openDb } from '../src/db.js';
import { ensureSeeded } from '../src/reset.js';
import { refData } from '../src/views.js';
import { parseSegments } from '../src/ingest.js';

const VTT = `WEBVTT

NOTE synthetic sample

1
00:00:01.000 --> 00:00:04.000
<v คุณนิด>ตกลงให้อาร์ตสรุปผลทดลองเซนเซอร์</v>

2
00:00:04.000 --> 00:00:07.500
<v คุณนิด>ส่งวันศุกร์ที่ 18 ธันวาคม</v>

01:10.000 --> 01:12.000
อาร์ต: รับครับ <b>แน่นอน</b>

00:01:15.000 --> 00:01:16.000
<v Eve: x | y><script>alert(1)</script> &lt;ok&gt;</v>

00:01:20.000 --> 00:01:21.000
(เสียงหัวเราะ)
`;

test('VTT becomes one line per speaker turn that the importer parses with time and speaker', () => {
  const lines = vttToLines(VTT).split('\n');
  assert.deepEqual(lines, [
    'S01 | 00:00:01 | คุณนิด: ตกลงให้อาร์ตสรุปผลทดลองเซนเซอร์ ส่งวันศุกร์ที่ 18 ธันวาคม',
    'S02 | 00:01:10 | อาร์ต: รับครับ แน่นอน',
    'S03 | 00:01:15 | Eve x y: alert(1) <ok>',
    '(เสียงหัวเราะ)',
  ]);
  const segs = parseSegments(lines.join('\n'));
  assert.deepEqual(segs.slice(0, 2).map((s) => [s.seg_key, s.ts, s.speaker_label]), [['S01', '00:00:01', 'คุณนิด'], ['S02', '00:01:10', 'อาร์ต']]);
  assert.equal(segs[3].speaker_label, null);
});

test('file intake: only .txt and .vtt, text only, never empty', () => {
  assert.equal(fileToTranscript('notes.TXT', '﻿ก: หนึ่ง\r\nข: สอง\r\n').text, 'ก: หนึ่ง\nข: สอง');
  assert.match(fileToTranscript('m.vtt', VTT).text, /^S01 \| 00:00:01 \| คุณนิด: /);
  assert.match(fileToTranscript('renamed.txt', VTT).text, /^S01 \| /, 'a VTT saved as .txt is still converted');
  assert.match(fileToTranscript('a.docx', 'x').error, /\.txt และ \.vtt/);
  assert.ok(fileToTranscript('a.txt', 'ab\u0000cd').error);
  assert.ok(fileToTranscript('a.vtt', 'WEBVTT\n\n').error);
});

test('form auto-fill: guesses come from the file name, the text and the importer, each with a reason; no evidence, no guess', () => {
  const db = openDb(':memory:');
  ensureSeeded(db);
  const ref = refData(db);
  const text = 'S01 | 00:00:01 | คุณชัย: ตกลงให้คุณภูมิสรุปผลของโครงการ P-ROUTE\nS02 | 00:00:05 | คุณภูมิ: รับครับ งาน p-route เสร็จวันศุกร์\nS03 | 00:00:09 | เมย์: รับทราบ';
  const a = suggestMeta({ text, fileName: 'ประชุมผลิต_2026-12-14_0930.vtt', ref, actorId: 'U-MAC' });
  assert.deepEqual(a.values, { title: 'ประชุมผลิต_2026-12-14_0930', date: '2026-12-14', time: '09:30', projectId: 'P-ROUTE', orgUnitId: 'O-PROD', ownerId: 'U-CHAIR', seriesId: 'M-PROD' });
  // The facilitator is never guessed: the person uploading has to name them.
  assert.equal(a.values.coordinatorId, undefined);
  assert.match(a.why.projectId, /2 ครั้ง/);
  assert.match(a.why.ownerId, /เดา/);
  // "เมย์" is the name of two people in the seed, so it identifies nobody.
  assert.equal(suggestMeta({ text: 'เมย์: รับทราบ', ref, actorId: null }).values.ownerId, undefined);
  // No date in the name → the file's modified time on the Bangkok clock, and it says it is a guess.
  const b = suggestMeta({ text, fileName: 'notes.txt', fileModified: Date.UTC(2026, 11, 8, 18, 5), ref, actorId: 'U-OTHER' });
  assert.deepEqual([b.values.date, b.values.time, b.values.seriesId], ['2026-12-09', '01:05', undefined]);
  assert.match(b.why.date, /เดา/);
  // Pasted text with nothing to go on: today's date only, plus the importer.
  const c = suggestMeta({ text: 'สวัสดีครับ', now: Date.UTC(2026, 11, 8, 3, 0), ref, actorId: 'U-MAC' });
  assert.deepEqual(Object.keys(c.values).sort(), ['date', 'seriesId']);
  assert.equal(c.values.date, '2026-12-08');
  assert.match(c.why.date, /ไม่พบวันที่/);
});

test('docx: paragraphs are read as lines in memory; a non-zip or a zip without a document is refused politely', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const { docxToTranscript } = await import('../public/transcript-file.js');
  const zip = (files) => {
    const parts = []; const dir = []; let off = 0;
    for (const [name, body, store] of files) {
      const nm = Buffer.from(name); const raw = Buffer.from(body); const data = store ? raw : deflateRawSync(raw);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(store ? 0 : 8, 8); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(store ? 0 : 8, 10); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
      parts.push(lh, nm, data); dir.push(ch, nm); off += 30 + nm.length + data.length;
    }
    const cd = Buffer.concat(dir); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
    return Buffer.concat([...parts, cd, end]);
  };
  const xml = '<w:document><w:body><w:p><w:r><w:t>คุณมด</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve"> 0:03</w:t></w:r></w:p><w:p><w:r><w:t>ขอให้ตรวจ A &amp; B &lt;ด่วน&gt;</w:t><w:br/><w:t>ภายในวันศุกร์</w:t></w:r></w:p><w:p></w:p></w:body></w:document>';
  for (const store of [false, true]) {
    const r = await docxToTranscript(zip([['[Content_Types].xml', '<Types/>', store], ['word/document.xml', xml, store]]));
    assert.equal(r.text, 'คุณมด 0:03\nขอให้ตรวจ A & B <ด่วน>\nภายในวันศุกร์');
  }
  assert.match((await docxToTranscript(Buffer.from('just some text, not a zip at all'))).error, /Word/);
  assert.match((await docxToTranscript(zip([['other.xml', '<a/>', false]]))).error, /ไม่พบเนื้อหา/);
});
