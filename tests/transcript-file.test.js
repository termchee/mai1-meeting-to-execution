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
