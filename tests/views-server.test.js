// Projections, persistence/reset and the HTTP boundary.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { ensureSeeded, resetDemo } from '../src/reset.js';
import { createServer } from '../src/server.js';
import * as review from '../src/review.js';
import * as views from '../src/views.js';
import { approve, caught, count, freshDb, importFixture, prop, work } from './helpers/util.js';

test('AT-21 follow-up for a chosen date separates open, overdue, awaiting assignment/approval and unrouted items', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  approve(db, r.revisionId, 'B01', 'U-CHAIR');
  const at = (d) => views.followUp(db, d, 'O-PROD', 'U-MAC');
  const early = at('2026-12-08');
  assert.deepEqual(early.overdue.map((w) => w.id), []);
  assert.deepEqual(early.open.map((w) => w.id).sort(), ['R-1211', 'W-ROUTE-12', 'W-ROUTE-13']);
  const late = at('2026-12-11');
  assert.deepEqual(late.overdue.map((w) => w.id).sort(), ['W-ROUTE-12', 'W-ROUTE-13']);
  assert.deepEqual(late.open.map((w) => w.id), ['R-1211'], 'due today is not overdue');
  assert.deepEqual(late.awaitingAssignment.map((p) => p.draftKey), ['B05', 'B06']);
  assert.deepEqual(late.awaitingApproval.map((p) => p.draftKey), ['B03', 'B07', 'B08', 'B09', 'B10', 'B11', 'B13']);
  assert.deepEqual(late.pendingRouting.map((p) => p.draftKey), ['B12']);
  assert.equal(views.followUp(db, 'today', null, null), null, 'a real date is required');
  assert.ok(!at('2026-12-11').open.some((w) => w.id.startsWith('DTY')), 'org filter applies');
});

test('AT-22 one record per work item in every view; inherited KPI links are labelled as inherited', () => {
  const db = freshDb();
  const r = importFixture(db, 'B');
  const id = approve(db, r.revisionId, 'B01', 'U-CHAIR').result.id;
  const lists = [{ ownerId: 'U-MAY2' }, { projectId: 'P-ROUTE' }, { orgUnitId: 'O-PROD' }, { kpiId: 'K-ROUTE' }].map((f) => views.workList(db, f).filter((w) => w.id === id));
  for (const l of lists) assert.deepEqual(l, lists[0]);
  assert.equal(lists[0].length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM work_item WHERE id = ?').get(id).n, 1);
  assert.deepEqual(lists[0][0].kpis, [{ id: 'K-ROUTE', name: 'A1 (%)', link: 'inherited', via: 'โปรเจกต์ P-ROUTE', provenance: 'seed' }]);
  assert.deepEqual(views.workList(db, { ownerId: 'U-ART' })[0].kpis.map((k) => k.link), ['direct']);
  assert.deepEqual(views.workList(db, { routineId: 'RT-INSPECT' }).map((w) => w.id), ['R-1204', 'R-1211']);
  assert.equal(views.queue(db, 'U-PM').length, 2);
  assert.deepEqual(views.queue(db, 'U-OTHER'), []);
  assert.equal(views.meetingDetail(db, r.meetingId, 'U-MAC').proposals.length, 11, 'the meeting inbox shows everything');
});

test('AT-23 confirmed records survive a restart; reset is refused for a database without the demo marker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mai1-persist-'));
  try {
    const path = join(dir, 'demo.db');
    let db = freshDb(path);
    const r = importFixture(db, 'A');
    const id = approve(db, r.revisionId, 'S01', 'U-HEAD').result.id;
    db.close();
    db = openDb(path);
    assert.equal(ensureSeeded(db), false, 'restart does not seed again');
    assert.equal(work(db, id).owner_id, 'U-MAY');
    assert.equal(count(db, 'work_item'), 7);
    assert.equal(count(db, 'apply_receipt'), 1);
    resetDemo(db);
    assert.deepEqual([count(db, 'work_item'), count(db, 'meeting'), count(db, 'proposal'), count(db, 'audit_event')], [6, 0, 0, 0]);
    assert.equal(importFixture(db, 'A').meetingId, 'M-0001', 'sequences start over');
    db.prepare("UPDATE demo_meta SET value = 'production' WHERE key = 'database_kind'").run();
    assert.equal(caught(() => resetDemo(db)).code, 'not_demo_db');
    assert.equal(count(db, 'meeting'), 1, 'nothing was deleted');
    db.close();
    const other = openDb(join(dir, 'other.db'));
    other.exec("INSERT INTO org_unit (id,name) VALUES ('X','x'); INSERT INTO person (id,display_name,org_unit_id) VALUES ('P','p','X')");
    assert.throws(() => ensureSeeded(other), /ไม่มีป้ายเดโม/);
    other.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP boundary: actor required, forbidden apply refused with an explanation, local-only, safe static files', async () => {
  const db = freshDb();
  const server = createServer(db);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { actor, body, headers } = {}) => {
    const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { ...(actor ? { 'X-Demo-Actor': actor } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* static file */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  try {
    const home = await call('/');
    assert.equal(home.status, 200);
    assert.match(home.text, /เดโม Phase 1/);
    assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal((await call('/../package.json')).status, 404);
    assert.equal((await call('/%2e%2e/src/db.js')).status, 404);
    assert.equal((await call('/api/ref')).json.people.length, 39);
    assert.equal((await call('/api/status')).json.sharePoint.enabled, false);

    assert.equal((await call('/api/import', { body: { sourceType: 'fixture', fixtureId: 'B' } })).status, 401);
    assert.equal((await call('/api/import', { actor: 'U-NOBODY', body: { sourceType: 'fixture', fixtureId: 'B' } })).status, 401);
    const imp = await call('/api/import', { actor: 'U-MAC', body: { sourceType: 'fixture', fixtureId: 'B' } });
    assert.deepEqual([imp.status, imp.json.created], [200, 11]);
    const p = prop(db, imp.json.revisionId, 'B03');
    const body = { proposalId: p.id, revision: p.revision, idempotencyKey: 'http-test-key-0001' };
    for (const actor of ['U-MAC', 'U-OTHER']) {
      const res = await call('/api/apply', { actor, body });
      assert.deepEqual([res.status, res.json.error], [403, 'forbidden'], actor);
      assert.match(res.json.message, /ไม่มีอำนาจ/);
    }
    assert.equal(work(db, 'W-ROUTE-12').due_date, '2026-12-10');
    const edit = await call(`/api/proposals/${p.id}/edit`, { actor: 'U-OTHER', body: { revision: p.revision, edits: { title: 'x' } } });
    assert.equal(edit.status, 403);
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE result='forbidden' AND action='edit'").get().n === 1);
    const ok = await call('/api/apply', { actor: 'U-PM', body });
    assert.deepEqual([ok.status, ok.json.replayed, ok.json.result.id], [200, false, 'W-ROUTE-12']);
    const again = await call('/api/apply', { actor: 'U-PM', body });
    assert.deepEqual([again.json.replayed, again.json.receipt.id], [true, ok.json.receipt.id]);

    const foreign = await new Promise((ok, bad) => {
      http.get({ host: '127.0.0.1', port: server.address().port, path: '/api/ref', headers: { Host: 'evil.example' } }, (res) => { res.resume(); ok(res.statusCode); }).on('error', bad);
    });
    assert.equal(foreign, 403, 'requests for another host name are refused');
    const form = await fetch(`${base}/api/demo/reset`, { method: 'POST', headers: { 'X-Demo-Actor': 'U-MAC', 'Content-Type': 'text/plain' }, body: '{"confirm":"RESET-DEMO"}' });
    assert.equal(form.status, 415, 'non-JSON posts are refused');
    assert.equal((await call('/api/demo/reset', { actor: 'U-MAC', body: {} })).status, 422);
    const big = await call('/api/import', { actor: 'U-MAC', body: { sourceType: 'paste', text: 'ก'.repeat(300_000), meta: {} } }).catch((e) => ({ status: 413, err: e }));
    assert.equal(big.status, 413);
    assert.equal((await call('/api/followup?asOf=bad')).status, 422);
    assert.equal((await call('/api/work/NOPE')).status, 404);
  } finally {
    server.close();
  }
});

test('authority rules for work status changes', () => {
  const db = freshDb();
  assert.equal(caught(() => review.setWorkStatus(db, 'W-ROUTE-12', 'U-OTHER', { status: 'done', version: 1 })).status, 403);
  assert.equal(caught(() => review.setWorkStatus(db, 'W-ROUTE-12', 'U-MAC', { status: 'done', version: 1 })).status, 403);
  assert.equal(review.setWorkStatus(db, 'W-ROUTE-12', 'U-PM', { status: 'blocked', version: 1 }).status, 'blocked');
  assert.equal(caught(() => review.setWorkStatus(db, 'W-ROUTE-12', 'U-PM', { status: 'finished', version: 2 })).code, 'bad_status');
});

test('hosted mode: every request needs the access code; health probe reveals nothing; guessing is throttled', async () => {
  const db = freshDb();
  const code = 'demo-code-for-tests';
  const server = createServer(db, { accessCode: code });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const basic = (c) => ({ Authorization: 'Basic ' + Buffer.from('demo:' + c).toString('base64') });
  try {
    const health = await fetch(base + '/healthz');
    assert.equal(health.status, 200);
    assert.equal(await health.text(), 'ok');
    for (const path of ['/', '/app.js', '/api/home', '/api/work']) {
      const res = await fetch(base + path, { headers: { 'X-Demo-Actor': 'U-MAC' } });
      assert.equal(res.status, 401, path);
      assert.match(res.headers.get('www-authenticate'), /^Basic/);
      assert.doesNotMatch(await res.text(), /U-MAC|MAI1/);
    }
    assert.equal((await fetch(base + '/api/work', { headers: { 'X-Demo-Actor': 'U-MAC', ...basic('wrong') } })).status, 401);
    // A foreign Host header is fine once the code is right (the platform's proxy sets its own).
    const ok = await fetch(base + '/api/work', { headers: { 'X-Demo-Actor': 'U-MAC', Host: 'example.test', ...basic(code) } });
    assert.equal(ok.status, 200);
    assert.equal((await fetch(base + '/', { headers: basic(code) })).status, 200);
    // Signing in with an employee ID fixes the session to that person; the role header can no longer pick someone else.
    const as = (user, extra = {}) => ({ Authorization: 'Basic ' + Buffer.from(`${user}:${code}`).toString('base64'), ...extra });
    assert.equal((await (await fetch(base + '/api/status', { headers: as('u-mgr') })).json()).signedInAs, 'U-MGR');
    assert.equal((await (await fetch(base + '/api/status', { headers: basic(code) })).json()).signedInAs, null);
    assert.equal((await (await fetch(base + '/api/status', { headers: as('มานะ') })).json()).signedInAs, 'U-MGR');
    assert.equal((await (await fetch(base + '/api/status', { headers: as('อาร์ต') })).json()).signedInAs, null);
    assert.equal((await fetch(base + '/api/admin', { headers: as('U-MGR', { 'X-Demo-Actor': 'U-ADMIN' }) })).status, 403);
    assert.equal((await fetch(base + '/api/admin', { headers: as('U-ADMIN', { 'X-Demo-Actor': 'U-MGR' }) })).status, 200);
    // A person's own user name and password signs them in as themselves; wrong, resigned or removed accounts do not.
    const { setAccount, resignPerson } = await import('../src/admin.js');
    const own = (u, pw, extra = {}) => ({ Authorization: 'Basic ' + Buffer.from(`${u}:${pw}`).toString('base64'), ...extra });
    setAccount(db, 'U-ADMIN', 'U-MAC', { username: 'Mac.Demo', password: 'correct-horse-9' });
    assert.equal((await (await fetch(base + '/api/status', { headers: own('mac.demo', 'correct-horse-9') })).json()).signedInAs, 'U-MAC');
    assert.equal((await fetch(base + '/api/admin', { headers: own('mac.demo', 'correct-horse-9', { 'X-Demo-Actor': 'U-ADMIN' }) })).status, 403);
    assert.equal((await fetch(base + '/api/status', { headers: own('mac.demo', 'wrong-password') })).status, 401);
    assert.equal((await fetch(base + '/api/status', { headers: own('nobody', 'correct-horse-9') })).status, 401);
    assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM audit_event').all()), /correct-horse-9/);
    assert.doesNotMatch(db.prepare("SELECT pass_hash FROM person WHERE id = 'U-MAC'").get().pass_hash, /correct-horse-9/);
    setAccount(db, 'U-ADMIN', 'U-MAC', { username: 'mac.demo', password: 'another-pass-77' });
    assert.equal((await fetch(base + '/api/status', { headers: own('mac.demo', 'correct-horse-9') })).status, 401);
    assert.equal((await fetch(base + '/api/status', { headers: own('mac.demo', 'another-pass-77') })).status, 200);
    resignPerson(db, 'U-ADMIN', 'U-MAC');
    assert.equal((await fetch(base + '/api/status', { headers: own('mac.demo', 'another-pass-77') })).status, 401);
    for (let i = 0; i < 30; i++) await fetch(base + '/', { headers: basic('guess' + i) });
    assert.equal((await fetch(base + '/', { headers: basic(code) })).status, 429);
  } finally {
    server.close();
  }
});
