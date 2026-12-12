// Demo reset. Only ever touches a database that carries the demo-sandbox marker written by the seed.
import { fileURLToPath } from 'node:url';
import { AppError, openDb, tx } from './db.js';
import { addDemoPeople, isSeeded, seed } from './seed.js';

const TABLES = [
  'notification', 'work_comment', 'apply_receipt', 'audit_event', 'idea', 'decision', 'change_request', 'proposal', 'segment', 'meeting_revision', 'meeting',
  'id_sequence', 'work_item_kpi', 'work_item', 'routine_kpi', 'routine_template', 'project_kpi', 'project', 'goal_kpi',
  'kpi_measurement', 'kpi_target', 'kpi', 'annual_goal', 'strategic_goal', 'role_assignment', 'person', 'org_unit', 'demo_meta',
];

export function isDemoDb(db) {
  return db.prepare("SELECT value FROM demo_meta WHERE key = 'database_kind'").get()?.value === 'demo-sandbox';
}

/** Seeds an empty database; refuses to touch one that has data but no demo marker. */
export function ensureSeeded(db) {
  if (isSeeded(db)) {
    if (isDemoDb(db)) addDemoPeople(db);
    return false;
  }
  if (db.prepare('SELECT COUNT(*) AS n FROM person').get().n > 0) {
    throw new Error('ฐานข้อมูลนี้มีข้อมูลอยู่แต่ไม่มีป้ายเดโม จึงไม่ seed ทับ');
  }
  return seed(db);
}

export function resetDemo(db) {
  if (!isDemoDb(db)) throw new AppError(409, 'not_demo_db', 'ฐานข้อมูลนี้ไม่มีป้ายเดโม จึงไม่อนุญาตให้ล้างข้อมูล');
  tx(db, () => {
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of TABLES) db.exec(`DELETE FROM ${t}`);
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('audit_event','role_assignment','kpi_target','kpi_measurement','work_comment','notification')");
  });
  seed(db);
  return { ok: true };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb();
  if (isSeeded(db)) resetDemo(db);
  else ensureSeeded(db);
  console.log('ล้างและ seed ฐานข้อมูลเดโมใหม่แล้ว (ข้อมูลสมมติเท่านั้น)');
}
