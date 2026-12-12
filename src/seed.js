// Synthetic seed data for the two demo fixtures. Nothing here describes a real company, person or result.
import { nowIso, tx } from './db.js';

export function isSeeded(db) {
  return !!db.prepare("SELECT 1 FROM demo_meta WHERE key = 'seeded'").get();
}

export function seed(db) {
  if (isSeeded(db)) return false;
  tx(db, () => {
    const now = nowIso();
    const ins = (sql, rows) => {
      const st = db.prepare(sql);
      for (const r of rows) st.run(...r);
    };
    ins('INSERT INTO demo_meta (key, value) VALUES (?, ?)', [
      ['seeded', now],
      ['database_kind', 'demo-sandbox'],
    ]);

    ins('INSERT INTO org_unit (id, name, parent_id) VALUES (?,?,?)', [
      ['O-PRODDIV', 'ฝ่ายผลิต (เดโม A)', null],
      ['O-DTY', 'แผนกคุณภาพ DTY', 'O-PRODDIV'],
      ['O-PROD', 'แผนกผลิต (เดโม B)', null],
      ['O-OTHER', 'แผนกอื่น (นอกขอบเขต)', null],
    ]);

    ins('INSERT INTO person (id, display_name, aliases, org_unit_id) VALUES (?,?,?,?)', [
      // Fixture A
      ['U-HEAD', 'คุณวิทย์', '["หัวหน้าประชุม"]', 'O-DTY'],
      ['U-COORD', 'คุณนิด', '["ผู้ประสานประชุม"]', 'O-DTY'],
      ['U-MAY', 'เมย์', '[]', 'O-DTY'],
      ['U-ART', 'อาร์ต', '[]', 'O-DTY'],
      // Fixture B
      ['U-CHAIR', 'คุณชัย', '["หัวหน้าประชุม"]', 'O-PROD'],
      ['U-MAC', 'คุณมด', '["ผู้ประสานประชุม"]', 'O-PROD'],
      ['U-PM', 'คุณภูมิ', '["หัวหน้าโปรเจกต์"]', 'O-PROD'],
      ['U-MGR', 'คุณมานะ', '["ผู้จัดการแผนก","ผู้จัดการแผนกผลิต"]', 'O-PROD'],
      ['U-PROC', 'คุณพร', '["เจ้าของกระบวนการ"]', 'O-PROD'],
      ['U-KPI', 'คุณเกด', '["ผู้อนุมัติ KPI"]', 'O-PROD'],
      ['U-MAY2', 'เมย์', '[]', 'O-PROD'],
      ['U-ART2', 'อาร์ต', '[]', 'O-PROD'],
      ['U-MECH', 'ช่างเอก', '["ช่างผู้รับผิดชอบ checklist","ช่างรับผิดชอบ checklist"]', 'O-PROD'],
      ['U-OTHER', 'คุณอื่น', '[]', 'O-OTHER'],
    ]);

    ins('INSERT INTO role_assignment (person_id, role, scope_type, scope_id, delegated) VALUES (?,?,?,?,?)', [
      ['U-HEAD', 'meeting_owner', 'series', 'M-DTY', 0],
      ['U-HEAD', 'decision_owner', 'project', 'P-DEMO', 0],
      ['U-HEAD', 'project_owner', 'project', 'P-DEMO', 0],
      ['U-HEAD', 'process_owner', 'routine', 'RT-A1SUM', 0],
      ['U-COORD', 'mac', 'series', 'M-DTY', 0],
      ['U-CHAIR', 'meeting_owner', 'series', 'M-PROD', 0],
      ['U-CHAIR', 'decision_owner', 'project', 'P-ROUTE', 0],
      ['U-CHAIR', 'decision_owner', 'org', 'O-PROD', 1],
      ['U-MAC', 'mac', 'series', 'M-PROD', 0],
      ['U-PM', 'project_owner', 'project', 'P-ROUTE', 0],
      ['U-MGR', 'department_manager', 'org', 'O-PROD', 0],
      ['U-PROC', 'process_owner', 'routine', 'RT-INSPECT', 0],
      ['U-KPI', 'kpi_authority', 'kpi', 'K-ROUTE', 0],
      ['U-OTHER', 'department_manager', 'org', 'O-OTHER', 0],
    ]);

    ins('INSERT INTO strategic_goal (id, title, period_start, period_end, owner_id, status) VALUES (?,?,?,?,?,?)', [
      ['SG-01', 'ยกระดับคุณภาพการผลิตให้เสถียร (ข้อความสมมติ)', '2027-01-01', '2029-12-31', 'U-CHAIR', 'active'],
    ]);
    ins(
      'INSERT INTO annual_goal (id, title, period_start, period_end, strategic_goal_id, owner_id, status) VALUES (?,?,?,?,?,?,?)',
      [['AG-01', 'ลดของเสียและเพิ่มสัดส่วนเกรด A1 ปี 2027 (ข้อความสมมติ)', '2027-01-01', '2027-12-31', 'SG-01', 'U-CHAIR', 'active']],
    );

    ins('INSERT INTO kpi (id, name, definition, unit, owner_id, org_unit_id) VALUES (?,?,?,?,?,?)', [
      ['K-A1', 'A1 (%)', 'สัดส่วนผลผลิตเกรด A1 ต่อผลผลิตทั้งหมด (นิยามสมมติ)', '%', 'U-HEAD', 'O-DTY'],
      ['K-ROUTE', 'A1 (%)', 'สัดส่วนผลผลิตเกรด A1 ต่อผลผลิตทั้งหมด (นิยามสมมติ)', '%', 'U-KPI', 'O-PROD'],
    ]);
    ins('INSERT INTO kpi_target (kpi_id, period, value, version) VALUES (?,?,?,?)', [['K-ROUTE', '2027', 95.0, 1]]);
    ins('INSERT INTO kpi_measurement (kpi_id, period, value, source, recorded_at) VALUES (?,?,?,?,?)', [
      ['K-A1', '2026-11', 92.4, 'ข้อมูลสมมติ', now],
      ['K-ROUTE', '2026-11', 92.4, 'ข้อมูลสมมติ (synthetic)', now],
    ]);
    ins('INSERT INTO goal_kpi (goal_type, goal_id, kpi_id, provenance) VALUES (?,?,?,?)', [
      ['strategic', 'SG-01', 'K-ROUTE', 'seed'],
      ['annual', 'AG-01', 'K-ROUTE', 'seed'],
    ]);

    ins(
      'INSERT INTO project (id, code, title, org_unit_id, owner_id, status, task_prefix, next_seq) VALUES (?,?,?,?,?,?,?,?)',
      [
        ['P-DEMO', 'P-DEMO', 'ปรับปรุงการติดตามคุณภาพ DTY', 'O-DTY', 'U-HEAD', 'active', 'DTY', 13],
        ['P-ROUTE', 'P-ROUTE', 'ลดของเสียการผลิต (สมมติ)', 'O-PROD', 'U-PM', 'active', 'W-ROUTE', 13],
      ],
    );
    ins('INSERT INTO project_kpi (project_id, kpi_id, provenance) VALUES (?,?,?)', [
      ['P-DEMO', 'K-A1', 'seed'],
      ['P-ROUTE', 'K-ROUTE', 'seed'],
    ]);

    ins(
      'INSERT INTO routine_template (id, title, org_unit_id, process_owner_id, exec_owner_id, recurrence, active_version, status) VALUES (?,?,?,?,?,?,?,?)',
      [
        ['RT-A1SUM', 'สรุป A1 ประจำสัปดาห์', 'O-DTY', 'U-HEAD', 'U-MAY', 'ทุกสัปดาห์ (วันศุกร์)', 1, 'active'],
        ['RT-INSPECT', 'เดินตรวจเครื่องประจำสัปดาห์', 'O-PROD', 'U-PROC', 'U-MECH', 'ทุกสัปดาห์ (วันศุกร์)', 1, 'active'],
      ],
    );
    ins('INSERT INTO routine_kpi (routine_template_id, kpi_id, provenance) VALUES (?,?,?)', [
      ['RT-A1SUM', 'K-A1', 'seed'],
      ['RT-INSPECT', 'K-ROUTE', 'seed'],
    ]);

    const wi = db.prepare(
      `INSERT INTO work_item (id, title, owner_id, org_unit_id, project_id, routine_template_id, period_key, type, status,
         due_date, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const r of [
      ['DTY-12', 'เทียบผล QC ล็อต A กับรายงานเดิม', 'U-ART', 'O-DTY', 'P-DEMO', null, null, 'project_task', 'in_progress', '2026-12-10'],
      ['RA-1204', 'สรุป A1 ประจำสัปดาห์ รอบ 4 ธ.ค.', 'U-MAY', 'O-DTY', null, 'RT-A1SUM', '2026-12-04', 'routine_occurrence', 'done', '2026-12-04'],
      ['RA-1211', 'สรุป A1 ประจำสัปดาห์ รอบ 11 ธ.ค.', 'U-MAY', 'O-DTY', null, 'RT-A1SUM', '2026-12-11', 'routine_occurrence', 'todo', '2026-12-11'],
      ['W-ROUTE-12', 'ตรวจสอบผลทดลอง', 'U-ART2', 'O-PROD', 'P-ROUTE', null, null, 'project_task', 'in_progress', '2026-12-10'],
      ['R-1204', 'เดินตรวจเครื่อง รอบ 4 ธ.ค.', 'U-MECH', 'O-PROD', null, 'RT-INSPECT', '2026-12-04', 'routine_occurrence', 'done', '2026-12-04'],
      ['R-1211', 'เดินตรวจเครื่อง รอบ 11 ธ.ค.', 'U-MECH', 'O-PROD', null, 'RT-INSPECT', '2026-12-11', 'routine_occurrence', 'todo', '2026-12-11'],
    ]) wi.run(...r, now, now);
    ins('INSERT INTO work_item_kpi (work_item_id, kpi_id, provenance) VALUES (?,?,?)', [['DTY-12', 'K-A1', 'seed']]);
  });
  addDemoPeople(db);
  return true;
}

// Extra demo people for longer practice transcripts. All names are invented. Two sub-teams sit under O-PROD so that a
// meeting imported for O-PROD can match every one of them. Safe to run repeatedly (also on an already-seeded database).
const EXTRA_ORGS = [['O-IT', 'ทีม IT (เดโม)', 'O-PROD'], ['O-ENG', 'ทีมวิศวกรรม (เดโม)', 'O-PROD']];
const EXTRA_PEOPLE = {
  'O-IT': ['โอ๊ต', 'เก่ง', 'แอน', 'กบ', 'นัท', 'จอย', 'ภพ', 'ใบเตย', 'ฝน', 'ส้ม', 'โต', 'บีม', 'หนุ่ม', 'ปาล์ม', 'กอล์ฟ', 'ตูน'],
  'O-ENG': ['ธีร์', 'กานต์', 'วิชัย', 'ชาติ', 'ใหญ่', 'ต้น', 'ทอง', 'นนท์'],
};
// How the existing O-PROD people are also addressed in speech.
const SPOKEN = { 'U-CHAIR': 'ชัย', 'U-MAC': 'มด', 'U-PM': 'ภูมิ', 'U-MGR': 'มานะ', 'U-PROC': 'พร', 'U-KPI': 'เกด', 'U-MAY2': 'เมย์', 'U-ART2': 'อาร์ต', 'U-MECH': 'เอก' };
const spoken = (n) => [`พี่${n}`, `น้อง${n}`];

export function addDemoPeople(db) {
  const org = db.prepare('INSERT OR IGNORE INTO org_unit (id, name, parent_id) VALUES (?,?,?)');
  const person = db.prepare('INSERT OR IGNORE INTO person (id, display_name, aliases, org_unit_id) VALUES (?,?,?,?)');
  const getAliases = db.prepare('SELECT aliases FROM person WHERE id = ?');
  const setAliases = db.prepare('UPDATE person SET aliases = ? WHERE id = ?');
  tx(db, () => {
    for (const o of EXTRA_ORGS) org.run(...o);
    for (const [orgId, names] of Object.entries(EXTRA_PEOPLE)) {
      names.forEach((n, i) => person.run(`U-${orgId.slice(2)}${String(i + 1).padStart(2, '0')}`, `คุณ${n}`, JSON.stringify(spoken(n)), orgId));
    }
    for (const [id, n] of Object.entries(SPOKEN)) {
      const row = getAliases.get(id);
      if (!row) continue;
      const cur = JSON.parse(row.aliases || '[]');
      const add = [...spoken(n), ...(id === 'U-MECH' ? ['เอก', 'คุณเอก'] : [])].filter((a) => !cur.includes(a));
      if (add.length) setAliases.run(JSON.stringify([...cur, ...add]), id);
    }
    addDirectory(db);
    // Demo people only have a short name, so it doubles as the nickname.
    for (const p of db.prepare('SELECT id, display_name FROM person WHERE nickname IS NULL').all()) db.prepare('UPDATE person SET nickname = ? WHERE id = ?').run(p.display_name.replace(/^คุณ/, ''), p.id);
  });
}

// One company above the demo departments, an admin account, and a default reporting line. Runs once per database.
function addDirectory(db) {
  if (db.prepare("SELECT 1 AS x FROM demo_meta WHERE key = 'directory_seeded'").get()) return;
  db.prepare("INSERT OR IGNORE INTO org_unit (id, name, parent_id) VALUES ('O-CO', 'บริษัทเดโม จำกัด', NULL)").run();
  db.prepare("UPDATE org_unit SET parent_id = 'O-CO' WHERE parent_id IS NULL AND id != 'O-CO'").run();
  db.prepare("INSERT OR IGNORE INTO person (id, display_name, aliases, org_unit_id, is_admin) VALUES ('U-ADMIN', 'ผู้ดูแลระบบ', '[]', 'O-CO', 1)").run();
  // Everyone reports to the manager of their own department, or of the nearest department above it.
  const mgr = db.prepare("SELECT person_id FROM role_assignment WHERE role = 'department_manager' AND scope_type = 'org' AND scope_id = ? ORDER BY id LIMIT 1");
  const parent = db.prepare('SELECT parent_id FROM org_unit WHERE id = ?');
  const set = db.prepare('UPDATE person SET supervisor_id = ? WHERE id = ?');
  for (const p of db.prepare("SELECT id, org_unit_id FROM person WHERE supervisor_id IS NULL AND id != 'U-ADMIN'").all()) {
    for (let org = p.org_unit_id, i = 0; org && i < 10; org = parent.get(org)?.parent_id, i++) {
      const m = mgr.get(org)?.person_id;
      if (m && m !== p.id) { set.run(m, p.id); break; }
    }
  }
  db.prepare("INSERT INTO demo_meta (key, value) VALUES ('directory_seeded', '1')").run();
}

