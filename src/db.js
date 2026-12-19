// SQLite connection and additive migrations for the demo database.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repairMojibake } from '../public/mojibake.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_PATH = resolve(HERE, '..', 'data', 'mai1-demo.db');

const MIGRATIONS = [
  {
    id: 1,
    sql: `
CREATE TABLE demo_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE org_unit (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT REFERENCES org_unit(id));
CREATE TABLE person (
  id TEXT PRIMARY KEY, display_name TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]',
  org_unit_id TEXT NOT NULL REFERENCES org_unit(id), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE role_assignment (
  id INTEGER PRIMARY KEY AUTOINCREMENT, person_id TEXT NOT NULL REFERENCES person(id),
  role TEXT NOT NULL, scope_type TEXT NOT NULL, scope_id TEXT NOT NULL,
  delegated INTEGER NOT NULL DEFAULT 0, valid_from TEXT, valid_to TEXT,
  UNIQUE(person_id, role, scope_type, scope_id));
CREATE TABLE strategic_goal (id TEXT PRIMARY KEY, title TEXT NOT NULL, period_start TEXT NOT NULL,
  period_end TEXT NOT NULL, owner_id TEXT REFERENCES person(id), status TEXT NOT NULL);
CREATE TABLE annual_goal (id TEXT PRIMARY KEY, title TEXT NOT NULL, period_start TEXT NOT NULL,
  period_end TEXT NOT NULL, strategic_goal_id TEXT REFERENCES strategic_goal(id),
  owner_id TEXT REFERENCES person(id), status TEXT NOT NULL);
CREATE TABLE kpi (id TEXT PRIMARY KEY, name TEXT NOT NULL, definition TEXT NOT NULL, unit TEXT NOT NULL,
  owner_id TEXT REFERENCES person(id), org_unit_id TEXT REFERENCES org_unit(id));
CREATE TABLE kpi_target (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_id TEXT NOT NULL REFERENCES kpi(id),
  period TEXT NOT NULL, value REAL NOT NULL, version INTEGER NOT NULL DEFAULT 1, UNIQUE(kpi_id, period, version));
CREATE TABLE kpi_measurement (id INTEGER PRIMARY KEY AUTOINCREMENT, kpi_id TEXT NOT NULL REFERENCES kpi(id),
  period TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL, recorded_at TEXT NOT NULL);
CREATE TABLE goal_kpi (goal_type TEXT NOT NULL, goal_id TEXT NOT NULL, kpi_id TEXT NOT NULL REFERENCES kpi(id),
  provenance TEXT NOT NULL, PRIMARY KEY(goal_type, goal_id, kpi_id));
CREATE TABLE project (id TEXT PRIMARY KEY, code TEXT NOT NULL, title TEXT NOT NULL,
  org_unit_id TEXT NOT NULL REFERENCES org_unit(id), owner_id TEXT REFERENCES person(id),
  status TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
  task_prefix TEXT NOT NULL, next_seq INTEGER NOT NULL DEFAULT 1);
CREATE TABLE project_kpi (project_id TEXT NOT NULL REFERENCES project(id), kpi_id TEXT NOT NULL REFERENCES kpi(id),
  provenance TEXT NOT NULL, PRIMARY KEY(project_id, kpi_id));
CREATE TABLE routine_template (id TEXT PRIMARY KEY, title TEXT NOT NULL,
  org_unit_id TEXT NOT NULL REFERENCES org_unit(id), process_owner_id TEXT REFERENCES person(id),
  exec_owner_id TEXT REFERENCES person(id), recurrence TEXT NOT NULL,
  active_version INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL);
CREATE TABLE routine_kpi (routine_template_id TEXT NOT NULL REFERENCES routine_template(id),
  kpi_id TEXT NOT NULL REFERENCES kpi(id), provenance TEXT NOT NULL, PRIMARY KEY(routine_template_id, kpi_id));
CREATE TABLE work_item (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES person(id),
  org_unit_id TEXT NOT NULL REFERENCES org_unit(id), project_id TEXT REFERENCES project(id),
  routine_template_id TEXT REFERENCES routine_template(id), period_key TEXT,
  type TEXT NOT NULL CHECK (type IN ('project_task','ad_hoc','routine_occurrence')),
  status TEXT NOT NULL CHECK (status IN ('todo','in_progress','blocked','review','rework','done')),
  due_date TEXT, no_deadline INTEGER NOT NULL DEFAULT 0,
  change_request_id TEXT, source_proposal_id TEXT,
  version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (due_date IS NOT NULL OR no_deadline = 1),
  UNIQUE(routine_template_id, period_key));
CREATE UNIQUE INDEX work_item_source_proposal ON work_item(source_proposal_id) WHERE source_proposal_id IS NOT NULL;
CREATE TABLE work_item_kpi (work_item_id TEXT NOT NULL REFERENCES work_item(id), kpi_id TEXT NOT NULL REFERENCES kpi(id),
  provenance TEXT NOT NULL, PRIMARY KEY(work_item_id, kpi_id));
CREATE TABLE id_sequence (name TEXT PRIMARY KEY, next INTEGER NOT NULL);
CREATE TABLE meeting (
  id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, source_key_kind TEXT NOT NULL,
  title TEXT NOT NULL, occurred_at TEXT NOT NULL, timezone TEXT NOT NULL, source_type TEXT NOT NULL,
  source_url TEXT, series_id TEXT, project_id TEXT REFERENCES project(id),
  org_unit_id TEXT REFERENCES org_unit(id), owner_id TEXT REFERENCES person(id),
  coordinator_id TEXT REFERENCES person(id), created_at TEXT NOT NULL);
CREATE TABLE meeting_revision (
  id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES meeting(id), revision INTEGER NOT NULL,
  content_hash TEXT NOT NULL, normalize_method TEXT NOT NULL, import_state TEXT NOT NULL,
  extractor TEXT NOT NULL, extractor_note TEXT, imported_by TEXT, imported_at TEXT NOT NULL,
  UNIQUE(meeting_id, revision), UNIQUE(meeting_id, content_hash));
CREATE TABLE segment (
  revision_id TEXT NOT NULL REFERENCES meeting_revision(id), seg_key TEXT NOT NULL, line_no INTEGER NOT NULL,
  speaker_label TEXT, speaker_id TEXT REFERENCES person(id), ts TEXT, text TEXT NOT NULL,
  PRIMARY KEY(revision_id, seg_key));
CREATE TABLE proposal (
  id TEXT PRIMARY KEY, meeting_revision_id TEXT NOT NULL REFERENCES meeting_revision(id),
  draft_key TEXT NOT NULL, origin TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
  evidence TEXT NOT NULL, user_evidence TEXT NOT NULL DEFAULT '[]', field_sources TEXT NOT NULL DEFAULT '{}',
  scope_type TEXT, scope_id TEXT, project_id TEXT, org_unit_id TEXT,
  target_type TEXT, target_id TEXT, target_hint TEXT, candidates TEXT NOT NULL DEFAULT '[]',
  patch TEXT NOT NULL DEFAULT '{}', base_version INTEGER,
  owner_hint TEXT, owner_id TEXT, owner_candidates TEXT NOT NULL DEFAULT '[]',
  due_text TEXT, due_date TEXT, no_deadline INTEGER NOT NULL DEFAULT 0,
  related_draft_key TEXT,
  review_role TEXT, review_scope_type TEXT, review_scope_id TEXT, reviewer_id TEXT,
  routing_rule TEXT, routing_reason TEXT, pending_reasons TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
  result_type TEXT, result_id TEXT, decided_by TEXT, decided_at TEXT, decision_note TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE(meeting_revision_id, draft_key));
CREATE TABLE change_request (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, target_type TEXT, target_id TEXT,
  title TEXT NOT NULL, current_state TEXT NOT NULL, proposed_state TEXT NOT NULL, impact_note TEXT,
  authority_role TEXT NOT NULL, authority_person_id TEXT, status TEXT NOT NULL, effective_date TEXT,
  evidence TEXT NOT NULL, implementation_work_item_id TEXT, proposal_id TEXT NOT NULL UNIQUE,
  meeting_revision_id TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE decision (
  id TEXT PRIMARY KEY, meeting_revision_id TEXT NOT NULL, text TEXT NOT NULL, evidence TEXT NOT NULL,
  authority_id TEXT, status TEXT NOT NULL, scope_type TEXT, scope_id TEXT,
  proposal_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE idea (
  id TEXT PRIMARY KEY, meeting_revision_id TEXT NOT NULL, text TEXT NOT NULL, evidence TEXT NOT NULL,
  status TEXT NOT NULL, scope_type TEXT, scope_id TEXT, proposal_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE audit_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL,
  result TEXT NOT NULL, proposal_id TEXT, proposal_revision INTEGER, entity_type TEXT, entity_id TEXT,
  before TEXT, after TEXT, evidence TEXT, note TEXT, idempotency_key TEXT);
CREATE TABLE apply_receipt (
  id TEXT PRIMARY KEY, proposal_id TEXT NOT NULL UNIQUE, proposal_revision INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE, actor_id TEXT NOT NULL, at TEXT NOT NULL, result TEXT NOT NULL);
`,
  },
  {
    id: 2,
    sql: `
CREATE TABLE work_comment (
  id INTEGER PRIMARY KEY AUTOINCREMENT, work_item_id TEXT NOT NULL REFERENCES work_item(id),
  author_id TEXT NOT NULL REFERENCES person(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE notification (
  id INTEGER PRIMARY KEY AUTOINCREMENT, person_id TEXT NOT NULL REFERENCES person(id), kind TEXT NOT NULL,
  work_item_id TEXT, text TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT);
`,
  },
  {
    id: 3,
    sql: `
ALTER TABLE person ADD COLUMN supervisor_id TEXT;
ALTER TABLE person ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
ALTER TABLE person ADD COLUMN left_at TEXT;
ALTER TABLE org_unit ADD COLUMN active INTEGER NOT NULL DEFAULT 1;
ALTER TABLE work_item ADD COLUMN inherited_from TEXT;
`,
  },
  {
    id: 4,
    sql: 'ALTER TABLE person ADD COLUMN nickname TEXT;',
  },
  {
    id: 5,
    sql: 'ALTER TABLE person ADD COLUMN username TEXT; ALTER TABLE person ADD COLUMN pass_hash TEXT;',
  },
  {
    id: 6,
    sql: 'ALTER TABLE meeting ADD COLUMN delegation TEXT;',
  },
];

export function openDb(path = process.env.MAI1_DB || DEFAULT_DB_PATH) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  repairStoredText(db);
  return db;
}

/** Fixes meeting titles and notifications saved before file names were repaired on import. Safe to run on every start. */
function repairStoredText(db) {
  for (const [table, key, col] of [['meeting', 'id', 'title'], ['notification', 'id', 'text']]) {
    for (const row of db.prepare(`SELECT ${key} AS k, ${col} AS v FROM ${table} WHERE ${col} LIKE '%α%'`).all()) {
      const fixed = repairMojibake(row.v);
      if (fixed !== row.v) db.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${key} = ?`).run(fixed, row.k);
    }
  }
}

function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migration (id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT id FROM schema_migration').all().map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    tx(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migration (id, applied_at) VALUES (?, ?)').run(m.id, nowIso());
    });
  }
}

/** Runs fn inside one write transaction; rolls back on any throw. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const nowIso = () => new Date().toISOString();
export const j = (v) => JSON.stringify(v ?? null);
export const pj = (s, fallback = null) => (s == null ? fallback : JSON.parse(s));

export function nextId(db, name, prefix, pad = 4) {
  db.prepare('INSERT OR IGNORE INTO id_sequence (name, next) VALUES (?, 1)').run(name);
  const { next } = db.prepare('SELECT next FROM id_sequence WHERE name = ?').get(name);
  db.prepare('UPDATE id_sequence SET next = next + 1 WHERE name = ?').run(name);
  return `${prefix}-${String(next).padStart(pad, '0')}`;
}

export function audit(db, e) {
  db.prepare(
    `INSERT INTO audit_event (at, actor_id, action, result, proposal_id, proposal_revision, entity_type, entity_id,
       before, after, evidence, note, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    nowIso(), e.actorId, e.action, e.result ?? 'ok', e.proposalId ?? null, e.proposalRevision ?? null,
    e.entityType ?? null, e.entityId ?? null, e.before ? j(e.before) : null, e.after ? j(e.after) : null,
    e.evidence ? j(e.evidence) : null, e.note ?? null, e.idempotencyKey ?? null,
  );
}

/** In-app notice shown on the recipient's home page. Nothing is sent outside this database. */
export function notify(db, personId, kind, workItemId, text) {
  if (!personId) return;
  db.prepare('INSERT INTO notification (person_id, kind, work_item_id, text, created_at) VALUES (?,?,?,?,?)')
    .run(personId, kind, workItemId ?? null, String(text).slice(0, 300), nowIso());
}

/** Error carrying an HTTP status and a Thai message safe to show to the user. */
export class AppError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
