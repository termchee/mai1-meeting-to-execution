// Row helpers shared by the pipeline modules. All SQL is parameterised.
import { j, pj, nowIso, nextId } from './db.js';

const JSON_COLS = ['evidence', 'user_evidence', 'field_sources', 'candidates', 'patch', 'owner_candidates', 'pending_reasons'];
const COLS = [
  'id', 'meeting_revision_id', 'draft_key', 'origin', 'kind', 'title', 'evidence', 'user_evidence', 'field_sources',
  'scope_type', 'scope_id', 'project_id', 'org_unit_id', 'target_type', 'target_id', 'target_hint', 'candidates',
  'patch', 'base_version', 'owner_hint', 'owner_id', 'owner_candidates', 'due_text', 'due_date', 'no_deadline',
  'related_draft_key', 'review_role', 'review_scope_type', 'review_scope_id', 'reviewer_id', 'routing_rule',
  'routing_reason', 'pending_reasons', 'state', 'revision', 'result_type', 'result_id', 'decided_by', 'decided_at',
  'decision_note', 'created_at', 'updated_at',
];

function parse(row) {
  if (!row) return null;
  const p = { ...row };
  for (const c of JSON_COLS) p[c] = pj(row[c]);
  return p;
}
const enc = (p, c) => (JSON_COLS.includes(c) ? j(p[c]) : p[c] ?? null);

export function blankProposal() {
  return {
    evidence: [], user_evidence: [], field_sources: {}, candidates: { target: [], duplicates: [], notes: {} },
    patch: {}, owner_candidates: [], pending_reasons: [], no_deadline: 0, revision: 1,
    scope_type: null, scope_id: null, project_id: null, org_unit_id: null, target_type: null, target_id: null,
    target_hint: null, base_version: null, owner_hint: null, owner_id: null, due_text: null, due_date: null,
  };
}

export function insertProposal(db, p) {
  p.id = nextId(db, 'proposal', 'PR');
  p.created_at = p.updated_at = nowIso();
  db.prepare(`INSERT INTO proposal (${COLS.join(',')}) VALUES (${COLS.map(() => '?').join(',')})`).run(
    ...COLS.map((c) => enc(p, c)),
  );
  return p;
}

export function saveProposal(db, p) {
  p.updated_at = nowIso();
  const cols = COLS.filter((c) => c !== 'id' && c !== 'created_at');
  db.prepare(`UPDATE proposal SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(
    ...cols.map((c) => enc(p, c)), p.id,
  );
}

export const getProposal = (db, id) => parse(db.prepare('SELECT * FROM proposal WHERE id = ?').get(id));
export const proposalsOfRevision = (db, revId) =>
  db.prepare('SELECT * FROM proposal WHERE meeting_revision_id = ? ORDER BY id').all(revId).map(parse);
export const parseProposal = parse;

export function meetingOfRevision(db, revId) {
  return db.prepare(
    'SELECT m.* FROM meeting m JOIN meeting_revision r ON r.meeting_id = m.id WHERE r.id = ?',
  ).get(revId);
}
export const getRevision = (db, id) => db.prepare('SELECT * FROM meeting_revision WHERE id = ?').get(id);
export function segmentMap(db, revId) {
  const rows = db.prepare('SELECT * FROM segment WHERE revision_id = ? ORDER BY line_no').all(revId);
  return new Map(rows.map((s) => [s.seg_key, s]));
}
export const getPerson = (db, id) => db.prepare('SELECT * FROM person WHERE id = ?').get(id ?? '');
export const getWork = (db, id) => db.prepare('SELECT * FROM work_item WHERE id = ?').get(id ?? '');

/** True when org `child` is `ancestor` itself or sits below it. */
export function orgWithin(db, child, ancestor) {
  let cur = child;
  for (let i = 0; cur && i < 20; i++) {
    if (cur === ancestor) return true;
    cur = db.prepare('SELECT parent_id FROM org_unit WHERE id = ?').get(cur)?.parent_id;
  }
  return false;
}
