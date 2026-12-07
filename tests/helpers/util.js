import { openDb } from '../../src/db.js';
import { ensureSeeded } from '../../src/reset.js';
import { ingest } from '../../src/ingest.js';
import { apply } from '../../src/review.js';
import { getProposal } from '../../src/store.js';

export function freshDb(path = ':memory:') {
  const db = openDb(path);
  ensureSeeded(db);
  return db;
}
export const importFixture = (db, id) => ingest(db, { sourceType: 'fixture', fixtureId: id }, id === 'A' ? 'U-COORD' : 'U-MAC');
export function prop(db, revisionId, key) {
  const row = db.prepare('SELECT id FROM proposal WHERE meeting_revision_id = ? AND draft_key = ?').get(revisionId, key);
  return row ? getProposal(db, row.id) : null;
}
export const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
export const work = (db, id) => db.prepare('SELECT * FROM work_item WHERE id = ?').get(id);
let n = 0;
export const key = () => `test-key-${process.pid}-${++n}-${Math.random().toString(36).slice(2)}`;
export function approve(db, revisionId, k, actor) {
  const p = prop(db, revisionId, k);
  return apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, actor);
}
/** Runs fn and returns the AppError it throws (or null). */
export function caught(fn) {
  try { fn(); return null; } catch (e) { return e; }
}
export function paste(db, text, meta = {}, actor = 'U-MAC') {
  return ingest(db, { sourceType: 'paste', text, meta: { title: 'ประชุมทดสอบ', occurredAt: '2026-12-07T15:00:00+07:00', orgUnitId: 'O-PROD', coordinatorId: 'U-MAC', ownerId: 'U-CHAIR', ...meta } }, actor);
}
