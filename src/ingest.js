// Ingestion adapter for the demo: fixture or pasted text → meeting, revision, segments, proposals.
// Transcript text is data only. It is parsed, hashed and stored; it is never executed or followed.
import { AppError, audit, nextId, notify, nowIso, tx } from './db.js';
import { FIXTURES } from './fixtures.js';
import { mockExtractor } from './extract.js';
import { repairMojibake } from '../public/mojibake.js';
import { NORMALIZE_METHOD, normalizeTranscript, sha256 } from './text.js';
import { buildProposal } from './reconcile.js';
import { computeReasons, OPEN_STATES } from './route.js';
import { getPerson, insertProposal, proposalsOfRevision, saveProposal } from './store.js';

export const LIMITS = { chars: 200_000, lines: 2000, lineChars: 4000 };
const PIPE = /^([A-Za-z0-9_-]{1,20})\s*\|\s*([0-9:.]{1,12})\s*\|\s*([^:：|]{1,60})[:：]\s*(.+)$/;
const SPEAKER = /^([^:：|0-9]{1,40})[:：]\s+(.+)$/;

export function parseSegments(normalized) {
  const lines = normalized.split('\n');
  const used = new Set();
  return lines.map((line, i) => {
    const m = line.match(PIPE);
    if (m && !used.has(m[1])) {
      used.add(m[1]);
      return { seg_key: m[1], line_no: i + 1, ts: m[2], speaker_label: m[3].trim(), text: m[4].trim() };
    }
    const key = `L${String(i + 1).padStart(3, '0')}`;
    used.add(key);
    const s = line.match(SPEAKER);
    return s
      ? { seg_key: key, line_no: i + 1, ts: null, speaker_label: s[1].trim(), text: s[2].trim() }
      : { seg_key: key, line_no: i + 1, ts: null, speaker_label: null, text: line };
  });
}

function checkMeta(db, meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const title = repairMojibake(m.title || '').trim();
  if (!title || title.length > 200) throw new AppError(422, 'bad_meta', 'ต้องมีชื่อการประชุม (ไม่เกิน 200 ตัวอักษร)');
  const occurredAt = String(m.occurredAt || '');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(occurredAt) || Number.isNaN(Date.parse(occurredAt))) {
    throw new AppError(422, 'bad_meta', 'ต้องระบุวันและเวลาประชุมให้ครบ (ระบบไม่ใช้วันปัจจุบันแทน)');
  }
  const ref = (table, id, label) => {
    if (id == null || id === '') return null;
    if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(String(id))) throw new AppError(422, 'bad_meta', `ไม่พบ${label} ${String(id).slice(0, 40)}`);
    return String(id);
  };
  let seriesId = m.seriesId ? String(m.seriesId) : null;
  if (seriesId && !db.prepare("SELECT 1 FROM role_assignment WHERE scope_type = 'series' AND scope_id = ?").get(seriesId)) {
    throw new AppError(422, 'bad_meta', 'ไม่พบชุดการประชุม (series) นี้');
  }
  let sourceKey = m.sourceKey ? String(m.sourceKey).trim() : '';
  let kind = 'source_id';
  if (sourceKey && !/^[\w:.-]{3,80}$/.test(sourceKey)) throw new AppError(422, 'bad_meta', 'รหัสแหล่งที่มาใช้ได้เฉพาะ a-z 0-9 : . _ - (3–80 ตัว)');
  if (!sourceKey) {
    sourceKey = `paste:${sha256(`${normalizeTranscript(title)}|${occurredAt}`).slice(0, 16)}`;
    kind = 'fingerprint(title+occurredAt)';
  }
  return {
    title, occurredAt, seriesId, sourceKey, sourceKeyKind: kind,
    projectId: ref('project', m.projectId, 'โปรเจกต์'), orgUnitId: ref('org_unit', m.orgUnitId, 'หน่วยงาน'),
    ownerId: ref('person', m.ownerId, 'บุคคล'), coordinatorId: ref('person', m.coordinatorId, 'บุคคล'),
    // 'facilitator': no rule-based routing, the facilitator names each item's delegator. The upload form asks for this.
    delegation: m.delegation === 'facilitator' ? 'facilitator' : null,
  };
}

/** Validates the input and returns the normalised transcript. Read-only: nothing is stored. */
export function prepareImport(db, input, actorId) {
  if (!getPerson(db, actorId)) throw new AppError(401, 'no_actor', 'ต้องเลือกผู้ใช้จำลองก่อน');
  let text;
  let meta;
  let sourceType;
  if (input?.sourceType === 'fixture') {
    const f = FIXTURES[input.fixtureId];
    if (!f) throw new AppError(422, 'bad_fixture', 'ไม่พบตัวอย่างที่เลือก');
    text = f.text;
    meta = checkMeta(db, f.meta);
    sourceType = 'fixture';
  } else if (input?.sourceType === 'paste') {
    if (typeof input.text !== 'string') throw new AppError(422, 'bad_text', 'ต้องวางข้อความ transcript');
    if (input.text.length > LIMITS.chars) throw new AppError(413, 'too_large', `ข้อความยาวเกิน ${LIMITS.chars} ตัวอักษร`);
    text = input.text;
    meta = checkMeta(db, input.meta);
    // Whoever uploads names the facilitator; the facilitator then decides who delegates each item.
    if (!meta.coordinatorId) throw new AppError(422, 'no_facilitator', 'ต้องเลือกผู้นำประชุม ก่อนนำเข้า');
    sourceType = 'paste';
  } else throw new AppError(422, 'bad_source', 'ชนิดแหล่งข้อมูลไม่รองรับ');

  const normalized = normalizeTranscript(text);
  if (!normalized) throw new AppError(422, 'bad_text', 'ข้อความว่าง');
  const lines = normalized.split('\n');
  if (lines.length > LIMITS.lines) throw new AppError(413, 'too_large', `ข้อความเกิน ${LIMITS.lines} บรรทัด`);
  if (lines.some((l) => l.length > LIMITS.lineChars)) throw new AppError(413, 'too_large', `มีบรรทัดยาวเกิน ${LIMITS.lineChars} ตัวอักษร`);
  const hash = sha256(normalized);
  const known = db.prepare(
    'SELECT 1 FROM meeting m JOIN meeting_revision r ON r.meeting_id = m.id WHERE m.source_key = ? AND r.content_hash = ?',
  ).get(meta.sourceKey, hash);
  return { meta, sourceType, normalized, hash, segments: parseSegments(normalized), duplicate: !!known };
}

/**
 * Stores the meeting and its proposals in one transaction.
 * `extraction` is an optional result from the live extractor, produced beforehand for this exact content hash.
 * Without it the offline mock is used.
 */
export function ingest(db, input, actorId, extraction = null) {
  const { meta, sourceType, normalized, hash } = prepareImport(db, input, actorId);
  if (extraction && extraction.hash !== hash) throw new AppError(409, 'stale_extraction', 'ผลสกัดไม่ตรงกับข้อความที่นำเข้า');

  return tx(db, () => {
    let meeting = db.prepare('SELECT * FROM meeting WHERE source_key = ?').get(meta.sourceKey);
    if (meeting) {
      const same = db.prepare('SELECT * FROM meeting_revision WHERE meeting_id = ? AND content_hash = ?').get(meeting.id, hash);
      if (same) {
        audit(db, { actorId, action: 'import', result: 'duplicate', entityType: 'meeting', entityId: meeting.id, note: `revision ${same.revision} เนื้อหาเดิม` });
        return { duplicate: true, revised: false, meetingId: meeting.id, revisionId: same.id, revision: same.revision, created: 0, note: 'เคยนำเข้าเนื้อหานี้แล้ว จึงแสดงรายการเดิม ไม่สร้างข้อเสนอซ้ำ' };
      }
    }
    const now = nowIso();
    let revNo = 1;
    if (!meeting) {
      const id = nextId(db, 'meeting', 'M');
      db.prepare(
        `INSERT INTO meeting (id, source_key, source_key_kind, title, occurred_at, timezone, source_type, source_url,
           series_id, project_id, org_unit_id, owner_id, coordinator_id, created_at, delegation) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(id, meta.sourceKey, meta.sourceKeyKind, meta.title, meta.occurredAt, 'Asia/Bangkok', sourceType, null,
        meta.seriesId, meta.projectId, meta.orgUnitId, meta.ownerId, meta.coordinatorId, now, meta.delegation ?? null);
      meeting = db.prepare('SELECT * FROM meeting WHERE id = ?').get(id);
    } else {
      revNo = db.prepare('SELECT MAX(revision) AS r FROM meeting_revision WHERE meeting_id = ?').get(meeting.id).r + 1;
    }
    const revised = revNo > 1;
    const revId = `${meeting.id}-R${revNo}`;
    const ex = extraction || mockExtractor.extract(hash);

    if (revised) {
      // A corrected transcript never updates work by itself: older open proposals are flagged for explicit re-review.
      const older = db.prepare('SELECT id FROM meeting_revision WHERE meeting_id = ?').all(meeting.id);
      db.prepare("UPDATE meeting_revision SET import_state = 'superseded' WHERE meeting_id = ?").run(meeting.id);
      for (const r of older) {
        for (const p of proposalsOfRevision(db, r.id)) {
          if (!OPEN_STATES.includes(p.state)) continue;
          p.field_sources.sourceRevised = revId;
          delete p.field_sources.sourceRevisionAck;
          p.revision += 1;
          p.pending_reasons = computeReasons(p);
          saveProposal(db, p);
        }
      }
    }
    db.prepare(
      `INSERT INTO meeting_revision (id, meeting_id, revision, content_hash, normalize_method, import_state, extractor,
         extractor_note, imported_by, imported_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).run(revId, meeting.id, revNo, hash, NORMALIZE_METHOD, revised ? 'revised_needs_review' : 'imported', ex.extractor, ex.note, actorId, now);

    const segs = parseSegments(normalized);
    const insSeg = db.prepare('INSERT INTO segment (revision_id, seg_key, line_no, speaker_label, speaker_id, ts, text) VALUES (?,?,?,?,?,?,?)');
    for (const s of segs) insSeg.run(revId, s.seg_key, s.line_no, s.speaker_label, null, s.ts, s.text);
    const segMap = new Map(segs.map((s) => [s.seg_key, s]));

    let created = 0;
    const dropped = [];
    for (const d of ex.drafts) {
      const r = buildProposal(db, meeting, revId, segMap, d, 'extractor');
      if (!r.ok) { dropped.push(`${d.key}: ${r.error}`); continue; }
      insertProposal(db, r.proposal);
      created += 1;
    }
    if (dropped.length) {
      db.prepare('UPDATE meeting_revision SET extractor_note = ? WHERE id = ?').run(`${ex.note} | ตัดทิ้ง ${dropped.length} รายการที่หลักฐานไม่ผ่าน`, revId);
    }
    audit(db, {
      actorId, action: 'import', result: revised ? 'new_revision' : 'ok', entityType: 'meeting_revision', entityId: revId,
      note: `segments=${segs.length} proposals=${created} dropped=${dropped.length} extractor=${ex.extractor}`,
    });
    if (sourceType === 'paste' && meeting.coordinator_id && meeting.coordinator_id !== actorId) {
      notify(db, meeting.coordinator_id, 'facilitator_named', null, `${getPerson(db, actorId).display_name} นำเข้า “${meeting.title}” และระบุคุณเป็นผู้นำประชุม มี ${created} รายการรอคุณกำหนดผู้จ่ายงาน`);
    }
    return {
      duplicate: false, revised, meetingId: meeting.id, revisionId: revId, revision: revNo, created, dropped,
      note: revised ? 'เป็นฉบับแก้ไขของการประชุมเดิม: ติดธงให้ตรวจทานใหม่ งานที่บันทึกแล้วไม่ถูกแก้อัตโนมัติ' : ex.note,
    };
  });
}
