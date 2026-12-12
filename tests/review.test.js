// Review, authority, apply, idempotency, locking. AT numbers refer to handover/ACCEPTANCE_TESTS.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as review from '../src/review.js';
import { getProposal } from '../src/store.js';
import * as views from '../src/views.js';
import { approve, caught, count, freshDb, importFixture, key, prop, work } from './helpers/util.js';

const run = promisify(execFile);
const kpiState = (db, id) => ({
  actual: db.prepare('SELECT value FROM kpi_measurement WHERE kpi_id = ? ORDER BY id DESC LIMIT 1').get(id)?.value,
  targets: db.prepare('SELECT period, value, version FROM kpi_target WHERE kpi_id = ? ORDER BY id').all(id).map((x) => ({ ...x })),
  measurements: db.prepare('SELECT COUNT(*) AS n FROM kpi_measurement WHERE kpi_id = ?').get(id).n,
});
const template = (db, id) => db.prepare('SELECT * FROM routine_template WHERE id = ?').get(id);

test('AT-02 fixture A regression: two confirmations add exactly one task and patch DTY-12 in place', () => {
  const db = freshDb();
  const r = importFixture(db, 'A');
  assert.equal(r.created, 4);
  const s = (k) => prop(db, r.revisionId, k);
  assert.deepEqual([s('S01').kind, s('S01').owner_id, s('S01').due_date, s('S01').project_id], ['create_task', 'U-MAY', '2026-12-09', 'P-DEMO']);
  assert.deepEqual([s('S03').kind, s('S03').target_id, s('S03').patch], ['update_task', 'DTY-12', { dueDate: '2026-12-11' }]);
  assert.equal(s('S05').kind, 'record_idea');
  assert.deepEqual([s('S06').kind, s('S06').state], ['ask_clarification', 'pending_clarification']);
  assert.equal(count(db, 'work_item'), 6, 'nothing is created before a human confirms');
  const kpiBefore = kpiState(db, 'K-A1');
  const dtyBefore = work(db, 'DTY-12');

  const created = approve(db, r.revisionId, 'S01', 'U-HEAD');
  approve(db, r.revisionId, 'S03', 'U-HEAD');
  assert.equal(count(db, 'work_item'), 7, 'exactly one new task');
  const w = work(db, created.result.id);
  assert.deepEqual([w.id, w.owner_id, w.project_id, w.due_date, w.type, w.status], ['DTY-13', 'U-MAY', 'P-DEMO', '2026-12-09', 'project_task', 'todo']);
  const dty = work(db, 'DTY-12');
  assert.deepEqual([dty.id, dty.due_date, dty.owner_id, dty.status, dty.version], ['DTY-12', '2026-12-11', dtyBefore.owner_id, dtyBefore.status, dtyBefore.version + 1]);
  assert.deepEqual(kpiState(db, 'K-A1'), kpiBefore);
  assert.equal(kpiBefore.actual, 92.4);
  assert.equal(count(db, 'idea'), 0, 'S05 stays a proposal until someone saves it');
  assert.equal(s('S06').state, 'pending_clarification', 'S06 did not block the other two');
  // Same record from the person view and the project view.
  const mine = views.workList(db, { ownerId: 'U-MAY' }).find((x) => x.id === 'DTY-13');
  const proj = views.workList(db, { projectId: 'P-DEMO' }).find((x) => x.id === 'DTY-13');
  assert.deepEqual(mine, proj);
  // The coordinator turns S06 into a task; the project owner must still assign a person and a date.
  const conv = review.edit(db, s('S06').id, s('S06').revision, 'U-COORD', { kind: 'create_task' });
  assert.deepEqual([conv.state, conv.reviewer_id, conv.pending_reasons], ['pending_review', 'U-HEAD', ['owner_missing', 'due_missing']]);
});

test('AT-14 routine occurrences are separate records; closing one touches neither the other nor the template', () => {
  const db = freshDb();
  const tplBefore = template(db, 'RT-A1SUM');
  const other = work(db, 'RA-1204');
  const w = work(db, 'RA-1211');
  review.setWorkStatus(db, 'RA-1211', 'U-MAY', { status: 'done', version: w.version });
  assert.equal(work(db, 'RA-1211').status, 'review', 'the owner hands it in; it is not done until the delegator accepts');
  review.setWorkStatus(db, 'RA-1211', 'U-HEAD', { status: 'done', version: w.version + 1 });
  assert.equal(work(db, 'RA-1211').status, 'done');
  assert.deepEqual(work(db, 'RA-1204'), other);
  assert.deepEqual(template(db, 'RT-A1SUM'), tplBefore);
  assert.throws(() => db.prepare("INSERT INTO work_item (id,title,owner_id,org_unit_id,routine_template_id,period_key,type,status,due_date,created_at,updated_at) VALUES ('X','x','U-MAY','O-DTY','RT-A1SUM','2026-12-11','routine_occurrence','todo','2026-12-11','t','t')").run(), /UNIQUE/);

  const r = importFixture(db, 'B');
  const tB = template(db, 'RT-INSPECT');
  const r1204 = work(db, 'R-1204');
  approve(db, r.revisionId, 'B13', 'U-PROC');
  const occ = work(db, 'R-1211');
  assert.deepEqual([occ.due_date, occ.period_key, occ.status, occ.owner_id], ['2026-12-12', '2026-12-11', 'todo', 'U-MECH']);
  assert.deepEqual(work(db, 'R-1204'), r1204);
  assert.deepEqual(template(db, 'RT-INSPECT'), tB);
});

test('AT-04 unassigned work stays a proposal until the right role assigns a person', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  for (const [k, reviewer] of [['B05', 'U-PM'], ['B06', 'U-MGR']]) {
    const p = prop(db, r.revisionId, k);
    assert.deepEqual(p.pending_reasons, ['owner_missing']);
    assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, reviewer)).code, 'not_ready');
    assert.equal(caught(() => review.edit(db, p.id, p.revision, 'U-OTHER', { ownerId: 'U-ART2' })).status, 403, 'someone outside the meeting cannot fill in the executor');
    assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-MAC')).status, 403, 'the facilitator still cannot confirm');
    assert.equal(caught(() => review.edit(db, p.id, p.revision, reviewer, { ownerId: 'U-NOBODY' })).code, 'bad_owner');
  }
  assert.equal(count(db, 'work_item'), 6);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM work_item WHERE owner_id IS NULL').get().n, 0);

  let p = prop(db, r.revisionId, 'B05');
  p = review.edit(db, p.id, p.revision, 'U-PM', { ownerId: 'U-ART2' });
  assert.equal(p.reviewer_id, 'U-PM', 'assigning does not bounce the item to another queue');
  const a = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-PM');
  assert.deepEqual([work(db, a.result.id).owner_id, work(db, a.result.id).project_id, work(db, a.result.id).due_date, work(db, a.result.id).type], ['U-ART2', 'P-ROUTE', '2026-12-10', 'project_task']);

  p = prop(db, r.revisionId, 'B06');
  p = review.edit(db, p.id, p.revision, 'U-MGR', { ownerId: 'U-MECH' });
  const b = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-MGR');
  const w = work(db, b.result.id);
  assert.deepEqual([w.owner_id, w.project_id, w.org_unit_id, w.due_date, w.type], ['U-MECH', null, 'O-PROD', '2026-12-14', 'ad_hoc']);
  assert.equal(count(db, 'work_item'), 8);
});

test('AT-05b a task without a date needs a date or an explicit, audited no-deadline decision', () => {
  const db = freshDb();
  const r = importFixture(db, 'A');
  const s06 = prop(db, r.revisionId, 'S06');
  let p = review.edit(db, s06.id, s06.revision, 'U-COORD', { kind: 'create_task' });
  p = review.edit(db, p.id, p.revision, 'U-HEAD', { ownerId: 'U-ART' });
  assert.deepEqual(p.pending_reasons, ['due_missing']);
  assert.equal(p.due_date, null, 'no date is made up');
  assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-HEAD')).code, 'not_ready');
  assert.equal(caught(() => review.edit(db, p.id, p.revision, 'U-HEAD', { dueDate: '2026-02-30' })).code, 'bad_date');
  assert.equal(caught(() => review.edit(db, p.id, p.revision, 'U-HEAD', { dueDate: 'พรุ่งนี้' })).code, 'bad_date');
  p = review.edit(db, p.id, p.revision, 'U-HEAD', { noDeadline: true });
  assert.equal(p.field_sources.due, 'user_no_deadline');
  const a = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-HEAD');
  assert.deepEqual([work(db, a.result.id).due_date, work(db, a.result.id).no_deadline], [null, 1]);
  assert.ok(views.auditList(db, { proposalId: p.id }).some((e) => e.action === 'edit' && /ไม่มีกำหนดส่ง/.test(JSON.stringify(e.after))));
});

test('AT-08 repeated confirmation returns the same receipt: one task, one successful apply event', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const p = prop(db, r.revisionId, 'B01');
  const k = key();
  const first = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: k }, 'U-CHAIR');
  const again = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: k }, 'U-CHAIR');
  const retry = review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-CHAIR');
  assert.equal(first.replayed, false);
  assert.deepEqual([again.replayed, again.receipt.id, again.result.id], [true, first.receipt.id, first.result.id]);
  assert.deepEqual([retry.replayed, retry.receipt.id], [true, first.receipt.id]);
  assert.equal(count(db, 'work_item'), 7);
  assert.equal(count(db, 'apply_receipt'), 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action='apply' AND result='ok' AND proposal_id = ?").get(p.id).n, 1);
  // A key that already confirmed one proposal cannot confirm a different one.
  const other = prop(db, r.revisionId, 'B10');
  assert.equal(caught(() => review.apply(db, { proposalId: other.id, revision: other.revision, idempotencyKey: k }, 'U-CHAIR')).code, 'idempotency_key_reused');
  assert.equal(caught(() => review.apply(db, { proposalId: other.id, revision: other.revision, idempotencyKey: 'short' }, 'U-CHAIR')).code, 'bad_key');
  // A stale proposal revision is refused.
  assert.equal(caught(() => review.apply(db, { proposalId: other.id, revision: other.revision + 5, idempotencyKey: key() }, 'U-CHAIR')).code, 'stale_revision');
  assert.equal(count(db, 'decision'), 0);
});

test('AT-08c genuinely concurrent confirmations from separate processes yield one receipt and one task', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mai1-conc-'));
  const dbPath = join(dir, 'demo.db');
  try {
    const db = freshDb(dbPath);
    const r = importFixture(db, 'B');
    const p = prop(db, r.revisionId, 'B01');
    const worker = fileURLToPath(new URL('./helpers/apply-worker.mjs', import.meta.url));
    const startAt = Date.now() + 1500;
    const outs = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      run(process.execPath, ['--disable-warning=ExperimentalWarning', worker, dbPath, p.id, String(p.revision), 'U-CHAIR', `concurrent-key-${i}-${Date.now()}`, String(startAt)])));
    const results = outs.map((o) => JSON.parse(o.stdout.trim()));
    assert.ok(results.every((x) => x.ok), JSON.stringify(results));
    assert.equal(results.filter((x) => !x.replayed).length, 1, 'exactly one process performed the write');
    assert.equal(new Set(results.map((x) => x.receiptId)).size, 1);
    assert.equal(new Set(results.map((x) => x.resultId)).size, 1);
    assert.equal(count(db, 'work_item'), 7);
    assert.equal(count(db, 'apply_receipt'), 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action='apply' AND result='ok'").get().n, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('AT-09 optimistic locking: a stale proposal is refused, nothing is overwritten, refresh forces a new review', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const p = prop(db, r.revisionId, 'B03');
  assert.equal(p.base_version, 1);
  review.setWorkStatus(db, 'W-ROUTE-12', 'U-ART2', { status: 'blocked', version: 1 });
  const e = caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-PM'));
  assert.deepEqual([e.status, e.code, e.extra.currentVersion], [409, 'version_conflict', 2]);
  const w = work(db, 'W-ROUTE-12');
  assert.deepEqual([w.due_date, w.status, w.version], ['2026-12-10', 'blocked', 2]);
  assert.equal(getProposal(db, p.id).state, 'pending_review', 'not marked approved');
  assert.equal(views.proposalView(db, getProposal(db, p.id), 'U-PM').target.stale, true);
  assert.equal(caught(() => review.refresh(db, p.id, 'U-OTHER')).status, 403);
  const fresh = review.refresh(db, p.id, 'U-PM');
  assert.deepEqual([fresh.base_version, fresh.revision], [2, p.revision + 1]);
  assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-PM')).code, 'stale_revision');
  review.apply(db, { proposalId: p.id, revision: fresh.revision, idempotencyKey: key() }, 'U-PM');
  const after = work(db, 'W-ROUTE-12');
  assert.deepEqual([after.due_date, after.status, after.owner_id, after.version], ['2026-12-11', 'blocked', 'U-ART2', 3]);
  assert.equal(caught(() => review.setWorkStatus(db, 'W-ROUTE-12', 'U-ART2', { status: 'done', version: 1 })).code, 'version_conflict');
});

test('AT-10 actors without role/scope are refused by the backend and nothing is written', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const snapshot = () => JSON.stringify(['work_item', 'change_request', 'decision', 'idea', 'apply_receipt', 'kpi_target', 'routine_template'].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()));
  const before = snapshot();
  for (const k of ['B01', 'B03', 'B05', 'B06', 'B07', 'B08', 'B09', 'B10', 'B11', 'B12', 'B13']) {
    const p = prop(db, r.revisionId, k);
    const e = caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-OTHER'));
    assert.ok(e && [403, 409, 422].includes(e.status), `${k} U-OTHER`);
    assert.equal(getProposal(db, p.id).state, p.state);
    assert.equal(caught(() => review.decide(db, p.id, p.revision, 'U-OTHER', { action: 'reject' })).status, 403, `${k} reject`);
    assert.equal(caught(() => review.edit(db, p.id, p.revision, 'U-OTHER', { title: 'แก้' })).status, 403, `${k} edit`);
    assert.equal(caught(() => review.redirect(db, p.id, p.revision, 'U-OTHER', { toPersonId: 'U-OTHER', reason: 'ขอรับเอง' })).status, 403, `${k} redirect`);
  }
  for (const k of ['B01', 'B03', 'B05', 'B06', 'B07', 'B08', 'B09', 'B10', 'B13']) {
    const p = prop(db, r.revisionId, k);
    const e = caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-MAC'));
    assert.equal(e?.status, 403, `${k} U-MAC`);
    assert.match(e.message, /ไม่มีอำนาจ/);
  }
  // An authority of a different scope is refused too, and so is an authority who is not the assigned reviewer.
  const b03 = prop(db, r.revisionId, 'B03');
  for (const actor of ['U-HEAD', 'U-PROC', 'U-KPI', 'U-MGR', 'U-CHAIR']) {
    assert.equal(caught(() => review.apply(db, { proposalId: b03.id, revision: b03.revision, idempotencyKey: key() }, actor)).status, 403, actor);
  }
  assert.equal(snapshot(), before);
  assert.ok(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action='apply' AND result='forbidden'").get().n >= 15, 'refusals are audited');
  assert.equal(views.proposalView(db, b03, 'U-MAC').permissions.canApply, false);
  assert.match(views.proposalView(db, b03, 'U-MAC').permissions.applyBlock, /คุณภูมิ/);
});

test('AT-15 routine change request and its implementation task are separate; the active template never changes', () => {
  for (const order of [['B07', 'B08'], ['B08', 'B07']]) {
    const db = freshDb();
    const r = importFixture(db, 'B');
    const tpl = template(db, 'RT-INSPECT');
    const actor = { B07: 'U-PROC', B08: 'U-CHAIR' };
    const res = Object.fromEntries(order.map((k) => [k, approve(db, r.revisionId, k, actor[k])]));
    const cr = db.prepare('SELECT * FROM change_request WHERE id = ?').get(res.B07.result.id);
    const w = work(db, res.B08.result.id);
    assert.deepEqual([cr.kind, cr.status, cr.target_id, cr.effective_date, cr.implementation_work_item_id], ['routine_change', 'approved_not_implemented', 'RT-INSPECT', null, w.id], order.join('>'));
    assert.deepEqual([w.owner_id, w.type, w.project_id, w.due_date, w.change_request_id], ['U-MECH', 'ad_hoc', null, '2026-12-15', cr.id]);
    assert.deepEqual(template(db, 'RT-INSPECT'), tpl, 'template row untouched');
    assert.equal(count(db, 'routine_template'), 2);
    review.setWorkStatus(db, w.id, 'U-MECH', { status: 'done', version: w.version });
    review.setWorkStatus(db, w.id, views.workView(db, getWorkRow(db, w.id)).delegatorId, { status: 'done', version: w.version + 1 });
    assert.equal(db.prepare('SELECT status FROM change_request WHERE id = ?').get(cr.id).status, 'approved_not_implemented', 'finishing the task does not roll the change out');
    assert.deepEqual(template(db, 'RT-INSPECT'), tpl);
    const rec = views.records(db).changeRequests[0];
    assert.deepEqual([rec.status, rec.implementationWorkItemId, rec.implementationStatus], ['approved_not_implemented', w.id, 'done']);
  }
});

test('AT-16 KPI target request never edits target or actual; finishing work does not move the KPI', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const before = kpiState(db, 'K-ROUTE');
  assert.deepEqual([before.actual, before.targets], [92.4, [{ period: '2027', value: 95, version: 1 }]]);
  const res = approve(db, r.revisionId, 'B09', 'U-KPI');
  const cr = db.prepare('SELECT * FROM change_request WHERE id = ?').get(res.result.id);
  assert.deepEqual([cr.kind, cr.status, JSON.parse(cr.proposed_state).proposedTarget, JSON.parse(cr.current_state).target], ['kpi_target_change', 'approved_not_implemented', 96, 95]);
  assert.deepEqual(kpiState(db, 'K-ROUTE'), before);
  for (const w of db.prepare("SELECT * FROM work_item WHERE status != 'done'").all()) {
    db.prepare("UPDATE work_item SET status='done' WHERE id = ?").run(w.id);
  }
  review.setWorkStatus(db, 'R-1211', 'U-MECH', { status: 'in_progress', version: 1 });
  assert.deepEqual(kpiState(db, 'K-ROUTE'), before);
  const k = views.context(db).kpis.find((x) => x.id === 'K-ROUTE');
  assert.deepEqual([k.targets[0].value, k.measurements[0].value, k.pendingTargetRequests.length], [95, 92.4, 1]);
});

test('AT-17 decision is logged, idea is saved only when reviewed, unclear item stays pending; none creates a task', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  approve(db, r.revisionId, 'B10', 'U-CHAIR');
  approve(db, r.revisionId, 'B11', 'U-MAC');
  assert.deepEqual([count(db, 'decision'), count(db, 'idea'), count(db, 'work_item'), count(db, 'project')], [1, 1, 6, 2]);
  const b12 = prop(db, r.revisionId, 'B12');
  assert.equal(caught(() => review.apply(db, { proposalId: b12.id, revision: b12.revision, idempotencyKey: key() }, 'U-MAC')).status, 422);
  assert.equal(getProposal(db, b12.id).state, 'pending_routing');
  const rec = views.records(db);
  assert.equal(rec.decisions[0].text, 'ใช้แบบฟอร์ม A สำหรับรายงานการทดลองครั้งนี้');
  assert.deepEqual(rec.decisions[0].evidence.map((e) => e.seg), ['B10']);
});

test('AT-20 reject and defer create nothing; redirect needs a reason, an eligible target and a fresh review', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  let p = prop(db, r.revisionId, 'B01');
  assert.equal(caught(() => review.decide(db, p.id, p.revision, 'U-MAC', { action: 'reject' })).status, 403);
  p = review.decide(db, p.id, p.revision, 'U-CHAIR', { action: 'reject', note: 'ไม่ต้องทำแล้ว' });
  assert.equal(p.state, 'rejected');
  assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-CHAIR')).code, 'closed');
  let d = prop(db, r.revisionId, 'B10');
  d = review.decide(db, d.id, d.revision, 'U-CHAIR', { action: 'defer', note: 'รอประชุมหน้า' });
  assert.equal(d.state, 'deferred');
  assert.deepEqual([count(db, 'work_item'), count(db, 'decision')], [6, 0]);
  d = review.decide(db, d.id, d.revision, 'U-MAC', { action: 'reopen' });
  assert.deepEqual([d.state, d.reviewer_id], ['pending_review', 'U-CHAIR']);

  let b = prop(db, r.revisionId, 'B05');
  // A delegator who is not the facilitator still needs a reason and a target whose role covers the item.
  assert.equal(b.reviewer_id, 'U-PM');
  assert.equal(caught(() => review.redirect(db, b.id, b.revision, 'U-PM', { toPersonId: 'U-CHAIR', reason: '' })).code, 'bad_reason');
  assert.equal(caught(() => review.redirect(db, b.id, b.revision, 'U-PM', { toPersonId: 'U-OTHER', reason: 'ลองส่ง' })).code, 'no_authority');
  assert.equal(caught(() => review.redirect(db, b.id, b.revision, 'U-IT04', { toPersonId: 'U-OTHER', reason: 'ลองส่ง' })).status, 403);
  const oldRev = b.revision;
  b = review.redirect(db, b.id, b.revision, 'U-MAC', { toPersonId: 'U-CHAIR', reason: 'หัวหน้าประชุมขอเลือกคนเอง' });
  assert.deepEqual([b.reviewer_id, b.review_role, b.state, b.revision], ['U-CHAIR', 'decision_owner', 'pending_review', oldRev + 1]);
  assert.match(b.routing_reason, /หัวหน้าประชุมขอเลือกคนเอง/);
  assert.equal(caught(() => review.apply(db, { proposalId: b.id, revision: oldRev, idempotencyKey: key() }, 'U-CHAIR')).code, 'stale_revision');
  assert.equal(caught(() => review.edit(db, b.id, b.revision, 'U-PM', { ownerId: 'U-ART2' })).status, 403, 'previous reviewer lost the item');
  b = review.edit(db, b.id, b.revision, 'U-CHAIR', { ownerId: 'U-ART2' });
  review.apply(db, { proposalId: b.id, revision: b.revision, idempotencyKey: key() }, 'U-CHAIR');
  const ev = views.auditList(db, { proposalId: b.id }).find((e) => e.action === 'redirect');
  assert.deepEqual([ev.actorId, ev.before.reviewer, ev.after.reviewer, ev.note], ['U-MAC', 'U-PM', 'U-CHAIR', 'หัวหน้าประชุมขอเลือกคนเอง']);
});

test('AT-24 audit trail: source revision and segments, actor, before/after, time, receipt; no transcript text', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const p = prop(db, r.revisionId, 'B03');
  const res = approve(db, r.revisionId, 'B03', 'U-PM');
  const ev = views.auditList(db, { proposalId: p.id }).find((e) => e.action === 'apply' && e.result === 'ok');
  assert.equal(ev.actorId, 'U-PM');
  assert.deepEqual(ev.evidence, { revision: r.revisionId, segments: ['B03', 'B04'], userEvidence: [] });
  assert.deepEqual([ev.before.due_date, ev.after.due_date, ev.before.version, ev.after.version], ['2026-12-10', '2026-12-11', 1, 2]);
  assert.ok(!Number.isNaN(Date.parse(ev.at)));
  assert.equal(ev.idempotencyKey, res.receipt.idempotency_key);
  assert.match(ev.note, new RegExp(res.receipt.id));
  const dump = JSON.stringify(db.prepare('SELECT * FROM audit_event').all());
  assert.doesNotMatch(dump, /ต้องรอผลแล็บ|ตกลงเลื่อน W-ROUTE-12/, 'audit rows reference segments instead of copying transcript text');
  const d = views.workDetail(db, 'W-ROUTE-12');
  assert.deepEqual(d.trail[0].evidence.map((e) => e.seg), ['B03', 'B04']);
  assert.equal(d.trail[0].receipt.id, res.receipt.id);
});

test('batch confirmation reports every item separately', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const items = ['B01', 'B08', 'B10', 'B05'].map((k) => { const p = prop(db, r.revisionId, k); return { proposalId: p.id, revision: p.revision, idempotencyKey: key() }; });
  const out = review.applyBatch(db, items, 'U-CHAIR');
  assert.deepEqual(out.map((x) => x.ok), [true, true, true, false]);
  assert.equal(out[3].code, 'forbidden');
  assert.deepEqual([count(db, 'work_item'), count(db, 'decision')], [8, 1]);
});

test('UX comments, in-app notices, search and home summary stay inside the local database', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const notices = (id) => views.home(db, id, '2026-12-07').notices.map((n) => n.kind);

  approve(db, r.revisionId, 'B01', 'U-CHAIR');
  assert.deepEqual(notices('U-MAY2'), ['work_assigned'], 'new owner is told once');
  assert.deepEqual(notices('U-CHAIR'), [], 'the approver is not notified about their own action');

  assert.equal(caught(() => review.addComment(db, 'W-ROUTE-13', 'U-CHAIR', { body: '   ' })).code, 'empty_comment');
  assert.equal(caught(() => review.addComment(db, 'W-ROUTE-13', 'U-CHAIR', { body: 'ก'.repeat(1001) })).code, 'comment_too_long');
  assert.equal(caught(() => review.addComment(db, 'NOPE', 'U-CHAIR', { body: 'x' })).code, 'not_found');
  review.addComment(db, 'W-ROUTE-13', 'U-CHAIR', { body: ' <img src=x onerror=1> ขอความคืบหน้า ' });
  review.addComment(db, 'W-ROUTE-13', 'U-MAY2', { body: 'กำลังดึงข้อมูล' });
  const d = views.workDetail(db, 'W-ROUTE-13');
  assert.deepEqual(d.comments.map((c) => [c.authorId, c.body]), [['U-CHAIR', '<img src=x onerror=1> ขอความคืบหน้า'], ['U-MAY2', 'กำลังดึงข้อมูล']]);
  assert.deepEqual(notices('U-MAY2'), ['comment', 'work_assigned'], 'own comment does not notify the owner');
  assert.equal(d.audit.filter((a) => a.action === 'comment').length, 2);
  assert.ok(!JSON.stringify(d.audit).includes('ขอความคืบหน้า'), 'comment text is not copied into the audit trail');

  const home = views.home(db, 'U-MAY2', '2026-12-10');
  assert.equal(home.unread, 2);
  assert.deepEqual(home.work.map((w) => [w.id, w.overdue]), [['W-ROUTE-13', true]]);
  assert.equal(views.home(db, 'U-MAY2', '2026-12-09').work[0].overdue, false, 'due today is not overdue');
  views.markNoticesRead(db, 'U-MAY2');
  assert.equal(views.home(db, 'U-MAY2', '2026-12-10').unread, 0);
  assert.equal(views.home(db, 'U-MAC', '2026-12-10').isCoordinator, true);
  assert.equal(views.home(db, 'U-MAY2', '2026-12-10').isCoordinator, false);

  assert.deepEqual(views.workList(db, { q: 'route-13' }).map((w) => w.id), ['W-ROUTE-13']);
  assert.deepEqual(views.workList(db, { q: "%' OR 1=1 --" }), []);
  assert.equal(views.workList(db, { q: '' }).length, views.workList(db, {}).length);

  const before = work(db, 'W-ROUTE-13');
  review.setWorkStatus(db, 'W-ROUTE-13', 'U-PM', { status: 'in_progress', version: before.version });
  assert.equal(notices('U-MAY2')[0], 'work_status', 'owner is told when someone else moves their work');
});

test('UX direct edit is limited to the scope authority, versioned, audited and announced in-app', () => {
  const db = freshDb();
  const kinds = (id) => views.home(db, id, '2026-12-07').notices.map((n) => n.kind);
  const v = () => work(db, 'W-ROUTE-12').version;
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-ART2', { dueDate: '2026-12-20', version: v() })).code, 'forbidden', 'owner cannot move their own deadline');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-MGR', { title: 'x', version: v() })).code, 'forbidden', 'department manager has no say over project work');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-PM', { title: 'x', version: 99 })).code, 'version_conflict');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-PM', { dueDate: '2026-02-30', version: v() })).code, 'bad_date');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-PM', { ownerId: 'U-NOBODY', version: v() })).code, 'bad_owner');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-PM', { title: '  ', version: v() })).code, 'bad_title');
  assert.equal(caught(() => review.editWork(db, 'W-ROUTE-12', 'U-PM', { title: 'ตรวจสอบผลทดลอง', version: v() })).code, 'no_change');
  assert.equal(caught(() => review.editWork(db, 'R-1211', 'U-PROC', { dueDate: '2026-12-12', version: 1 })).code, 'routine_due');
  assert.equal(work(db, 'W-ROUTE-12').version, 1, 'rejected edits change nothing');

  review.editWork(db, 'W-ROUTE-12', 'U-PM', { dueDate: '2026-12-15', ownerId: 'U-MAY2', version: 1 });
  const w = work(db, 'W-ROUTE-12');
  assert.deepEqual([w.owner_id, w.due_date, w.version, w.status, w.project_id], ['U-MAY2', '2026-12-15', 2, 'in_progress', 'P-ROUTE']);
  assert.deepEqual(kinds('U-ART2'), ['work_changed']);
  assert.deepEqual(kinds('U-MAY2'), ['work_assigned']);
  const a = views.workDetail(db, 'W-ROUTE-12', 'U-PM').audit.find((x) => x.action === 'work_edit');
  assert.deepEqual([a.before.owner_id, a.after.owner_id, a.before.due_date, a.after.due_date], ['U-ART2', 'U-MAY2', '2026-12-10', '2026-12-15']);
  assert.deepEqual(views.workDetail(db, 'W-ROUTE-12', 'U-PM').permissions, { canEdit: true, canSetStatus: true, canReview: false });
  assert.deepEqual(views.workDetail(db, 'W-ROUTE-12', 'U-MAY2').permissions, { canEdit: false, canSetStatus: true, canReview: false });
  assert.deepEqual(views.workDetail(db, 'W-ROUTE-12', 'U-COORD').permissions, { canEdit: false, canSetStatus: false, canReview: false });

  review.addComment(db, 'W-ROUTE-12', 'U-PM', { body: 'ฝาก @อาร์ต กับ @u-mech และ @ไม่มีคนนี้ ดูด้วย @U-PM' });
  assert.deepEqual(kinds('U-MECH'), ['mention'], 'an id is matched without regard to case');
  assert.deepEqual(kinds('U-ART2'), ['work_changed'], 'a name shared by two people is not guessed');
  assert.deepEqual(kinds('U-PM'), [], 'mentioning yourself does nothing');
  assert.deepEqual(kinds('U-MAY2'), ['comment', 'work_assigned']);
});

function getWorkRow(db, id) { return db.prepare('SELECT * FROM work_item WHERE id = ?').get(id); }

test('hand-in loop: owner done -> review; delegator accepts, or sends back with a comment -> rework -> review again', () => {
  const db = freshDb();
  const own = getWorkRow(db, 'W-ROUTE-12').owner_id;
  const st = () => getWorkRow(db, 'W-ROUTE-12');
  const v = () => st().version;
  const del = views.workView(db, st()).delegatorId;
  assert.equal(del, 'U-PM', 'seeded project task: the project owner checks it');
  assert.equal(review.setWorkStatus(db, 'W-ROUTE-12', own, { status: 'done', version: v() }).status, 'review');
  assert.equal(caught(() => review.setWorkStatus(db, 'W-ROUTE-12', own, { status: 'done', version: v() })).code, 'no_change');
  assert.equal(views.home(db, 'U-PM', '2026-12-12').toReview.map((w) => w.id).join(), 'W-ROUTE-12');
  assert.equal(views.workDetail(db, 'W-ROUTE-12', 'U-PM').permissions.canReview, true);
  assert.equal(views.workDetail(db, 'W-ROUTE-12', own).permissions.canReview, false);
  assert.equal(caught(() => review.returnWork(db, 'W-ROUTE-12', own, { comment: 'ขอแก้เอง', version: v() })).status, 403);
  assert.equal(caught(() => review.returnWork(db, 'W-ROUTE-12', 'U-PM', { comment: '', version: v() })).code, 'empty_comment');
  assert.equal(review.returnWork(db, 'W-ROUTE-12', 'U-PM', { comment: 'ขาดตารางเปรียบเทียบ', version: v() }).status, 'rework');
  const d = views.workDetail(db, 'W-ROUTE-12', own);
  assert.match(d.comments.at(-1).body, /ส่งกลับแก้ไข: ขาดตารางเปรียบเทียบ/);
  assert.ok(views.home(db, own, '2026-12-12').notices.some((n) => n.kind === 'work_returned'));
  assert.equal(caught(() => review.returnWork(db, 'W-ROUTE-12', 'U-PM', { comment: 'อีกรอบ', version: v() })).code, 'not_in_review');
  assert.equal(review.setWorkStatus(db, 'W-ROUTE-12', own, { status: 'done', version: v() }).status, 'review');
  assert.equal(review.setWorkStatus(db, 'W-ROUTE-12', 'U-PM', { status: 'done', version: v() }).status, 'done');
  assert.ok(views.home(db, own, '2026-12-12').notices.some((n) => n.kind === 'work_accepted'));
});

test('the facilitator can fill in executor and due date, but only the delegator confirms', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  let p = prop(db, r.revisionId, 'B05');
  p = review.edit(db, p.id, p.revision, 'U-MAC', { ownerId: 'U-ART2' });
  assert.equal(p.owner_id, 'U-ART2');
  assert.equal(p.reviewer_id, 'U-PM', 'the delegator does not change');
  assert.equal(caught(() => review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-MAC')).status, 403);
  assert.equal(review.apply(db, { proposalId: p.id, revision: p.revision, idempotencyKey: key() }, 'U-PM').result.type, 'work_item');
});

test('the facilitator names any delegator; that person sets executor and due date and confirms; no dead end', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  // B12 has no scope authority, so it waits with the facilitator.
  let b = prop(db, r.revisionId, 'B12');
  assert.equal(b.state, 'pending_routing');
  assert.equal(caught(() => review.redirect(db, b.id, b.revision, 'U-IT04', { toPersonId: 'U-IT05' })).status, 403);
  b = review.redirect(db, b.id, b.revision, 'U-MAC', { toPersonId: 'U-IT04' });
  assert.deepEqual([b.reviewer_id, b.review_role, b.field_sources.assignedDelegator.by], ['U-IT04', 'facilitator_assigned', 'U-MAC']);
  const perm = (who) => review.permissions(db, db.prepare('SELECT m.* FROM meeting m JOIN meeting_revision v ON v.meeting_id = m.id WHERE v.id = ?').get(r.revisionId), getProposal(db, b.id), who);
  // The named delegator fills in who and when, also after changing other details, and keeps the item.
  if (b.kind !== 'create_task') b = review.edit(db, b.id, b.revision, 'U-IT04', { kind: 'create_task', orgUnitId: 'O-IT' });
  assert.deepEqual([perm('U-IT04').canAssign, perm('U-IT05').canAssign, perm('U-IT05').canApply], [true, false, false]);
  b = review.edit(db, b.id, b.revision, 'U-IT04', { ownerId: 'U-IT05', dueDate: '2026-12-20' });
  assert.deepEqual([b.state, b.reviewer_id, b.owner_id, b.due_date], ['pending_review', 'U-IT04', 'U-IT05', '2026-12-20']);
  assert.equal(caught(() => review.apply(db, { proposalId: b.id, revision: b.revision, idempotencyKey: key() }, 'U-IT05')).status, 403);
  const before = count(db, 'work_item');
  const out = review.apply(db, { proposalId: b.id, revision: b.revision, idempotencyKey: key() }, 'U-IT04');
  assert.equal(count(db, 'work_item'), before + 1);
  const w = db.prepare('SELECT * FROM work_item WHERE source_proposal_id = ?').get(b.id);
  assert.deepEqual([w.owner_id, w.due_date, review.workDelegator(db, w)], ['U-IT05', '2026-12-20', 'U-IT04']);
  assert.ok(out);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE action = 'redirect' AND proposal_id = ?").get(b.id).n, 1);
});

test('upload: anyone may upload but must name the facilitator, who is told in-app and can then name delegators', async () => {
  const { ingest } = await import('../src/ingest.js');
  const db = freshDb();
  const meta = { title: 'ประชุมทดสอบผู้นำประชุม', occurredAt: '2026-12-09T10:00:00+07:00', orgUnitId: 'O-DTY' };
  const text = 'S01 | 00:00:01 | ช่างเอก: ขอให้ตรวจเครื่องอัดลมก่อนวันศุกร์';
  assert.equal(caught(() => ingest(db, { sourceType: 'paste', text, meta }, 'U-MECH'))?.code, 'no_facilitator');
  assert.equal(count(db, 'meeting'), 0);
  const r = ingest(db, { sourceType: 'paste', text, meta: { ...meta, orgUnitId: 'O-PROD', coordinatorId: 'U-IT04', delegation: 'facilitator' } }, 'U-MECH');
  const m = db.prepare('SELECT * FROM meeting WHERE id = ?').get(r.meetingId);
  assert.equal(m.coordinator_id, 'U-IT04');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notification WHERE person_id = 'U-IT04' AND kind = 'facilitator_named'").get().n, 1);
  // The uploader gets no say over delegation; the facilitator does.
  assert.equal(caught(() => review.manualDraft(db, r.meetingId, 'U-MECH', { kind: 'create_task', title: 'ตรวจเครื่องอัดลม', segKeys: ['S01'] }))?.status, 403);
  const p = review.manualDraft(db, r.meetingId, 'U-IT04', { kind: 'create_task', title: 'ตรวจเครื่องอัดลม', segKeys: ['S01'] });
  assert.equal(caught(() => review.redirect(db, p.id, p.revision, 'U-MECH', { toPersonId: 'U-MECH' }))?.status, 403);
  // O-PROD has a department manager, yet an uploaded meeting is not routed by rule: it waits for the facilitator.
  assert.deepEqual([p.state, p.routing_rule], ['pending_routing', 'FAC']);
  const kept = review.edit(db, p.id, p.revision, 'U-IT04', { orgUnitId: 'O-IT' });
  assert.equal(kept.state, 'pending_routing');
  const q = review.redirect(db, kept.id, kept.revision, 'U-IT04', { toPersonId: 'U-HEAD' });
  assert.deepEqual([q.reviewer_id, q.state], ['U-HEAD', 'pending_review']);
});

test('one list and in-app reminders: drafts sit beside work, stalled items surface for the right person, and nothing is sent anywhere', async () => {
  const { ingest } = await import('../src/ingest.js');
  const views = await import('../src/views.js');
  const db = freshDb();
  const r = ingest(db, { sourceType: 'paste', text: 'S01 | 00:00:01 | ช่างเอก: ขอให้ตรวจเครื่องอัดลมก่อนวันศุกร์',
    meta: { title: 'ประชุมทดสอบรายการเดียว', occurredAt: '2026-12-09T10:00:00+07:00', orgUnitId: 'O-PROD', coordinatorId: 'U-IT04', delegation: 'facilitator' } }, 'U-MECH');
  const d = review.manualDraft(db, r.meetingId, 'U-IT04', { kind: 'create_task', title: 'ตรวจเครื่องอัดลม', segKeys: ['S01'] });
  // A person with no part in handing work out is not shown the drafts pages; the facilitator is.
  assert.equal(views.home(db, 'U-MECH', '2026-12-12').seesDrafts, false);
  assert.equal(views.home(db, 'U-IT04', '2026-12-12').seesDrafts, true);
  assert.deepEqual(views.drafts(db, 'U-IT04').map((x) => [x.title, x.state, x.waitingId]), [['ตรวจเครื่องอัดลม', 'pending_routing', 'U-IT04']]);
  assert.equal(views.drafts(db, 'U-MECH').length, 0);
  assert.deepEqual(views.meetingDetail(db, r.meetingId, 'U-IT04').progress, { total: 1, drafts: 1, confirmed: 0, dropped: 0, work: 0, workDone: 0 });
  // Fresh today: no reminder. Three days on, the facilitator is reminded; after a delegator is named, the stall is reported to the facilitator.
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  assert.equal(views.home(db, 'U-IT04', today).nudges.length, 0);
  assert.deepEqual(views.home(db, 'U-IT04', later).nudges.map((n) => n.kind), ['waiting_on_me']);
  review.redirect(db, d.id, d.revision, 'U-IT04', { toPersonId: 'U-MGR' });
  assert.deepEqual(views.home(db, 'U-IT04', later).nudges.map((n) => n.kind), ['stalled_draft']);
  assert.equal(views.home(db, 'U-MGR', later).nudges.filter((n) => n.kind === 'waiting_on_me').length, 1);
  assert.equal(views.drafts(db, 'U-MGR')[0].waitingId, 'U-MGR');
  // A report's work three days late goes up to the supervisor.
  const w = db.prepare("SELECT w.id, o.supervisor_id AS boss FROM work_item w JOIN person o ON o.id = w.owner_id WHERE w.status <> 'done' AND w.due_date IS NOT NULL AND o.supervisor_id IS NOT NULL ORDER BY w.due_date LIMIT 1").get();
  assert.ok(w);
  assert.ok(views.home(db, w.boss, '2027-06-01').nudges.some((n) => n.kind === 'team_late' && n.href === `work/${w.id}`));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notification WHERE kind LIKE 'nudge%'").get().n, 0);
});
