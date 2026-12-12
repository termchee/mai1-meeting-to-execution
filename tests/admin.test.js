// Directory administration: admin-only writes, transfer, resignation hand-over, safe delete.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as admin from '../src/admin.js';
import * as views from '../src/views.js';
import { caught, count, freshDb, work } from './helpers/util.js';

const person = (db, id) => db.prepare('SELECT * FROM person WHERE id = ?').get(id);

test('ADM-01 seed: one company above every department, an admin account, default reporting lines', () => {
  const db = freshDb();
  const roots = db.prepare('SELECT id FROM org_unit WHERE parent_id IS NULL').all().map((r) => r.id);
  assert.deepEqual(roots, ['O-CO']);
  assert.equal(admin.isAdmin(db, 'U-ADMIN'), true);
  assert.equal(admin.isAdmin(db, 'U-MGR'), false);
  assert.equal(person(db, 'U-MGR').supervisor_id === 'U-MGR', false);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM person WHERE supervisor_id = 'U-MGR'").get().n > 0);
});

test('ADM-02 only an admin can read or change the directory, and nothing is written when refused', () => {
  const db = freshDb();
  const before = [count(db, 'person'), count(db, 'org_unit'), count(db, 'audit_event')];
  for (const fn of [
    () => admin.overview(db, 'U-MGR'), () => admin.addPerson(db, 'U-MGR', { name: 'คุณทดสอบ', orgUnitId: 'O-PROD' }),
    () => admin.addOrg(db, 'U-COORD', { name: 'ฝ่ายใหม่', parentId: 'O-CO' }), () => admin.resignPerson(db, 'U-MGR', 'U-ART'),
    () => admin.movePerson(db, null, 'U-ART', { orgUnitId: 'O-PROD' }), () => admin.deletePerson(db, 'U-HEAD', 'U-ART'),
  ]) assert.equal(caught(fn)?.status, 403);
  assert.deepEqual([count(db, 'person'), count(db, 'org_unit'), count(db, 'audit_event')], before);
});

test('ADM-03 add company, department and employee; duplicates, bad names and closed units are refused', () => {
  const db = freshDb();
  const co = admin.addOrg(db, 'U-ADMIN', { name: 'บริษัทสมมติ สอง' }).id;
  const dep = admin.addOrg(db, 'U-ADMIN', { name: 'แผนกคลังสินค้า', parentId: co }).id;
  assert.equal(caught(() => admin.addOrg(db, 'U-ADMIN', { name: 'แผนกคลังสินค้า', parentId: co }))?.code, 'duplicate');
  assert.equal(caught(() => admin.addOrg(db, 'U-ADMIN', { name: '   ' }))?.code, 'bad_name');
  const id = admin.addPerson(db, 'U-ADMIN', { name: 'สมมติ ทดสอบ', nickname: 'มุติ', orgUnitId: dep, supervisorId: 'U-MGR' }).id;
  assert.deepEqual([person(db, id).org_unit_id, person(db, id).supervisor_id, person(db, id).active], [dep, 'U-MGR', 1]);
  assert.ok(views.refData(db).people.some((p) => p.id === id && p.supervisorId === 'U-MGR'));
  assert.equal(caught(() => admin.addPerson(db, 'U-ADMIN', { name: 'อีกคน', nickname: 'มุติ', orgUnitId: dep }))?.code, 'duplicate_nickname');
  assert.equal(caught(() => admin.addPerson(db, 'U-ADMIN', { name: 'อีกคน', orgUnitId: dep }))?.code, 'bad_nickname');
  admin.setOrgActive(db, 'U-ADMIN', dep, false);
  assert.equal(caught(() => admin.addPerson(db, 'U-ADMIN', { name: 'คุณสอง', nickname: 'สอง', orgUnitId: dep }))?.code, 'org_inactive');
  assert.equal(caught(() => admin.addPerson(db, 'U-ADMIN', { name: 'คุณสอง', nickname: 'สอง', orgUnitId: 'O-NOPE' }))?.code, 'bad_org');
  assert.equal(caught(() => admin.deleteOrg(db, 'U-ADMIN', dep))?.code, 'in_use');
  assert.equal(caught(() => admin.deleteOrg(db, 'U-ADMIN', 'O-PROD'))?.code, 'in_use');
  admin.deletePerson(db, 'U-ADMIN', id);
  admin.deleteOrg(db, 'U-ADMIN', dep);
  assert.equal(db.prepare('SELECT 1 AS x FROM org_unit WHERE id = ?').get(dep), undefined);
  assert.equal(caught(() => admin.deletePerson(db, 'U-ADMIN', 'U-ART'))?.code, 'in_use');
});

test('ADM-04 transfer changes department and supervisor, keeps the work, and refuses a reporting loop', () => {
  const db = freshDb();
  const mine = db.prepare("SELECT COUNT(*) AS n FROM work_item WHERE owner_id = 'U-ART'").get().n;
  admin.movePerson(db, 'U-ADMIN', 'U-ART', { orgUnitId: 'O-IT', supervisorId: 'U-MGR' });
  assert.deepEqual([person(db, 'U-ART').org_unit_id, person(db, 'U-ART').supervisor_id], ['O-IT', 'U-MGR']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM work_item WHERE owner_id = 'U-ART'").get().n, mine);
  assert.equal(caught(() => admin.movePerson(db, 'U-ADMIN', 'U-ART', { orgUnitId: 'O-IT', supervisorId: 'U-MGR' }))?.code, 'no_change');
  assert.equal(caught(() => admin.movePerson(db, 'U-ADMIN', 'U-MGR', { supervisorId: 'U-ART' }))?.code, 'supervisor_loop');
  assert.equal(caught(() => admin.movePerson(db, 'U-ADMIN', 'U-ART', { supervisorId: 'U-ART' }))?.code, 'supervisor_loop');
  assert.ok(views.home(db, 'U-MGR', '2026-12-08').team.some((m) => m.id === 'U-ART'));
});

test('ADM-05 resignation: unfinished work and the team go to the supervisor, marked; finished work and history stay', () => {
  const db = freshDb();
  admin.movePerson(db, 'U-ADMIN', 'U-ART', { supervisorId: 'U-MGR' });
  admin.movePerson(db, 'U-ADMIN', 'U-MAY', { supervisorId: 'U-ART' });
  const open = db.prepare("SELECT id, version FROM work_item WHERE owner_id = 'U-ART' AND status != 'done'").all();
  assert.ok(open.length > 0);
  db.prepare("INSERT INTO work_item (id, title, owner_id, org_unit_id, type, status, no_deadline, version, created_at, updated_at) SELECT 'W-DONE', 'งานที่เสร็จแล้ว', 'U-ART', org_unit_id, 'ad_hoc', 'done', 1, 1, created_at, updated_at FROM work_item LIMIT 1").run();
  const r = admin.resignPerson(db, 'U-ADMIN', 'U-ART');
  assert.deepEqual([r.workMoved, r.teamMoved, r.toId], [open.length, 1, 'U-MGR']);
  for (const w of open) assert.deepEqual([work(db, w.id).owner_id, work(db, w.id).inherited_from, work(db, w.id).version], ['U-MGR', 'U-ART', w.version + 1]);
  assert.deepEqual([work(db, 'W-DONE').owner_id, work(db, 'W-DONE').inherited_from], ['U-ART', null]);
  assert.equal(person(db, 'U-MAY').supervisor_id, 'U-MGR');
  assert.ok(person(db, 'U-ART').left_at && person(db, 'U-ART').active === 0);
  assert.equal(views.refData(db).people.some((p) => p.id === 'U-ART'), false);
  const row = views.workList(db, {}).find((w) => w.id === open[0].id);
  assert.deepEqual([row.inheritedFromId, row.inheritedFromName, row.ownerId], ['U-ART', person(db, 'U-ART').display_name, 'U-MGR']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action = 'work_inherit'").get().n, open.length);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notification WHERE person_id = 'U-MGR' AND kind = 'work_inherited'").get().n, 1);
  assert.equal(caught(() => admin.resignPerson(db, 'U-ADMIN', 'U-ART'))?.code, 'already_left');
  // Undo: unfinished work and the team come back; what the supervisor finished meanwhile stays with the supervisor.
  db.prepare("UPDATE work_item SET status = 'done' WHERE id = ?").run(open[0].id);
  const u = admin.unresignPerson(db, 'U-ADMIN', 'U-ART');
  assert.deepEqual([u.workReturned, u.workKept, u.teamReturned], [open.length - 1, 1, 1]);
  assert.deepEqual([work(db, open[0].id).owner_id, work(db, open[0].id).inherited_from], ['U-MGR', 'U-ART']);
  for (const w of open.slice(1)) assert.deepEqual([work(db, w.id).owner_id, work(db, w.id).inherited_from, work(db, w.id).version], ['U-ART', null, w.version + 2]);
  assert.deepEqual([person(db, 'U-ART').active, person(db, 'U-ART').left_at, person(db, 'U-MAY').supervisor_id], [1, null, 'U-ART']);
  assert.equal(caught(() => admin.unresignPerson(db, 'U-ADMIN', 'U-ART'))?.code, 'not_left');
  assert.equal(caught(() => admin.unresignPerson(db, 'U-MGR', 'U-ART'))?.status, 403);
});

test('ADM-06 resignation without an active supervisor is refused and changes nothing; an admin cannot remove themselves', () => {
  const db = freshDb();
  db.prepare("UPDATE person SET supervisor_id = NULL WHERE id = 'U-ART'").run();
  assert.equal(caught(() => admin.resignPerson(db, 'U-ADMIN', 'U-ART'))?.code, 'no_supervisor');
  assert.equal(person(db, 'U-ART').active, 1);
  for (const fn of [() => admin.resignPerson(db, 'U-ADMIN', 'U-ADMIN'), () => admin.setPersonActive(db, 'U-ADMIN', 'U-ADMIN', false), () => admin.deletePerson(db, 'U-ADMIN', 'U-ADMIN')]) assert.equal(caught(fn)?.code, 'self');
});

test('ADM-07 accounts: user name rules, unique names, password length, admin only, clear', () => {
  const db = freshDb();
  assert.equal(caught(() => admin.setAccount(db, 'U-MGR', 'U-ART', { username: 'art', password: 'long-enough-1' }))?.status, 403);
  assert.equal(caught(() => admin.setAccount(db, 'U-ADMIN', 'U-ART', { username: 'อาร์ต', password: 'long-enough-1' }))?.code, 'bad_username');
  assert.equal(caught(() => admin.setAccount(db, 'U-ADMIN', 'U-ART', { username: 'art', password: 'short' }))?.code, 'bad_password');
  assert.equal(caught(() => admin.setAccount(db, 'U-ADMIN', 'U-ART', { username: 'art' }))?.code, 'bad_password');
  admin.setAccount(db, 'U-ADMIN', 'U-ART', { username: 'Art', password: 'long-enough-1' });
  assert.equal(caught(() => admin.setAccount(db, 'U-ADMIN', 'U-MAY', { username: 'art', password: 'long-enough-2' }))?.code, 'duplicate_username');
  const row = person(db, 'U-ART');
  assert.equal(row.username, 'art');
  assert.equal(admin.verifyLogin('long-enough-1', row.pass_hash), true);
  assert.equal(admin.verifyLogin('long-enough-2', row.pass_hash), false);
  admin.setAccount(db, 'U-ADMIN', 'U-ART', { username: 'art2' });
  assert.equal(admin.verifyLogin('long-enough-1', person(db, 'U-ART').pass_hash), true);
  const seen = admin.overview(db, 'U-ADMIN').people.find((p) => p.id === 'U-ART');
  assert.deepEqual([seen.username, seen.hasPassword, 'pass_hash' in seen], ['art2', true, false]);
  admin.setAccount(db, 'U-ADMIN', 'U-ART', { clear: true });
  assert.deepEqual([person(db, 'U-ART').username, person(db, 'U-ART').pass_hash], [null, null]);
});
