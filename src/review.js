// Human review and apply. Every write to work data goes through apply(), inside one transaction,
// after the server has re-checked the actor's role/scope, the proposal revision and the target version.
import { AppError, audit, j, nextId, notify, nowIso, tx } from './db.js';
import { isIsoDate } from './dates.js';
import {
  OPEN_STATES, REASON_TEXT, ROLE_LABEL, assignedDelegator, authorityOptions, computeReasons, hasAuthority, holders, isCoordinator,
  isMeetingOwner,
} from './route.js';
import { buildProposal, findSimilarWork, finalize, resolvePerson, setTarget, validateEvidence } from './reconcile.js';
import {
  getPerson, getProposal, getRevision, getWork, insertProposal, meetingOfRevision, orgWithin, saveProposal, segmentMap,
} from './store.js';

const WORK_STATUS = ['todo', 'in_progress', 'blocked', 'done'];
const SCOPED_KINDS = ['create_task', 'record_decision', 'record_idea', 'ask_clarification', 'no_action', 'create_project_request', 'create_routine_request'];
const CONVERTIBLE_FROM = ['ask_clarification', 'no_action', 'record_idea'];
const CONVERTIBLE_TO = ['create_task', 'record_decision', 'record_idea', 'no_action', 'ask_clarification'];
const CR_KIND = {
  create_routine_request: 'routine_create', change_routine_request: 'routine_change', change_process_request: 'process_change',
  change_kpi_target_request: 'kpi_target_change', create_project_request: 'project_create',
};

function ctx(db, id) {
  const p = getProposal(db, String(id));
  if (!p) throw new AppError(404, 'not_found', 'ไม่พบข้อเสนอนี้');
  return { p, meeting: meetingOfRevision(db, p.meeting_revision_id) };
}
const name = (db, id) => getPerson(db, id)?.display_name || id || '-';
const requireOpen = (p) => {
  if (!OPEN_STATES.includes(p.state)) throw new AppError(409, 'closed', 'รายการนี้ปิดไปแล้ว แก้ไขไม่ได้');
};
const requireRevision = (p, revision) => {
  if (Number(revision) !== p.revision) {
    throw new AppError(409, 'stale_revision', 'ข้อเสนอถูกแก้ไขหลังจากที่คุณเปิดดู กรุณาโหลดใหม่แล้วตรวจอีกครั้ง', { currentRevision: p.revision });
  }
};

export function permissions(db, meeting, p, actorId) {
  const open = OPEN_STATES.includes(p.state);
  const coord = isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId);
  const isReviewer = !!actorId && p.reviewer_id === actorId;
  const auth = hasAuthority(db, meeting, p, actorId);
  const reasons = computeReasons(p);
  let applyBlock = null;
  if (!open) applyBlock = 'รายการนี้ปิดแล้ว';
  else if (p.kind === 'ask_clarification') applyBlock = 'รายการนี้ยังเป็นคำถาม ต้องระบุรายละเอียดและเปลี่ยนเป็นงาน/ข้อตกลงก่อน';
  else if (p.state !== 'pending_review') applyBlock = 'ยังไม่มีผู้จ่ายงาน ผู้นำประชุมต้องกด “กำหนดผู้จ่ายงาน” ด้านล่างก่อน';
  else if (!isReviewer) applyBlock = `ผู้จ่ายงานคือ ${name(db, p.reviewer_id)} ไม่ใช่ผู้ใช้ที่เลือกอยู่`;
  else if (!auth) applyBlock = 'บทบาทของผู้ใช้ที่เลือกไม่มีอำนาจยืนยันรายการในขอบเขตนี้';
  else if (reasons.length) applyBlock = `ยังไม่พร้อมยืนยัน: ${reasons.map((r) => REASON_TEXT[r] || r).join(' · ')}`;
  return {
    canEditMeta: open && (coord || isReviewer),
    // The facilitator may fill in who does the work and by when; the delegator still has to confirm it.
    canAssign: open && ((isReviewer && auth) || coord),
    canApply: !applyBlock,
    canDecide: open && isReviewer && (auth || coord),
    canRedirect: open && (coord || isReviewer),
    canAck: open && (coord || isReviewer),
    applyBlock,
  };
}

function setScope(db, p, { projectId, orgUnitId }, source) {
  if (projectId) {
    const pr = db.prepare('SELECT id, org_unit_id FROM project WHERE id = ?').get(String(projectId));
    if (!pr) throw new AppError(422, 'bad_scope', 'ไม่พบโปรเจกต์ที่เลือก');
    Object.assign(p, { scope_type: 'project', scope_id: pr.id, project_id: pr.id, org_unit_id: pr.org_unit_id });
  } else {
    if (!db.prepare('SELECT 1 FROM org_unit WHERE id = ?').get(String(orgUnitId))) throw new AppError(422, 'bad_scope', 'ไม่พบหน่วยงานที่เลือก');
    Object.assign(p, { scope_type: 'org', scope_id: String(orgUnitId), project_id: null, org_unit_id: String(orgUnitId) });
  }
  p.field_sources.scope = source;
  delete p.candidates.notes.context;
  if (p.kind === 'create_task') {
    p.candidates.duplicates = findSimilarWork(db, p.title, { projectId: p.project_id, orgUnitId: p.org_unit_id });
    if (!p.owner_id && p.owner_hint) {
      const r = resolvePerson(db, p.owner_hint, p.org_unit_id);
      p.owner_candidates = r.candidates;
      if (r.id) { p.owner_id = r.id; p.field_sources.owner = 'transcript'; delete p.candidates.notes.owner; }
    }
  }
}

function workInMeetingScope(db, meeting, w) {
  if (meeting.project_id && w.project_id === meeting.project_id) return true;
  return !!meeting.org_unit_id && orgWithin(db, w.org_unit_id, meeting.org_unit_id);
}

function userTarget(db, meeting, p, targetId) {
  const w = getWork(db, String(targetId));
  if (!w) throw new AppError(422, 'bad_target', 'ไม่พบงานรหัสนี้ ระบบจะไม่สร้างงานใหม่แทน');
  if (!workInMeetingScope(db, meeting, w)) throw new AppError(422, 'target_out_of_scope', 'งานนี้อยู่นอกขอบเขตของการประชุม');
  setTarget(db, p, w);
  p.field_sources.target = 'user';
  delete p.candidates.notes.target;
}

const EDIT_KEYS = ['title', 'kind', 'projectId', 'orgUnitId', 'targetId', 'ownerId', 'dueDate', 'noDeadline', 'status', 'duplicateDecision'];
const ASSIGN_KEYS = ['ownerId', 'dueDate', 'noDeadline', 'status', 'duplicateDecision'];

export function edit(db, id, revision, actorId, edits) {
  return tx(db, () => {
    const { p, meeting } = ctx(db, id);
    requireOpen(p);
    requireRevision(p, revision);
    if (!edits || typeof edits !== 'object') throw new AppError(422, 'bad_edit', 'ไม่มีข้อมูลที่จะแก้');
    const keys = Object.keys(edits);
    const unknown = keys.filter((k) => !EDIT_KEYS.includes(k));
    if (!keys.length || unknown.length) throw new AppError(422, 'bad_edit', `แก้ไขช่องนี้ไม่ได้: ${unknown.join(', ') || '(ว่าง)'}`);
    const perm = permissions(db, meeting, p, actorId);
    const needAssign = keys.some((k) => ASSIGN_KEYS.includes(k));
    const needMeta = keys.some((k) => !ASSIGN_KEYS.includes(k));
    if ((needMeta && !perm.canEditMeta) || (needAssign && !perm.canAssign)) {
      throw new AppError(403, 'forbidden', needAssign && !perm.canAssign
        ? 'เฉพาะผู้จ่ายงานที่มีอำนาจในขอบเขตนี้เท่านั้นที่กำหนดผู้รับผิดชอบงานหรือวันส่งได้'
        : 'ผู้ใช้ที่เลือกไม่มีสิทธิ์แก้ข้อเสนอนี้');
    }
    const before = {};
    const after = {};
    const mark = (field, from, to) => { before[field] = from ?? null; after[field] = to ?? null; };
    const isUpdate = () => p.kind === 'update_task' || p.kind === 'update_routine_occurrence';
    let reroute = false;

    if ('title' in edits) {
      const t = String(edits.title || '').trim();
      if (!t || t.length > 300) throw new AppError(422, 'bad_edit', 'หัวข้อต้องมี 1–300 ตัวอักษร');
      mark('title', p.title, t);
      p.title = t;
      p.field_sources.title = 'user';
    }
    if ('kind' in edits) {
      if (!CONVERTIBLE_FROM.includes(p.kind) || !CONVERTIBLE_TO.includes(edits.kind)) throw new AppError(422, 'bad_edit', 'เปลี่ยนประเภทแบบนี้ไม่ได้');
      mark('kind', p.kind, edits.kind);
      p.kind = edits.kind;
      p.field_sources.kind = 'user';
      reroute = true;
    }
    if ('projectId' in edits || 'orgUnitId' in edits) {
      if (!SCOPED_KINDS.includes(p.kind)) throw new AppError(422, 'bad_edit', 'รายการประเภทนี้ใช้ขอบเขตจากงาน/รายการเดิมที่อ้างถึง');
      mark('scope', p.scope_id, edits.projectId || edits.orgUnitId);
      setScope(db, p, edits, 'user');
      reroute = true;
    }
    if ('targetId' in edits) {
      if (!isUpdate()) throw new AppError(422, 'bad_edit', 'รายการประเภทนี้ไม่มีงานเดิมให้เลือก');
      mark('target', p.target_id, edits.targetId);
      userTarget(db, meeting, p, edits.targetId);
      reroute = true;
    }
    if ('ownerId' in edits) {
      if (p.kind !== 'create_task') throw new AppError(422, 'bad_edit', 'กำหนดผู้รับผิดชอบงานได้เฉพาะข้อเสนองานใหม่ (Phase 1 ไม่เปลี่ยนเจ้าของงานเดิม)');
      const person = getPerson(db, String(edits.ownerId));
      if (!person || !person.active) throw new AppError(422, 'bad_owner', 'ไม่พบบุคคลที่เลือก');
      mark('owner', p.owner_id, person.id);
      p.owner_id = person.id;
      p.field_sources.owner = 'user';
      delete p.candidates.notes.owner;
    }
    if ('dueDate' in edits) {
      if (!isIsoDate(edits.dueDate)) throw new AppError(422, 'bad_date', 'วันส่งต้องเป็นรูปแบบ YYYY-MM-DD และเป็นวันที่ที่มีจริง');
      if (isUpdate()) { mark('patch.dueDate', p.patch.dueDate, edits.dueDate); p.patch.dueDate = edits.dueDate; }
      else if (p.kind === 'create_task') { mark('due', p.due_date, edits.dueDate); p.due_date = edits.dueDate; p.no_deadline = 0; }
      else throw new AppError(422, 'bad_edit', 'รายการประเภทนี้ไม่มีวันส่ง');
      p.field_sources.due = 'user';
      delete p.candidates.notes.due;
    }
    if ('noDeadline' in edits) {
      if (p.kind !== 'create_task' || edits.noDeadline !== true) throw new AppError(422, 'bad_edit', 'ยืนยัน "ไม่มีกำหนดส่ง" ได้เฉพาะข้อเสนองานใหม่');
      mark('due', p.due_date, 'ไม่มีกำหนดส่ง (ยืนยันโดยผู้จ่ายงาน)');
      p.due_date = null;
      p.no_deadline = 1;
      p.field_sources.due = 'user_no_deadline';
      delete p.candidates.notes.due;
    }
    if ('status' in edits) {
      if (!isUpdate() || !WORK_STATUS.includes(edits.status)) throw new AppError(422, 'bad_edit', 'สถานะไม่ถูกต้อง');
      mark('patch.status', p.patch.status, edits.status);
      p.patch.status = edits.status;
      p.field_sources.status = 'user';
    }
    if ('duplicateDecision' in edits) {
      if (edits.duplicateDecision !== 'create_new') throw new AppError(422, 'bad_edit', 'ค่าตัดสินใจไม่ถูกต้อง');
      mark('duplicateDecision', null, 'create_new');
      p.field_sources.duplicateDecision = 'create_new';
    }

    const at = nowIso();
    for (const f of Object.keys(after)) p.user_evidence.push({ field: f, value: after[f], by: actorId, at });
    p.revision += 1;
    finalize(db, meeting, p, { reroute });
    saveProposal(db, p);
    audit(db, { actorId, action: 'edit', proposalId: p.id, proposalRevision: p.revision, before, after });
    return p;
  });
}

/** People this proposal may be handed to: holders of a role with authority over it, or the meeting's coordinators. */
export function redirectTargets(db, meeting, p, actorId = null) {
  const ids = new Set();
  // The facilitator (or the meeting's chair) may name anyone as delegator.
  if (isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId)) for (const x of db.prepare('SELECT id FROM person WHERE active = 1').all()) ids.add(x.id);
  for (const o of authorityOptions(p)) for (const id of holders(db, o.role, o.scopeType, o.scopeId)) ids.add(id);
  for (const x of db.prepare('SELECT id FROM person WHERE active = 1').all()) {
    if (isCoordinator(db, meeting, x.id) || isMeetingOwner(db, meeting, x.id)) ids.add(x.id);
  }
  // While no delegator has been named the item only sits with the facilitator, who may well take it themself.
  if (p.state !== 'pending_routing') ids.delete(p.reviewer_id);
  return [...ids];
}

export function redirect(db, id, revision, actorId, { toPersonId, reason } = {}) {
  return tx(db, () => {
    const { p, meeting } = ctx(db, id);
    requireOpen(p);
    requireRevision(p, revision);
    if (!permissions(db, meeting, p, actorId).canRedirect) throw new AppError(403, 'forbidden', 'ผู้ใช้ที่เลือกไม่มีสิทธิ์ส่งต่อรายการนี้');
    const byFacilitator = isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId);
    const why = String(reason || '').trim() || (byFacilitator ? 'ผู้นำประชุมกำหนดผู้จ่ายงาน' : '');
    if (why.length < 3 || why.length > 500) throw new AppError(422, 'bad_reason', 'ต้องระบุเหตุผลในการส่งต่อ');
    const to = getPerson(db, String(toPersonId));
    if (!to || !to.active) throw new AppError(422, 'bad_person', 'ไม่พบผู้จ่ายงานที่เลือก');
    const before = { reviewer: p.reviewer_id, role: p.review_role, state: p.state };
    const match = authorityOptions(p).find((o) => holders(db, o.role, o.scopeType, o.scopeId).includes(to.id));
    const toCoord = isCoordinator(db, meeting, to.id) || isMeetingOwner(db, meeting, to.id);
    if (match || ((p.kind === 'record_idea' || p.kind === 'no_action') && toCoord)) {
      Object.assign(p, {
        reviewer_id: to.id, review_role: match ? match.role : 'mac',
        review_scope_type: match ? match.scopeType : p.review_scope_type, review_scope_id: match ? match.scopeId : p.review_scope_id,
        state: p.kind === 'ask_clarification' ? 'pending_clarification' : 'pending_review',
      });
      delete p.field_sources.assignedDelegator;
    } else if (byFacilitator) {
      // No role covers this person here, so the facilitator's choice is what gives them the item. It is recorded and audited.
      Object.assign(p, { reviewer_id: to.id, review_role: 'facilitator_assigned', state: p.kind === 'ask_clarification' ? 'pending_clarification' : 'pending_review' });
      p.field_sources.assignedDelegator = { to: to.id, by: actorId, at: nowIso() };
    } else if (toCoord) {
      Object.assign(p, { reviewer_id: to.id, review_role: 'mac', state: p.kind === 'ask_clarification' ? 'pending_clarification' : 'pending_routing' });
    } else {
      throw new AppError(422, 'no_authority', `${to.display_name} ไม่มีบทบาทที่รับรายการประเภทนี้ในขอบเขตนี้ได้ จึงส่งต่อไม่ได้`);
    }
    p.routing_rule = 'REDIRECT';
    p.routing_reason = `${assignedDelegator(p) ? 'กำหนดผู้จ่ายงานโดย' : 'ส่งต่อโดย'} ${name(db, actorId)}: ${why}`;
    p.revision += 1;
    p.pending_reasons = computeReasons(p);
    saveProposal(db, p);
    audit(db, { actorId, action: 'redirect', proposalId: p.id, proposalRevision: p.revision, before, after: { reviewer: p.reviewer_id, role: p.review_role, state: p.state }, note: why });
    return p;
  });
}

export function decide(db, id, revision, actorId, { action, note } = {}) {
  return tx(db, () => {
    const { p, meeting } = ctx(db, id);
    if (action === 'reopen') {
      if (p.state !== 'deferred') throw new AppError(409, 'closed', 'เปิดใหม่ได้เฉพาะรายการที่พักไว้');
      requireRevision(p, revision);
      if (!(isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId) || p.decided_by === actorId)) {
        throw new AppError(403, 'forbidden', 'ผู้ใช้ที่เลือกไม่มีสิทธิ์เปิดรายการนี้ใหม่');
      }
      Object.assign(p, { decided_by: null, decided_at: null, decision_note: null });
      p.revision += 1;
      finalize(db, meeting, p);
      saveProposal(db, p);
      audit(db, { actorId, action: 'reopen', proposalId: p.id, proposalRevision: p.revision });
      return p;
    }
    if (action !== 'reject' && action !== 'defer') throw new AppError(422, 'bad_action', 'คำสั่งไม่ถูกต้อง');
    requireOpen(p);
    requireRevision(p, revision);
    if (!permissions(db, meeting, p, actorId).canDecide) {
      throw new AppError(403, 'forbidden', 'เฉพาะผู้จ่ายงานของรายการนี้เท่านั้นที่ปฏิเสธหรือพักรายการได้');
    }
    const before = { state: p.state };
    Object.assign(p, {
      state: action === 'reject' ? 'rejected' : 'deferred', decided_by: actorId, decided_at: nowIso(),
      decision_note: String(note || '').trim().slice(0, 500) || null,
    });
    p.revision += 1;
    saveProposal(db, p);
    audit(db, { actorId, action, proposalId: p.id, proposalRevision: p.revision, before, after: { state: p.state }, note: p.decision_note });
    return p;
  });
}

export function ackSourceRevision(db, id, revision, actorId) {
  return tx(db, () => {
    const { p, meeting } = ctx(db, id);
    requireOpen(p);
    requireRevision(p, revision);
    if (!permissions(db, meeting, p, actorId).canAck) throw new AppError(403, 'forbidden', 'ผู้ใช้ที่เลือกไม่มีสิทธิ์ตรวจทานรายการนี้');
    if (!p.field_sources.sourceRevised) throw new AppError(409, 'not_needed', 'รายการนี้ไม่ได้ติดธงฉบับแก้ไข');
    p.field_sources.sourceRevisionAck = { by: actorId, at: nowIso() };
    p.user_evidence.push({ field: 'sourceRevisionAck', value: p.field_sources.sourceRevised, by: actorId, at: nowIso() });
    p.revision += 1;
    p.pending_reasons = computeReasons(p);
    saveProposal(db, p);
    audit(db, { actorId, action: 'ack_source_revision', proposalId: p.id, proposalRevision: p.revision, note: `ยืนยันว่าตรวจทานกับ ${p.field_sources.sourceRevised} แล้ว` });
    return p;
  });
}

/** After a version conflict: re-read the target so the reviewer sees current values, then review again. */
export function refresh(db, id, actorId) {
  return tx(db, () => {
    const { p, meeting } = ctx(db, id);
    requireOpen(p);
    const perm = permissions(db, meeting, p, actorId);
    if (!perm.canEditMeta) throw new AppError(403, 'forbidden', 'ผู้ใช้ที่เลือกไม่มีสิทธิ์โหลดข้อมูลรายการนี้ใหม่');
    const w = p.target_type === 'work_item' ? getWork(db, p.target_id) : null;
    if (!w) throw new AppError(409, 'not_needed', 'รายการนี้ไม่มีงานเดิมให้โหลดใหม่');
    const before = { baseVersion: p.base_version };
    p.base_version = w.version;
    p.revision += 1;
    p.pending_reasons = computeReasons(p);
    saveProposal(db, p);
    audit(db, { actorId, action: 'refresh_target', proposalId: p.id, proposalRevision: p.revision, before, after: { baseVersion: w.version } });
    return p;
  });
}

function fail(status, code, message, extra) {
  throw new AppError(status, code, message, extra);
}

function createWorkItem(db, p) {
  const owner = getPerson(db, p.owner_id);
  if (!owner || !owner.active) fail(422, 'not_ready', 'ยังไม่มีผู้รับผิดชอบงานที่ถูกต้อง');
  if (!p.no_deadline && !isIsoDate(p.due_date)) fail(422, 'not_ready', 'ยังไม่มีวันส่งที่ถูกต้อง');
  let id;
  if (p.project_id) {
    const pr = db.prepare('SELECT * FROM project WHERE id = ?').get(p.project_id);
    if (!pr) fail(422, 'bad_scope', 'ไม่พบโปรเจกต์ของงานนี้');
    let seq = pr.next_seq;
    do { id = `${pr.task_prefix}-${seq++}`; } while (getWork(db, id));
    db.prepare('UPDATE project SET next_seq = ? WHERE id = ?').run(seq, pr.id);
  } else {
    do { id = nextId(db, 'adhoc', 'TD'); } while (getWork(db, id));
  }
  let crId = null;
  if (p.related_draft_key) {
    crId = db.prepare(
      "SELECT result_id FROM proposal WHERE meeting_revision_id = ? AND draft_key = ? AND result_type = 'change_request'",
    ).get(p.meeting_revision_id, p.related_draft_key)?.result_id ?? null;
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO work_item (id, title, owner_id, org_unit_id, project_id, type, status, due_date, no_deadline,
       change_request_id, source_proposal_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, p.title, owner.id, p.org_unit_id, p.project_id, p.project_id ? 'project_task' : 'ad_hoc', 'todo',
    p.no_deadline ? null : p.due_date, p.no_deadline ? 1 : 0, crId, p.id, now, now);
  if (crId) db.prepare('UPDATE change_request SET implementation_work_item_id = ? WHERE id = ? AND implementation_work_item_id IS NULL').run(id, crId);
  return { type: 'work_item', id, before: null, after: getWork(db, id) };
}

function patchWorkItem(db, p) {
  const w = getWork(db, p.target_id);
  if (!w) fail(422, 'bad_target', 'ไม่พบงานเดิมที่อ้างถึง');
  if (w.version !== p.base_version) {
    fail(409, 'version_conflict', `งาน ${w.id} ถูกแก้ไขไปแล้วหลังจากสร้างข้อเสนอนี้ (ตอนนี้เป็นเวอร์ชัน ${w.version}) กรุณาโหลดข้อมูลใหม่แล้วตรวจอีกครั้ง ระบบไม่เขียนทับ`, { currentVersion: w.version, baseVersion: p.base_version });
  }
  const sets = [];
  const vals = [];
  if ('dueDate' in p.patch) {
    if (!isIsoDate(p.patch.dueDate)) fail(422, 'bad_date', 'วันส่งใหม่ไม่ถูกต้อง');
    sets.push('due_date = ?', 'no_deadline = 0');
    vals.push(p.patch.dueDate);
  }
  if ('status' in p.patch) {
    if (!WORK_STATUS.includes(p.patch.status)) fail(422, 'bad_status', 'สถานะใหม่ไม่ถูกต้อง');
    sets.push('status = ?');
    vals.push(p.patch.status);
  }
  if (!sets.length) fail(422, 'not_ready', 'ไม่มีค่าที่จะเปลี่ยน');
  const r = db.prepare(`UPDATE work_item SET ${sets.join(', ')}, version = version + 1, updated_at = ? WHERE id = ? AND version = ?`)
    .run(...vals, nowIso(), w.id, p.base_version);
  if (r.changes !== 1) fail(409, 'version_conflict', 'งานถูกแก้ไขพร้อมกัน กรุณาโหลดใหม่');
  return { type: 'work_item', id: w.id, before: w, after: getWork(db, w.id) };
}

function createChangeRequest(db, p, actorId) {
  let current = {};
  if (p.target_type === 'routine_template') {
    const rt = db.prepare('SELECT * FROM routine_template WHERE id = ?').get(p.target_id);
    if (!rt) fail(422, 'bad_target', 'ไม่พบ routine ที่อ้างถึง');
    if (rt.active_version !== p.base_version) fail(409, 'version_conflict', 'routine ถูกเปลี่ยนเวอร์ชันไปแล้ว กรุณาโหลดใหม่', { currentVersion: rt.active_version });
    current = { title: rt.title, activeVersion: rt.active_version, recurrence: rt.recurrence };
  } else if (p.target_type === 'kpi') {
    const t = db.prepare('SELECT value, version FROM kpi_target WHERE kpi_id = ? AND period = ? ORDER BY version DESC LIMIT 1').get(p.target_id, p.patch.period);
    if (!t) fail(422, 'bad_target', 'ไม่พบเป้าหมาย KPI ของช่วงที่อ้างถึง');
    if (t.version !== p.base_version) fail(409, 'version_conflict', 'เป้าหมาย KPI ถูกเปลี่ยนไปแล้ว กรุณาโหลดใหม่', { currentVersion: t.version });
    current = { period: p.patch.period, target: t.value, targetVersion: t.version };
  }
  const id = nextId(db, 'cr', 'CR');
  const impl = db.prepare(
    "SELECT result_id FROM proposal WHERE meeting_revision_id = ? AND related_draft_key = ? AND result_type = 'work_item'",
  ).get(p.meeting_revision_id, p.draft_key)?.result_id ?? null;
  db.prepare(
    `INSERT INTO change_request (id, kind, target_type, target_id, title, current_state, proposed_state, impact_note,
       authority_role, authority_person_id, status, effective_date, evidence, implementation_work_item_id, proposal_id,
       meeting_revision_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, CR_KIND[p.kind], p.target_type, p.target_id, p.title, j(current), j(p.patch),
    'Phase 1 เก็บคำขอและสถานะเท่านั้น ยังไม่มีผลกับแม่แบบ/เป้าหมายจริง', p.review_role, actorId,
    'approved_not_implemented', null, j(p.evidence), impl, p.id, p.meeting_revision_id, nowIso());
  if (impl) db.prepare('UPDATE work_item SET change_request_id = ? WHERE id = ? AND change_request_id IS NULL').run(id, impl);
  return { type: 'change_request', id, before: current, after: { status: 'approved_not_implemented', proposed: p.patch } };
}

function applyInTx(db, { proposalId, revision, idempotencyKey }, actorId) {
  const { p, meeting } = ctx(db, proposalId);
  const prior = db.prepare('SELECT * FROM apply_receipt WHERE proposal_id = ?').get(p.id);
  if (prior) return { replayed: true, receipt: prior, result: { type: p.result_type, id: p.result_id }, proposalId: p.id };
  if (db.prepare('SELECT 1 FROM apply_receipt WHERE idempotency_key = ?').get(idempotencyKey)) {
    fail(409, 'idempotency_key_reused', 'รหัสยืนยันนี้ถูกใช้กับรายการอื่นแล้ว');
  }
  requireOpen(p);
  requireRevision(p, revision);
  if (p.kind === 'ask_clarification') fail(422, 'not_ready', 'รายการนี้ยังเป็นคำถาม ยืนยันไม่ได้');
  if (p.state !== 'pending_review') fail(409, 'not_routed', 'รายการนี้ยังไม่มีผู้จ่ายงาน ผู้นำประชุมต้องกำหนดก่อน');
  if (p.reviewer_id !== actorId || !hasAuthority(db, meeting, p, actorId)) {
    const need = authorityOptions(p).map((o) => `${ROLE_LABEL[o.role]} ของ ${o.scopeId}`).join(' / ') || 'ผู้นำประชุม';
    fail(403, 'forbidden', `${name(db, actorId)} ไม่มีอำนาจยืนยันรายการนี้ ผู้จ่ายงานคือ ${name(db, p.reviewer_id)} (${need})`);
  }
  const reasons = computeReasons(p);
  if (reasons.length) fail(422, 'not_ready', `ยังไม่พร้อมยืนยัน: ${reasons.map((r) => REASON_TEXT[r] || r).join(' · ')}`, { reasons });
  const ev = validateEvidence(segmentMap(db, p.meeting_revision_id), p.evidence);
  if (!ev.ok) fail(422, 'evidence_invalid', `หลักฐานไม่ผ่านการตรวจ: ${ev.error}`);
  if (!getRevision(db, p.meeting_revision_id)) fail(422, 'evidence_invalid', 'ไม่พบ transcript ต้นทาง');

  let out;
  if (p.kind === 'create_task') out = createWorkItem(db, p);
  else if (p.kind === 'update_task' || p.kind === 'update_routine_occurrence') out = patchWorkItem(db, p);
  else if (CR_KIND[p.kind]) out = createChangeRequest(db, p, actorId);
  else if (p.kind === 'record_decision') {
    const id = nextId(db, 'decision', 'D');
    db.prepare('INSERT INTO decision (id, meeting_revision_id, text, evidence, authority_id, status, scope_type, scope_id, proposal_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, p.meeting_revision_id, p.title, j(p.evidence), actorId, 'recorded', p.scope_type, p.scope_id, p.id, nowIso());
    out = { type: 'decision', id, before: null, after: { text: p.title } };
  } else if (p.kind === 'record_idea') {
    const id = nextId(db, 'idea', 'I');
    db.prepare('INSERT INTO idea (id, meeting_revision_id, text, evidence, status, scope_type, scope_id, proposal_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, p.meeting_revision_id, p.title, j(p.evidence), 'backlog', p.scope_type, p.scope_id, p.id, nowIso());
    out = { type: 'idea', id, before: null, after: { text: p.title } };
  } else out = { type: 'none', id: null, before: null, after: null };

  const at = nowIso();
  const receiptId = nextId(db, 'receipt', 'RC');
  db.prepare('INSERT INTO apply_receipt (id, proposal_id, proposal_revision, idempotency_key, actor_id, at, result) VALUES (?,?,?,?,?,?,?)')
    .run(receiptId, p.id, p.revision, idempotencyKey, actorId, at, `${out.type}:${out.id ?? '-'}`);
  Object.assign(p, { state: 'approved_and_applied', result_type: out.type, result_id: out.id, decided_by: actorId, decided_at: at, pending_reasons: [] });
  saveProposal(db, p);
  audit(db, {
    actorId, action: 'apply', result: 'ok', proposalId: p.id, proposalRevision: p.revision, entityType: out.type, entityId: out.id,
    before: out.before, after: out.after, idempotencyKey,
    evidence: { revision: p.meeting_revision_id, segments: p.evidence.map((e) => e.seg), userEvidence: p.user_evidence.map((u) => u.field) },
    note: `receipt ${receiptId}`,
  });
  if (out.type === 'work_item') {
    const w = getWork(db, out.id);
    if (w && w.owner_id !== actorId) {
      notify(db, w.owner_id, out.before ? 'work_changed' : 'work_assigned', w.id,
        out.before ? `งาน ${w.id} ของคุณถูกแก้ตามมติที่ประชุม “${meeting.title}” โดย ${name(db, actorId)}` : `คุณได้รับงานใหม่ ${w.id} “${w.title}” จากการประชุม “${meeting.title}”`);
    }
  }
  return {
    replayed: false, receipt: db.prepare('SELECT * FROM apply_receipt WHERE id = ?').get(receiptId),
    result: { type: out.type, id: out.id }, proposalId: p.id,
  };
}

export function apply(db, req, actorId) {
  const key = String(req?.idempotencyKey || '');
  if (!/^[\w:.-]{8,120}$/.test(key)) throw new AppError(422, 'bad_key', 'ต้องมีรหัสยืนยัน (idempotency key)');
  const args = { proposalId: String(req.proposalId || ''), revision: req.revision, idempotencyKey: key };
  try {
    return tx(db, () => applyInTx(db, args, actorId));
  } catch (e) {
    if (e instanceof AppError) {
      audit(db, { actorId, action: 'apply', result: e.code, proposalId: args.proposalId, proposalRevision: Number(args.revision) || null, note: e.message.slice(0, 300), idempotencyKey: key });
    }
    throw e;
  }
}

/** Confirms several proposals. Each one is its own transaction and reports its own result. */
export function applyBatch(db, items, actorId) {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw new AppError(422, 'bad_batch', 'ต้องเลือก 1–50 รายการ');
  return items.map((it) => {
    try {
      return { proposalId: it.proposalId, ok: true, ...apply(db, it, actorId) };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return { proposalId: it?.proposalId, ok: false, code: e.code, message: e.message };
    }
  });
}

export function manualDraft(db, meetingId, actorId, body) {
  return tx(db, () => {
    const meeting = db.prepare('SELECT * FROM meeting WHERE id = ?').get(String(meetingId));
    if (!meeting) throw new AppError(404, 'not_found', 'ไม่พบการประชุมนี้');
    if (!(isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId))) {
      throw new AppError(403, 'forbidden', 'เฉพาะผู้นำประชุมหรือเจ้าของการประชุมเท่านั้นที่สร้างข้อเสนอด้วยมือได้');
    }
    const rev = db.prepare('SELECT * FROM meeting_revision WHERE meeting_id = ? ORDER BY revision DESC LIMIT 1').get(meeting.id);
    const b = body && typeof body === 'object' ? body : {};
    if (!['create_task', 'update_task', 'record_decision', 'record_idea', 'ask_clarification'].includes(b.kind)) {
      throw new AppError(422, 'bad_kind', 'ประเภทข้อเสนอด้วยมือไม่รองรับ');
    }
    const segMap = segmentMap(db, rev.id);
    const keys = Array.isArray(b.segKeys) ? b.segKeys.map(String) : [];
    const evidence = keys.map((k) => ({ seg: k, quote: segMap.get(k)?.text ?? '' }));
    const r = buildProposal(db, meeting, rev.id, segMap, { key: nextId(db, 'manual', 'MAN', 3), kind: b.kind, title: b.title, evidence }, 'manual');
    if (!r.ok) throw new AppError(422, 'evidence_invalid', r.error);
    const p = r.proposal;
    p.field_sources.title = 'user';
    p.field_sources.kind = 'user';
    const at = nowIso();
    const note = (field, value) => p.user_evidence.push({ field, value, by: actorId, at });
    note('title', p.title);
    if (b.projectId || b.orgUnitId) {
      if (b.kind !== 'update_task') { setScope(db, p, b, 'user'); note('scope', p.scope_id); }
    }
    if (b.kind === 'update_task') {
      if (b.targetId) { userTarget(db, meeting, p, b.targetId); note('target', p.target_id); }
      if (b.dueDate) {
        if (!isIsoDate(b.dueDate)) throw new AppError(422, 'bad_date', 'วันส่งต้องเป็นรูปแบบ YYYY-MM-DD');
        p.patch.dueDate = b.dueDate;
        p.field_sources.due = 'user';
        note('patch.dueDate', b.dueDate);
      }
    }
    finalize(db, meeting, p);
    insertProposal(db, p);
    audit(db, { actorId, action: 'manual_draft', proposalId: p.id, proposalRevision: 1, note: `kind=${p.kind}`, evidence: { revision: rev.id, segments: keys } });
    return p;
  });
}

/** Status change by the task owner or an authority of its scope. Never touches KPI data, templates or other items. */
/** The person who answers for the scope a work item sits in: project owner, process owner, or department manager. */
export function hasWorkAuthority(db, w, actorId) {
  return !!((w.project_id && holders(db, 'project_owner', 'project', w.project_id).includes(actorId))
    || (w.routine_template_id && holders(db, 'process_owner', 'routine', w.routine_template_id).includes(actorId))
    || (!w.project_id && !w.routine_template_id && holders(db, 'department_manager', 'org', w.org_unit_id).includes(actorId)));
}

/**
 * Direct correction of a work item outside a meeting. Only the scope's authority may do it (the same people
 * who approve meeting proposals for that scope), so an owner cannot move their own deadline unseen.
 */
export function editWork(db, id, actorId, { title, ownerId, dueDate, noDeadline, version } = {}) {
  return tx(db, () => {
    const w = getWork(db, String(id));
    if (!w) throw new AppError(404, 'not_found', 'ไม่พบงานนี้');
    if (!hasWorkAuthority(db, w, actorId)) throw new AppError(403, 'forbidden', 'แก้รายละเอียดงานได้เฉพาะผู้มีอำนาจของงานนั้น เจ้าของงานขอแก้ผ่านความเห็นหรือที่ประชุม');
    if (Number(version) !== w.version) throw new AppError(409, 'version_conflict', 'งานนี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่', { currentVersion: w.version });
    const next = { title: w.title, owner_id: w.owner_id, due_date: w.due_date, no_deadline: w.no_deadline };
    if (title !== undefined) {
      const t = typeof title === 'string' ? title.trim() : '';
      if (!t || t.length > 200) throw new AppError(422, 'bad_title', 'ชื่องานต้องมี 1–200 ตัวอักษร');
      next.title = t;
    }
    if (ownerId !== undefined) {
      if (!getPerson(db, String(ownerId))) throw new AppError(422, 'bad_owner', 'ไม่พบผู้รับผิดชอบงานที่เลือก');
      next.owner_id = String(ownerId);
    }
    if (noDeadline === true) { next.due_date = null; next.no_deadline = 1; } else if (dueDate !== undefined) {
      if (!isIsoDate(dueDate)) throw new AppError(422, 'bad_date', 'วันส่งต้องเป็นรูปแบบ YYYY-MM-DD และเป็นวันที่ที่มีจริง');
      if (w.type === 'routine_occurrence') throw new AppError(422, 'routine_due', 'วันของรอบงานประจำเปลี่ยนผ่านข้อเสนอจากที่ประชุมเท่านั้น');
      next.due_date = dueDate; next.no_deadline = 0;
    }
    const before = {};
    const after = {};
    for (const k of Object.keys(next)) if (next[k] !== w[k]) { before[k] = w[k]; after[k] = next[k]; }
    if (!Object.keys(after).length) throw new AppError(422, 'no_change', 'ยังไม่ได้แก้อะไร');
    db.prepare('UPDATE work_item SET title = ?, owner_id = ?, due_date = ?, no_deadline = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?')
      .run(next.title, next.owner_id, next.due_date, next.no_deadline, nowIso(), w.id, w.version);
    audit(db, { actorId, action: 'work_edit', entityType: 'work_item', entityId: w.id, before: { ...before, version: w.version }, after: { ...after, version: w.version + 1 } });
    const who = name(db, actorId);
    if (next.owner_id !== w.owner_id) {
      if (w.owner_id !== actorId) notify(db, w.owner_id, 'work_changed', w.id, `${who} ย้ายงาน ${w.id} ไปให้ ${name(db, next.owner_id)}`);
      if (next.owner_id !== actorId) notify(db, next.owner_id, 'work_assigned', w.id, `${who} มอบงาน ${w.id} “${next.title}” ให้คุณ`);
    } else if (w.owner_id !== actorId) notify(db, w.owner_id, 'work_changed', w.id, `${who} แก้รายละเอียดงาน ${w.id} ของคุณ`);
    return getWork(db, w.id);
  });
}

/**
 * The person who handed the work out and checks it when it comes back: whoever approved the proposal that
 * created it, or else the authority of the scope it sits in. Null when there is nobody but the owner.
 */
export function workDelegator(db, w) {
  if (w.source_proposal_id) {
    const by = db.prepare('SELECT decided_by FROM proposal WHERE id = ?').get(w.source_proposal_id)?.decided_by;
    if (by && getPerson(db, by)?.active) return by;
  }
  const list = w.project_id ? holders(db, 'project_owner', 'project', w.project_id)
    : w.routine_template_id ? holders(db, 'process_owner', 'routine', w.routine_template_id)
      : holders(db, 'department_manager', 'org', w.org_unit_id);
  return list[0] || null;
}

const canCheck = (db, w, actorId) => !!actorId && (workDelegator(db, w) === actorId || hasWorkAuthority(db, w, actorId));

/**
 * The owner moves their own work. "done" from the owner does not close it: it goes to the delegator as
 * "review", and only the delegator's acceptance makes it done. Sending it back is returnWork().
 */
export function setWorkStatus(db, id, actorId, { status, version } = {}) {
  return tx(db, () => {
    const w = getWork(db, String(id));
    if (!w) throw new AppError(404, 'not_found', 'ไม่พบงานนี้');
    if (!WORK_STATUS.includes(status)) throw new AppError(422, 'bad_status', 'สถานะไม่ถูกต้อง');
    const checker = canCheck(db, w, actorId);
    if (w.owner_id !== actorId && !checker) {
      throw new AppError(403, 'forbidden', 'เปลี่ยนสถานะได้เฉพาะเจ้าของงานหรือผู้มีอำนาจของงานนั้น');
    }
    if (Number(version) !== w.version) throw new AppError(409, 'version_conflict', 'งานนี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่', { currentVersion: w.version });
    const delegator = workDelegator(db, w);
    const next = status === 'done' && !checker && delegator ? 'review' : status;
    if (next === w.status) throw new AppError(422, 'no_change', next === 'review' ? 'งานนี้ส่งให้ผู้จ่ายงานตรวจรับแล้ว กำลังรอผล' : 'งานอยู่ในสถานะนี้อยู่แล้ว');
    db.prepare('UPDATE work_item SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?').run(next, nowIso(), w.id, w.version);
    audit(db, { actorId, action: 'work_status', entityType: 'work_item', entityId: w.id, before: { status: w.status, version: w.version }, after: { status: next, version: w.version + 1 } });
    const who = name(db, actorId);
    if (next === 'review') notify(db, delegator, 'work_review', w.id, `${who} ส่งงาน ${w.id} “${w.title}” ให้คุณตรวจรับ`);
    else if (next === 'done' && w.status === 'review' && w.owner_id !== actorId) notify(db, w.owner_id, 'work_accepted', w.id, `${who} ตรวจรับงาน ${w.id} ของคุณแล้ว งานเสร็จสมบูรณ์`);
    else if (w.owner_id !== actorId) notify(db, w.owner_id, 'work_status', w.id, `${who} เปลี่ยนสถานะงาน ${w.id} ของคุณ`);
    return getWork(db, w.id);
  });
}

/** The delegator sends work that was handed in back to its owner, with a comment saying what to fix. */
export function returnWork(db, id, actorId, { comment, version } = {}) {
  return tx(db, () => {
    const w = getWork(db, String(id));
    if (!w) throw new AppError(404, 'not_found', 'ไม่พบงานนี้');
    if (w.status !== 'review') throw new AppError(422, 'not_in_review', 'ส่งกลับได้เฉพาะงานที่รอตรวจรับ');
    if (!canCheck(db, w, actorId)) throw new AppError(403, 'forbidden', 'ส่งงานกลับได้เฉพาะผู้จ่ายงานหรือผู้มีอำนาจของงานนั้น');
    if (Number(version) !== w.version) throw new AppError(409, 'version_conflict', 'งานนี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่', { currentVersion: w.version });
    const text = typeof comment === 'string' ? comment.trim() : '';
    if (text.length < 3) throw new AppError(422, 'empty_comment', 'ต้องเขียนว่าต้องแก้หรือทำเพิ่มอะไร ก่อนส่งงานกลับ');
    if (text.length > 1000) throw new AppError(422, 'comment_too_long', 'ความเห็นยาวเกิน 1,000 ตัวอักษร');
    db.prepare('UPDATE work_item SET status = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?').run('rework', nowIso(), w.id, w.version);
    db.prepare('INSERT INTO work_comment (work_item_id, author_id, body, created_at) VALUES (?,?,?,?)').run(w.id, actorId, `ส่งกลับแก้ไข: ${text}`, nowIso());
    audit(db, { actorId, action: 'work_return', entityType: 'work_item', entityId: w.id, before: { status: 'review', version: w.version }, after: { status: 'rework', version: w.version + 1 }, note: `ส่งกลับแก้ไข (${text.length} ตัวอักษร)` });
    notify(db, w.owner_id, 'work_returned', w.id, `${name(db, actorId)} ส่งงาน ${w.id} กลับให้คุณแก้ไข: ${text.slice(0, 120)}`);
    return getWork(db, w.id);
  });
}

/** Comment on a work item. Any active demo user may comment; the text is stored as plain text and never as HTML. */
export function addComment(db, id, actorId, { body } = {}) {
  return tx(db, () => {
    const w = getWork(db, String(id));
    if (!w) throw new AppError(404, 'not_found', 'ไม่พบงานนี้');
    const text = typeof body === 'string' ? body.trim() : '';
    if (!text) throw new AppError(422, 'empty_comment', 'ยังไม่ได้พิมพ์ความเห็น');
    if (text.length > 1000) throw new AppError(422, 'comment_too_long', 'ความเห็นยาวเกิน 1,000 ตัวอักษร');
    const r = db.prepare('INSERT INTO work_comment (work_item_id, author_id, body, created_at) VALUES (?,?,?,?)').run(w.id, actorId, text, nowIso());
    audit(db, { actorId, action: 'comment', entityType: 'work_item', entityId: w.id, note: `comment #${r.lastInsertRowid} (${text.length} ตัวอักษร)` });
    // "@name" or "@ID" tells that person inside the app. Only exact matches of a known person count.
    const people = db.prepare('SELECT id, display_name FROM person').all();
    const mentioned = new Set();
    for (const m of text.matchAll(/@([^\s@,.;:!?()]+)/g)) {
      const hits = people.filter((p) => p.id.toLowerCase() === m[1].toLowerCase() || p.display_name === m[1]);
      if (hits.length === 1) mentioned.add(hits[0].id);
    }
    mentioned.delete(actorId);
    for (const pid of mentioned) notify(db, pid, 'mention', w.id, `${name(db, actorId)} เอ่ยถึงคุณในงาน ${w.id}`);
    if (w.owner_id !== actorId && !mentioned.has(w.owner_id)) notify(db, w.owner_id, 'comment', w.id, `${name(db, actorId)} เขียนความเห็นในงาน ${w.id} ของคุณ`);
    return w;
  });
}
