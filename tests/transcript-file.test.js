import test from 'node:test';
import assert from 'node:assert/strict';
import { fileToTranscript, vttToLines } from '../public/transcript-file.js';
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
