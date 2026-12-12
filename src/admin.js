// Directory administration: companies, departments and employees. Every write is admin-only, audited, and
// checked on the server. Resigning hands the person's unfinished work to their supervisor in the same transaction.
import { AppError, audit, nextId, notify, nowIso, tx } from './db.js';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { getPerson } from './store.js';

// Passwords are stored only as a salted scrypt hash; the plain text is never kept, logged or returned.
const hashPassword = (pw, salt = randomBytes(16).toString('hex')) => `scrypt$${salt}$${scryptSync(pw, salt, 32).toString('hex')}`;
export function verifyLogin(pw, stored) {
  const [kind, salt, hex] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hex) return false;
  const want = Buffer.from(hex, 'hex');
  const got = scryptSync(String(pw), salt, want.length);
  return timingSafeEqual(got, want);
}
/** Bumped whenever an account changes, so the server drops any sign-in it had remembered. */
export const accounts = { version: 0 };

const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const bad = (code, message, status = 422) => new AppError(status, code, message);

export const isAdmin = (db, id) => !!one(db, 'SELECT 1 AS x FROM person WHERE id = ? AND is_admin = 1 AND active = 1', id ?? '');

function requireAdmin(db, actorId) {
  if (!isAdmin(db, actorId)) throw bad('forbidden', 'ทำได้เฉพาะผู้ดูแลระบบ (Admin)', 403);
}

function cleanName(v, max = 80) {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s || s.length > max) throw bad('bad_name', `ต้องระบุชื่อ 1–${max} ตัวอักษร`);
  return s;
}

function activeOrg(db, id) {
  const o = one(db, 'SELECT * FROM org_unit WHERE id = ?', String(id ?? ''));
  if (!o) throw bad('bad_org', 'ไม่พบหน่วยงานที่เลือก');
  if (!o.active) throw bad('org_inactive', `${o.name} ถูกปิดใช้งานแล้ว เลือกหน่วยงานอื่น`);
  return o;
}

function supervisorFor(db, personId, supervisorId) {
  if (supervisorId == null || supervisorId === '') return null;
  const s = getPerson(db, String(supervisorId));
  if (!s || !s.active) throw bad('bad_supervisor', 'ไม่พบหัวหน้างานที่เลือก หรือคนนั้นไม่ได้ทำงานอยู่แล้ว');
  // A person cannot sit above themselves, directly or through a chain.
  for (let cur = s.id, i = 0; cur && i < 50; i++) {
    if (cur === personId) throw bad('supervisor_loop', 'เลือกไม่ได้: คนนี้อยู่ใต้สายบังคับบัญชาของพนักงานคนนี้เอง');
    cur = one(db, 'SELECT supervisor_id FROM person WHERE id = ?', cur)?.supervisor_id;
  }
  return s.id;
}

export function overview(db, actorId) {
  requireAdmin(db, actorId);
  const orgs = all(db, 'SELECT id, name, parent_id AS parentId, active FROM org_unit ORDER BY name').map((o) => ({
    ...o, active: !!o.active,
    people: one(db, 'SELECT COUNT(*) AS n FROM person WHERE org_unit_id = ? AND left_at IS NULL', o.id).n,
    children: one(db, 'SELECT COUNT(*) AS n FROM org_unit WHERE parent_id = ?', o.id).n,
  }));
  const name = Object.fromEntries(all(db, 'SELECT id, display_name FROM person').map((p) => [p.id, p.display_name]));
  const people = all(db, 'SELECT * FROM person ORDER BY (left_at IS NOT NULL), display_name, id').map((p) => ({
    id: p.id, name: p.display_name, nickname: p.nickname || '', username: p.username || '', hasPassword: !!p.pass_hash, orgUnitId: p.org_unit_id, supervisorId: p.supervisor_id, supervisorName: name[p.supervisor_id] || null,
    active: !!p.active, isAdmin: !!p.is_admin, leftAt: p.left_at,
    openWork: one(db, "SELECT COUNT(*) AS n FROM work_item WHERE owner_id = ? AND status != 'done'", p.id).n,
    reports: one(db, 'SELECT COUNT(*) AS n FROM person WHERE supervisor_id = ? AND left_at IS NULL', p.id).n,
  }));
  return { orgs, people };
}

/** A company has no parent; a department sits under a company or another department. */
export function addOrg(db, actorId, { name, parentId } = {}) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const n = cleanName(name);
    const parent = parentId ? activeOrg(db, parentId) : null;
    if (one(db, 'SELECT 1 AS x FROM org_unit WHERE name = ? AND COALESCE(parent_id, \'\') = ?', n, parent?.id ?? '')) throw bad('duplicate', 'มีชื่อนี้อยู่แล้วในระดับเดียวกัน', 409);
    const id = nextId(db, 'org_unit', 'OU', 3);
    db.prepare('INSERT INTO org_unit (id, name, parent_id, active) VALUES (?,?,?,1)').run(id, n, parent?.id ?? null);
    audit(db, { actorId, action: 'admin_org_add', entityType: 'org_unit', entityId: id, after: { name: n, parent: parent?.id ?? null } });
    return { id };
  });
}

export function setOrgActive(db, actorId, id, active) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM org_unit WHERE id = ?', String(id));
    if (!o) throw bad('bad_org', 'ไม่พบหน่วยงานนี้', 404);
    db.prepare('UPDATE org_unit SET active = ? WHERE id = ?').run(active ? 1 : 0, o.id);
    audit(db, { actorId, action: active ? 'admin_org_activate' : 'admin_org_deactivate', entityType: 'org_unit', entityId: o.id, before: { active: !!o.active }, after: { active: !!active } });
    return { id: o.id };
  });
}

export function deleteOrg(db, actorId, id) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const o = one(db, 'SELECT * FROM org_unit WHERE id = ?', String(id));
    if (!o) throw bad('bad_org', 'ไม่พบหน่วยงานนี้', 404);
    const used = one(db, 'SELECT COUNT(*) AS n FROM person WHERE org_unit_id = ?', o.id).n + one(db, 'SELECT COUNT(*) AS n FROM org_unit WHERE parent_id = ?', o.id).n
      + one(db, 'SELECT COUNT(*) AS n FROM work_item WHERE org_unit_id = ?', o.id).n + one(db, 'SELECT COUNT(*) AS n FROM meeting WHERE org_unit_id = ?', o.id).n;
    try {
      if (used) throw new Error('in use');
      db.prepare("DELETE FROM role_assignment WHERE scope_type = 'org' AND scope_id = ?").run(o.id);
      db.prepare('DELETE FROM org_unit WHERE id = ?').run(o.id);
    } catch {
      throw bad('in_use', `ลบ ${o.name} ไม่ได้ เพราะยังมีพนักงาน หน่วยงานย่อย งาน หรือการประชุมอ้างถึง ให้ใช้ “ปิดใช้งาน” แทน`, 409);
    }
    audit(db, { actorId, action: 'admin_org_delete', entityType: 'org_unit', entityId: o.id, before: { name: o.name } });
    return { ok: true };
  });
}

export function addPerson(db, actorId, { name, nickname, orgUnitId, supervisorId } = {}) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const n = cleanName(name, 60);
    const nick = typeof nickname === 'string' ? nickname.trim().replace(/\s+/g, ' ').replace(/^คุณ/, '') : '';
    if (!nick || nick.length > 30) throw bad('bad_nickname', 'ต้องระบุชื่อเล่น 1–30 ตัวอักษร');
    if (one(db, 'SELECT 1 AS x FROM person WHERE lower(nickname) = lower(?) AND left_at IS NULL', nick)) throw bad('duplicate_nickname', `มีพนักงานที่ใช้ชื่อเล่น “${nick}” อยู่แล้ว ใช้ชื่อเล่นที่ไม่ซ้ำ เช่น เติมตัวย่อฝ่าย`, 409);
    const org = activeOrg(db, orgUnitId);
    const id = nextId(db, 'person', 'EMP', 3);
    const sup = supervisorFor(db, id, supervisorId);
    // The nickname is what colleagues say in a meeting, so it is also how a transcript names the person.
    db.prepare('INSERT INTO person (id, display_name, nickname, aliases, org_unit_id, supervisor_id) VALUES (?,?,?,?,?,?)')
      .run(id, n, nick, JSON.stringify([nick, `คุณ${nick}`].filter((x) => x !== n)), org.id, sup);
    audit(db, { actorId, action: 'admin_person_add', entityType: 'person', entityId: id, after: { name: n, nickname: nick, org: org.id, supervisor: sup } });
    return { id };
  });
}

function livePerson(db, id) {
  const p = getPerson(db, String(id));
  if (!p) throw bad('bad_person', 'ไม่พบพนักงานคนนี้', 404);
  if (p.left_at) throw bad('already_left', `${p.display_name} ลาออกไปแล้ว`, 409);
  return p;
}

/** Transfer to another department and/or supervisor. Work the person owns stays with them. */
export function movePerson(db, actorId, id, { orgUnitId, supervisorId } = {}) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = livePerson(db, id);
    const org = orgUnitId !== undefined && orgUnitId !== p.org_unit_id ? activeOrg(db, orgUnitId).id : p.org_unit_id;
    const sup = supervisorId !== undefined ? supervisorFor(db, p.id, supervisorId) : p.supervisor_id;
    if (org === p.org_unit_id && sup === p.supervisor_id) throw bad('no_change', 'ยังไม่ได้เปลี่ยนอะไร');
    db.prepare('UPDATE person SET org_unit_id = ?, supervisor_id = ? WHERE id = ?').run(org, sup, p.id);
    audit(db, { actorId, action: 'admin_person_move', entityType: 'person', entityId: p.id, before: { org: p.org_unit_id, supervisor: p.supervisor_id }, after: { org, supervisor: sup } });
    if (sup && sup !== p.supervisor_id) notify(db, sup, 'team_changed', null, `${p.display_name} ย้ายมาอยู่ในทีมของคุณ`);
    return { id: p.id };
  });
}

export function setPersonActive(db, actorId, id, active) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = livePerson(db, id);
    if (!active && p.id === actorId) throw bad('self', 'ปิดใช้งานบัญชีของตัวเองไม่ได้');
    db.prepare('UPDATE person SET active = ? WHERE id = ?').run(active ? 1 : 0, p.id);
    audit(db, { actorId, action: active ? 'admin_person_activate' : 'admin_person_deactivate', entityType: 'person', entityId: p.id, before: { active: !!p.active }, after: { active: !!active } });
    return { id: p.id };
  });
}

/**
 * Resignation. The person is closed off, their team reports to their supervisor, and every unfinished work item
 * they owned moves to that supervisor, marked with whom it came from. Finished work keeps its history.
 */
export function resignPerson(db, actorId, id) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = livePerson(db, id);
    if (p.id === actorId) throw bad('self', 'บันทึกการลาออกของตัวเองไม่ได้');
    const sup = p.supervisor_id && getPerson(db, p.supervisor_id);
    if (!sup || !sup.active) throw bad('no_supervisor', `${p.display_name} ยังไม่มีหัวหน้างานที่ทำงานอยู่ กำหนดหัวหน้างานก่อน เพื่อให้มีคนรับงานต่อ`);
    const open = all(db, "SELECT id, version FROM work_item WHERE owner_id = ? AND status != 'done'", p.id);
    for (const w of open) {
      db.prepare('UPDATE work_item SET owner_id = ?, inherited_from = ?, version = version + 1, updated_at = ? WHERE id = ?').run(sup.id, p.id, nowIso(), w.id);
      audit(db, { actorId, action: 'work_inherit', entityType: 'work_item', entityId: w.id, before: { owner_id: p.id, version: w.version }, after: { owner_id: sup.id, version: w.version + 1 }, note: `รับต่อจาก ${p.display_name} ที่ลาออก` });
    }
    const teamIds = all(db, 'SELECT id FROM person WHERE supervisor_id = ?', p.id).map((x) => x.id);
    const team = db.prepare('UPDATE person SET supervisor_id = ? WHERE supervisor_id = ?').run(sup.id, p.id).changes;
    db.prepare('UPDATE person SET active = 0, left_at = ? WHERE id = ?').run(nowIso(), p.id);
    audit(db, { actorId, action: 'admin_person_resign', entityType: 'person', entityId: p.id, after: { workMoved: open.length, teamMoved: team, to: sup.id, team: teamIds } });
    notify(db, sup.id, 'work_inherited', null, `${p.display_name} ลาออก งานที่ยังไม่เสร็จ ${open.length} งาน${team ? ` และลูกทีม ${team} คน` : ''} ย้ายมาอยู่กับคุณ`);
    return { id: p.id, workMoved: open.length, teamMoved: team, toId: sup.id, toName: sup.display_name };
  });
}

/** Set or change a person's own sign-in. A blank password keeps the current one; `clear` removes the account. */
export function setAccount(db, actorId, id, { username, password, clear } = {}) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = livePerson(db, id);
    accounts.version++;
    if (clear) {
      db.prepare('UPDATE person SET username = NULL, pass_hash = NULL WHERE id = ?').run(p.id);
      audit(db, { actorId, action: 'admin_account_clear', entityType: 'person', entityId: p.id, before: { username: p.username } });
      return { id: p.id, username: null };
    }
    const u = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(u)) throw bad('bad_username', 'ชื่อผู้ใช้ต้องเป็นอักษรอังกฤษตัวเล็ก ตัวเลข จุด ขีด หรือขีดล่าง ยาว 3–30 ตัว');
    if (one(db, 'SELECT 1 AS x FROM person WHERE lower(username) = ? AND id != ?', u, p.id)) throw bad('duplicate_username', `ชื่อผู้ใช้ “${u}” มีคนใช้แล้ว`, 409);
    const pw = typeof password === 'string' ? password : '';
    if (!pw && !p.pass_hash) throw bad('bad_password', 'ต้องตั้งรหัสผ่านอย่างน้อย 8 ตัวอักษร');
    if (pw && (pw.length < 8 || pw.length > 100)) throw bad('bad_password', 'รหัสผ่านต้องยาว 8–100 ตัวอักษร');
    db.prepare('UPDATE person SET username = ?, pass_hash = ? WHERE id = ?').run(u, pw ? hashPassword(pw) : p.pass_hash, p.id);
    audit(db, { actorId, action: 'admin_account_set', entityType: 'person', entityId: p.id, before: { username: p.username }, after: { username: u, passwordChanged: !!pw } });
    return { id: p.id, username: u };
  });
}

/**
 * Undo a resignation. The person is active again and takes back the work that was handed over and is still unfinished;
 * work the supervisor already finished or passed to someone else stays where it is. Their former team returns too,
 * unless a member has since been moved elsewhere.
 */
export function unresignPerson(db, actorId, id) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = getPerson(db, String(id));
    if (!p) throw bad('bad_person', 'ไม่พบพนักงานคนนี้', 404);
    if (!p.left_at) throw bad('not_left', `${p.display_name} ไม่ได้อยู่ในสถานะลาออก`, 409);
    const last = one(db, "SELECT after FROM audit_event WHERE action = 'admin_person_resign' AND entity_id = ? ORDER BY id DESC LIMIT 1", p.id);
    const was = last ? JSON.parse(last.after || '{}') : {};
    const back = all(db, "SELECT id, owner_id, version FROM work_item WHERE inherited_from = ? AND status != 'done' AND owner_id = ?", p.id, was.to ?? p.supervisor_id ?? '');
    for (const w of back) {
      db.prepare('UPDATE work_item SET owner_id = ?, inherited_from = NULL, version = version + 1, updated_at = ? WHERE id = ?').run(p.id, nowIso(), w.id);
      audit(db, { actorId, action: 'work_return_owner', entityType: 'work_item', entityId: w.id, before: { owner_id: w.owner_id, version: w.version }, after: { owner_id: p.id, version: w.version + 1 }, note: `คืนให้ ${p.display_name} หลังยกเลิกการลาออก` });
    }
    let team = 0;
    for (const m of Array.isArray(was.team) ? was.team : []) team += db.prepare('UPDATE person SET supervisor_id = ? WHERE id = ? AND supervisor_id = ? AND left_at IS NULL').run(p.id, String(m), was.to ?? '').changes;
    db.prepare('UPDATE person SET active = 1, left_at = NULL WHERE id = ?').run(p.id);
    const kept = one(db, 'SELECT COUNT(*) AS n FROM work_item WHERE inherited_from = ?', p.id).n;
    audit(db, { actorId, action: 'admin_person_unresign', entityType: 'person', entityId: p.id, after: { workReturned: back.length, workKept: kept, teamReturned: team } });
    notify(db, p.id, 'work_returned_owner', null, `ยกเลิกการลาออกแล้ว งาน ${back.length} งานกลับมาอยู่กับคุณ`);
    if (was.to) notify(db, String(was.to), 'work_returned_owner', null, `ยกเลิกการลาออกของ ${p.display_name} แล้ว งาน ${back.length} งานโอนกลับไปให้เจ้าของเดิม`);
    return { id: p.id, workReturned: back.length, workKept: kept, teamReturned: team };
  });
}

/** Only for a record added by mistake: refused as soon as anything refers to the person. */
export function deletePerson(db, actorId, id) {
  requireAdmin(db, actorId);
  return tx(db, () => {
    const p = getPerson(db, String(id));
    if (!p) throw bad('bad_person', 'ไม่พบพนักงานคนนี้', 404);
    if (p.id === actorId) throw bad('self', 'ลบบัญชีของตัวเองไม่ได้');
    const n = (sql) => one(db, sql, p.id).n;
    const used = n('SELECT COUNT(*) AS n FROM work_item WHERE owner_id = ?') + n('SELECT COUNT(*) AS n FROM work_item WHERE inherited_from = ?')
      + n('SELECT COUNT(*) AS n FROM role_assignment WHERE person_id = ?') + n('SELECT COUNT(*) AS n FROM audit_event WHERE actor_id = ?')
      + n('SELECT COUNT(*) AS n FROM person WHERE supervisor_id = ?') + one(db, 'SELECT COUNT(*) AS n FROM proposal WHERE reviewer_id = ? OR owner_id = ? OR decided_by = ?', p.id, p.id, p.id).n
      + n('SELECT COUNT(*) AS n FROM work_comment WHERE author_id = ?');
    try {
      if (used) throw new Error('in use');
      db.prepare('DELETE FROM notification WHERE person_id = ?').run(p.id);
      db.prepare('DELETE FROM person WHERE id = ?').run(p.id);
    } catch {
      throw bad('in_use', `ลบ ${p.display_name} ไม่ได้ เพราะมีงาน บทบาท ลูกทีม หรือประวัติอ้างถึง ให้ใช้ “ปิดใช้งาน” หรือ “ลาออก” แทน`, 409);
    }
    audit(db, { actorId, action: 'admin_person_delete', entityType: 'person', entityId: p.id, before: { name: p.display_name } });
    return { ok: true };
  });
}
