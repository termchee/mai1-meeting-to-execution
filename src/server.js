// Demo server. Binds to 127.0.0.1 unless hosted mode is switched on (MAI1_HOSTED=1), which requires a shared
// access code on every request. The only outbound call is the optional LLM extraction (llm.js).
import { createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError, audit, openDb } from './db.js';
import { integrationStatus } from './extract.js';
import { FIXTURES } from './fixtures.js';
import { ingest, LIMITS, prepareImport } from './ingest.js';
import { createExtractor, liveConfig } from './llm.js';
import * as admin from './admin.js';
import { ensureSeeded, resetDemo } from './reset.js';
import * as review from './review.js';
import { getPerson, getProposal } from './store.js';
import * as views from './views.js';

const PUBLIC = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const MAX_BODY = 400_000;
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
};

function send(res, status, body) {
  res.writeHead(status, { ...SECURITY, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((ok, bad) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return bad(new AppError(415, 'bad_content_type', 'ต้องส่งข้อมูลเป็น JSON'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { bad(new AppError(413, 'too_large', 'ข้อมูลใหญ่เกินกำหนด')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { bad(new AppError(400, 'bad_json', 'รูปแบบ JSON ไม่ถูกต้อง')); }
    });
    req.on('error', bad);
  });
}

// Which AI is working on an import right now, keyed by a random id the browser picks. Memory only; an entry
// lives for the length of one import request.
const progress = new Map();
const progressKey = (actorId, id) => (typeof id === 'string' && /^[a-z0-9]{8,40}$/.test(id) ? `${actorId}:${id}` : null);

async function importMeeting(db, body, actorId, live) {
  if (body?.extractor !== 'ai') return ingest(db, body, actorId);
  if (!live) throw new AppError(422, 'llm_disabled', 'ยังไม่ได้เปิดใช้ตัวสกัด AI ในเครื่องนี้ (ดูวิธีตั้งค่าใน README)');
  const prep = prepareImport(db, body, actorId);
  if (prep.duplicate) return ingest(db, body, actorId);
  let extraction;
  const key = progress.size < 200 ? progressKey(actorId, body.progressId) : null;
  const onStage = (stage, model) => { if (key) progress.set(key, { stage, model: String(model || '').slice(0, 60) }); };
  onStage('draft', live.model);
  try {
    extraction = await live.extract({ hash: prep.hash, meeting: prep.meta, segments: prep.segments, onStage });
  } catch (e) {
    audit(db, { actorId, action: 'import', result: 'extractor_error', note: `${live.name}: ${String(e?.code || 'error')}` });
    throw e;
  } finally {
    if (key) progress.delete(key);
  }
  return ingest(db, body, actorId, extraction);
}

async function api(db, req, url, actorId, live) {
  const path = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
  const q = url.searchParams;
  const view = (p) => views.proposalView(db, p, actorId);

  if (req.method === 'GET') {
    switch (path[0]) {
      case 'ref': return views.refData(db);
      case 'admin': return admin.overview(db, actorId);
      case 'circle': return views.circle(db, actorId);
      case 'status': return { ...integrationStatus({ enabled: !!live, model: live?.model || null, verifierModel: live?.verifierModel || null }), limits: LIMITS, signedInAs: req.signedIn ?? null };
      case 'fixtures': return Object.values(FIXTURES).map((f) => ({ id: f.id, label: f.label, meta: f.meta, text: f.text }));
      case 'meetings': {
        if (!path[1]) return views.meetingList(db);
        const m = views.meetingDetail(db, path[1], actorId);
        if (!m) throw new AppError(404, 'not_found', 'ไม่พบการประชุมนี้');
        return m;
      }
      case 'queue': return views.queue(db, actorId);
      case 'drafts': return views.drafts(db, actorId);
      case 'work': {
        if (path[1]) {
          const w = views.workDetail(db, path[1], actorId);
          if (!w) throw new AppError(404, 'not_found', 'ไม่พบงานนี้');
          return w;
        }
        return views.workList(db, { scope: ['mine', 'team', 'peers', 'all'].includes(q.get('scope')) ? q.get('scope') : null, actorId, ownerId: q.get('ownerId'), projectId: q.get('projectId'), routineId: q.get('routineId'), orgUnitId: q.get('orgUnitId'), kpiId: q.get('kpiId'), q: q.get('q') });
      }
      case 'home': return views.home(db, actorId, q.get('today'));
      case 'context': return views.context(db);
      case 'records': return views.records(db);
      case 'followup': {
        const f = views.followUp(db, q.get('asOf'), q.get('orgUnitId'), actorId);
        if (!f) throw new AppError(422, 'bad_date', 'ต้องเลือกวันที่ (YYYY-MM-DD)');
        return f;
      }
      case 'import-progress': return progress.get(progressKey(actorId, q.get('id'))) || { stage: null, model: null };
      case 'audit': return views.auditList(db, { proposalId: q.get('proposalId'), entityId: q.get('entityId'), limit: q.get('limit') });
      default: throw new AppError(404, 'not_found', 'ไม่พบ API นี้');
    }
  }
  if (req.method !== 'POST') throw new AppError(405, 'bad_method', 'ไม่รองรับคำสั่งนี้');
  const actor = getPerson(db, actorId);
  if (!actor || !actor.active) throw new AppError(401, 'no_actor', 'ต้องเลือกผู้ใช้จำลองก่อน');
  const body = await readJson(req);

  if (path[0] === 'admin') {
    const [, kind, id, verb] = path;
    if (kind === 'orgs' && !id) return admin.addOrg(db, actorId, body);
    if (kind === 'orgs' && verb === 'deactivate') return admin.setOrgActive(db, actorId, id, false);
    if (kind === 'orgs' && verb === 'activate') return admin.setOrgActive(db, actorId, id, true);
    if (kind === 'orgs' && verb === 'delete') return admin.deleteOrg(db, actorId, id);
    if (kind === 'people' && !id) return admin.addPerson(db, actorId, body);
    if (kind === 'people' && verb === 'move') return admin.movePerson(db, actorId, id, body);
    if (kind === 'people' && verb === 'account') return admin.setAccount(db, actorId, id, body);
    if (kind === 'people' && verb === 'resign') return admin.resignPerson(db, actorId, id);
    if (kind === 'people' && verb === 'unresign') return admin.unresignPerson(db, actorId, id);
    if (kind === 'people' && verb === 'deactivate') return admin.setPersonActive(db, actorId, id, false);
    if (kind === 'people' && verb === 'activate') return admin.setPersonActive(db, actorId, id, true);
    if (kind === 'people' && verb === 'delete') return admin.deletePerson(db, actorId, id);
    throw new AppError(404, 'not_found', 'ไม่พบคำสั่งนี้');
  }
  if (path[0] === 'import') return importMeeting(db, body, actorId, live);
  if (path[0] === 'apply') return review.apply(db, body, actorId);
  if (path[0] === 'apply-batch') return review.applyBatch(db, body.items, actorId);
  if (path[0] === 'meetings' && path[2] === 'drafts') return view(review.manualDraft(db, path[1], actorId, body));
  if (path[0] === 'work' && path[2] === 'comments') return views.workDetail(db, review.addComment(db, path[1], actorId, body).id, actorId);
  if (path[0] === 'notices' && path[1] === 'read') return views.markNoticesRead(db, actorId);
  if (path[0] === 'work' && path[2] === 'edit') return views.workDetail(db, review.editWork(db, path[1], actorId, body).id, actorId);
  if (path[0] === 'work' && path[2] === 'return') return views.workDetail(db, review.returnWork(db, path[1], actorId, body).id, actorId);
  if (path[0] === 'work' && path[2] === 'status') return views.workView(db, review.setWorkStatus(db, path[1], actorId, body));
  if (path[0] === 'demo' && path[1] === 'reset') {
    if (body.confirm !== 'RESET-DEMO') throw new AppError(422, 'not_confirmed', 'ต้องยืนยันการล้างข้อมูลเดโม');
    return resetDemo(db);
  }
  if (path[0] === 'proposals' && path[1]) {
    switch (path[2]) {
      case 'edit': return view(review.edit(db, path[1], body.revision, actorId, body.edits));
      case 'redirect': return view(review.redirect(db, path[1], body.revision, actorId, body));
      case 'decide': return view(review.decide(db, path[1], body.revision, actorId, body));
      case 'ack': return view(review.ackSourceRevision(db, path[1], body.revision, actorId));
      case 'refresh': return view(review.refresh(db, path[1], actorId));
      default:
    }
  }
  throw new AppError(404, 'not_found', 'ไม่พบ API นี้');
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = resolve(PUBLIC, rel);
  if (!(file === PUBLIC || file.startsWith(PUBLIC + sep)) || !MIME[extname(file)]) {
    res.writeHead(404, SECURITY);
    return res.end('not found');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, { ...SECURITY, 'Content-Type': MIME[extname(file)] });
    res.end(data);
  } catch {
    res.writeHead(404, SECURITY);
    res.end('not found');
  }
}

const digest = (v) => createHash('sha256').update(String(v)).digest();

/** Hosted mode gate: HTTP Basic, any user name, the shared access code in the second field. */
function makeGate(accessCode, db) {
  const want = digest(accessCode);
  let fails = [];
  // A checked personal sign-in is remembered by digest, so the slow hash runs once, not on every request.
  let known = new Map();
  let seen = admin.accounts.version;
  return (req, res) => {
    const now = Date.now();
    fails = fails.filter((t) => now - t < 600_000);
    if (fails.length >= 30) { res.writeHead(429, { ...SECURITY, 'Retry-After': '600' }); res.end('too many attempts'); return false; }
    const m = /^Basic\s+([A-Za-z0-9+/=]{1,400})$/.exec(String(req.headers.authorization || ''));
    const given = m ? Buffer.from(m[1], 'base64').toString('utf8') : '';
    const code = given.slice(given.indexOf(':') + 1);
    if (m && timingSafeEqual(digest(code), want)) { req.loginName = given.slice(0, Math.max(0, given.indexOf(':'))).trim().slice(0, 40); return true; }
    if (m) {
      // Not the shared code: try the person's own account.
      if (seen !== admin.accounts.version) { known = new Map(); seen = admin.accounts.version; }
      const key = digest(given).toString('hex');
      const user = given.slice(0, Math.max(0, given.indexOf(':'))).trim().toLowerCase().slice(0, 40);
      let id = known.get(key);
      if (!id && user) {
        const p = db.prepare('SELECT id, pass_hash FROM person WHERE lower(username) = ? AND active = 1 AND pass_hash IS NOT NULL').get(user);
        if (p && admin.verifyLogin(code, p.pass_hash)) { id = p.id; if (known.size < 500) known.set(key, id); }
      }
      if (id && db.prepare('SELECT 1 AS x FROM person WHERE id = ? AND active = 1').get(id)) { req.personalId = id; return true; }
      fails.push(now);
    }
    res.writeHead(401, { ...SECURITY, 'WWW-Authenticate': 'Basic realm="MAI1 demo", charset="UTF-8"' });
    res.end('access code required');
    return false;
  };
}

/**
 * `liveExtractor` is null when no AI credential is configured; tests inject a fake one.
 * `accessCode` switches on hosted mode: any Host is accepted but every request must carry the code.
 */
export function createServer(db, { liveExtractor = null, accessCode = null } = {}) {
  const gate = accessCode ? makeGate(accessCode, db) : null;
  return http.createServer(async (req, res) => {
    if (gate) {
      if (req.method === 'GET' && req.url === '/healthz') { res.writeHead(200, SECURITY); return res.end('ok'); }
      if (!gate(req, res)) return;
    } else {
      const host = String(req.headers.host || '').replace(/:\d+$/, '');
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
        res.writeHead(403, SECURITY);
        return res.end('local demo only');
      }
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET') { res.writeHead(405, SECURITY); return res.end(); }
      return serveStatic(res, url.pathname);
    }
    // Signing in with a nickname (or an internal ID) as the user name fixes the session to that person, as long as
    // exactly one active person matches; any other name keeps the role switcher.
    const hits = req.loginName ? db.prepare('SELECT id FROM person WHERE active = 1 AND (id = ? OR lower(nickname) = lower(?))').all(req.loginName.toUpperCase(), req.loginName.replace(/^คุณ/, '')) : [];
    const signedIn = req.personalId || (hits.length === 1 ? hits[0].id : null);
    req.signedIn = signedIn;
    const actorId = signedIn || String(req.headers['x-demo-actor'] || '').slice(0, 40) || null;
    try {
      send(res, 200, await api(db, req, url, actorId, liveExtractor));
    } catch (e) {
      if (e instanceof AppError) {
        // Refusals are kept in the audit trail. apply() records its own.
        if (e.status === 403 && !url.pathname.startsWith('/api/apply') && getPerson(db, actorId)) {
          const m = url.pathname.match(/^\/api\/proposals\/([^/]+)\/(\w+)/);
          const p = m ? getProposal(db, decodeURIComponent(m[1])) : null;
          audit(db, { actorId, action: m ? m[2] : url.pathname.slice(5, 60), result: 'forbidden', proposalId: p?.id, proposalRevision: p?.revision, note: e.message.slice(0, 300) });
        }
        return send(res, e.status, { error: e.code, message: e.message, ...e.extra });
      }
      console.error('unexpected error:', e?.message);
      send(res, 500, { error: 'internal', message: 'เกิดข้อผิดพลาดภายในระบบเดโม' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openDb();
  ensureSeeded(db);
  const port = Number(process.env.PORT) || 4310;
  const hosted = process.env.MAI1_HOSTED === '1';
  const accessCode = hosted ? String(process.env.MAI1_ACCESS_CODE || '') : null;
  if (hosted && accessCode.length < 12) {
    console.error('MAI1_HOSTED=1 ต้องตั้ง MAI1_ACCESS_CODE อย่างน้อย 12 ตัวอักษร — ไม่เปิดเซิร์ฟเวอร์');
    process.exit(1);
  }
  const cfg = liveConfig();
  const liveExtractor = cfg.enabled ? createExtractor(cfg) : null;
  createServer(db, { liveExtractor, accessCode }).listen(port, hosted ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(hosted ? `MAI1 เดโม (ข้อมูลสมมติ) โหมดออนไลน์ พอร์ต ${port} ต้องใช้รหัสเข้าใช้` : `MAI1 เดโม (ข้อมูลสมมติ) → http://127.0.0.1:${port}`);
    console.log(liveExtractor ? `ตัวสกัด AI: เปิด (${cfg.provider} ${cfg.model})` : 'ตัวสกัด AI: ปิด (โหมดออฟไลน์ ใช้ผลตัวอย่างสำเร็จรูป)');
  });
}
