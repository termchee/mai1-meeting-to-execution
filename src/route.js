// Deterministic routing and authority rules. No model output decides who may review or apply.

export const KINDS = [
  'create_task', 'update_task', 'update_routine_occurrence', 'create_routine_request', 'change_routine_request',
  'change_process_request', 'change_kpi_target_request', 'create_project_request', 'record_decision', 'record_idea',
  'ask_clarification', 'no_action',
];
export const OPEN_STATES = ['pending_routing', 'pending_clarification', 'pending_review'];
const REQUEST_KINDS = ['create_routine_request', 'change_routine_request', 'change_process_request'];

export const ROLE_LABEL = {
  facilitator_assigned: 'ผู้นัดประชุมกำหนดให้เป็นผู้จ่ายงาน',
  meeting_owner: 'Meeting Owner', mac: 'ผู้นัดประชุม (Facilitator)', decision_owner: 'Decision Owner',
  project_owner: 'Project Owner', department_manager: 'Department Manager', process_owner: 'Process Owner',
  kpi_authority: 'KPI Approval Authority', project_approval: 'Project Approval Authority',
};

export function holders(db, role, scopeType, scopeId) {
  const today = new Date().toISOString().slice(0, 10);
  return db.prepare(
    `SELECT ra.person_id FROM role_assignment ra JOIN person p ON p.id = ra.person_id
      WHERE p.active = 1 AND ra.role = ? AND ra.scope_type = ? AND ra.scope_id = ?
        AND (ra.valid_from IS NULL OR ra.valid_from <= ?) AND (ra.valid_to IS NULL OR ra.valid_to >= ?)
      ORDER BY ra.person_id`,
  ).all(role, scopeType, scopeId, today, today).map((r) => r.person_id);
}

export function isCoordinator(db, meeting, actorId) {
  if (!actorId || !meeting) return false;
  if (meeting.coordinator_id === actorId) return true;
  return !!meeting.series_id && holders(db, 'mac', 'series', meeting.series_id).includes(actorId);
}
export function isMeetingOwner(db, meeting, actorId) {
  if (!actorId || !meeting) return false;
  if (meeting.owner_id === actorId) return true;
  return !!meeting.series_id && holders(db, 'meeting_owner', 'series', meeting.series_id).includes(actorId);
}
export function coordinatorOf(db, meeting) {
  if (meeting.coordinator_id) return meeting.coordinator_id;
  if (meeting.series_id) {
    const h = holders(db, 'mac', 'series', meeting.series_id);
    if (h.length === 1) return h[0];
  }
  return null;
}

const opt = (role, scopeType, scopeId) => ({ role, scopeType, scopeId });

/** Every role/scope pair that is allowed to confirm this proposal. Used again at apply time. */
export function authorityOptions(p) {
  const proj = p.project_id;
  const org = p.org_unit_id;
  if (p.kind === 'update_routine_occurrence' || REQUEST_KINDS.includes(p.kind)) {
    if (p.scope_type === 'routine' && p.scope_id) return [opt('process_owner', 'routine', p.scope_id)];
    return org ? [opt('process_owner', 'org', org)] : [];
  }
  switch (p.kind) {
    case 'create_task':
    case 'update_task':
      if (proj) return [opt('decision_owner', 'project', proj), opt('project_owner', 'project', proj), ...(org ? [opt('decision_owner', 'org', org)] : [])];
      if (org) return [opt('decision_owner', 'org', org), opt('department_manager', 'org', org)];
      return [];
    case 'change_kpi_target_request':
      return p.scope_type === 'kpi' && p.scope_id ? [opt('kpi_authority', 'kpi', p.scope_id)] : [];
    case 'create_project_request':
      return org ? [opt('project_approval', 'org', org)] : [];
    case 'record_decision':
      if (proj) return [opt('decision_owner', 'project', proj), ...(org ? [opt('decision_owner', 'org', org)] : [])];
      return org ? [opt('decision_owner', 'org', org)] : [];
    default:
      return [];
  }
}

/** The facilitator may name a delegator for one proposal; that person then has authority for that proposal only. */
export const assignedDelegator = (p) => (p.field_sources?.assignedDelegator?.to && p.field_sources.assignedDelegator.to === p.reviewer_id ? p.reviewer_id : null);

export function hasAuthority(db, meeting, p, actorId) {
  if (!actorId) return false;
  if (assignedDelegator(p) === actorId) return true;
  if (p.kind === 'record_idea' || p.kind === 'no_action') {
    return isCoordinator(db, meeting, actorId) || isMeetingOwner(db, meeting, actorId);
  }
  return authorityOptions(p).some((o) => holders(db, o.role, o.scopeType, o.scopeId).includes(actorId));
}

function preference(p) {
  const proj = p.project_id;
  const org = p.org_unit_id;
  if (p.kind === 'create_task') {
    const named = !!p.owner_id && p.field_sources?.owner === 'transcript';
    if (named) {
      return {
        rule: 'R1',
        label: 'คำสั่งชัดและระบุชื่อคน → Decision Owner หรือผู้รับมอบอำนาจในขอบเขต',
        prefs: proj
          ? [opt('decision_owner', 'project', proj), ...(org ? [opt('decision_owner', 'org', org)] : []), opt('project_owner', 'project', proj)]
          : org ? [opt('decision_owner', 'org', org), opt('department_manager', 'org', org)] : [],
      };
    }
    if (proj) return { rule: 'R3', label: 'งานในโปรเจกต์ที่ยังไม่ระบุคน → Project Owner เป็นผู้ assign', prefs: [opt('project_owner', 'project', proj)] };
    return { rule: 'R4', label: 'งานทั่วไปของหน่วยงานที่ยังไม่ระบุคน → Department Manager เป็นผู้ assign', prefs: org ? [opt('department_manager', 'org', org)] : [] };
  }
  if (p.kind === 'update_task') {
    return {
      rule: 'R2',
      label: 'แก้งานเดิม → Project Owner หรือผู้มีอำนาจของงานนั้น',
      prefs: proj ? [opt('project_owner', 'project', proj)] : org ? [opt('department_manager', 'org', org)] : [],
    };
  }
  const prefs = authorityOptions(p);
  const map = {
    update_routine_occurrence: ['R5', 'รอบงานของ routine → ผู้มีอำนาจของ routine/process (เฉพาะรอบนี้)'],
    create_routine_request: ['R6', 'คำขอสร้าง/เปลี่ยน routine หรือ process → Process Owner'],
    change_routine_request: ['R6', 'คำขอสร้าง/เปลี่ยน routine หรือ process → Process Owner'],
    change_process_request: ['R6', 'คำขอสร้าง/เปลี่ยน routine หรือ process → Process Owner'],
    change_kpi_target_request: ['R7', 'คำขอเปลี่ยนเป้าหมาย KPI → KPI Approval Authority'],
    create_project_request: ['R8', 'คำขอเปิดโปรเจกต์ใหม่ → Project Approval Authority'],
    record_decision: ['R9', 'ข้อตกลง/การตัดสินใจ → Decision Owner'],
  };
  const [rule, label] = map[p.kind] || ['R10', ''];
  return { rule, label, prefs };
}

/**
 * Decides the review queue. Returns the routing columns to store on the proposal.
 * Zero or several role holders never fall back to a senior person: the item waits with the coordinator.
 */
export function routeProposal(db, meeting, p) {
  const mac = coordinatorOf(db, meeting);
  const toMac = (state, rule, reason) => ({
    review_role: 'mac', review_scope_type: meeting.series_id ? 'series' : 'meeting',
    review_scope_id: meeting.series_id || meeting.id, reviewer_id: mac, routing_rule: rule, routing_reason: reason, state,
  });
  const notes = p.candidates?.notes || {};

  if (p.kind === 'ask_clarification') {
    return notes.context
      ? toMac('pending_routing', 'R10', `ยังไม่ทราบขอบเขตงาน (${notes.context}) → พักไว้ที่ผู้นัดประชุม ไม่ส่งต่อให้ผู้บริหารโดยอัตโนมัติ`)
      : toMac('pending_clarification', 'R10', 'รายละเอียดไม่พอ → ผู้นัดประชุมถามเพิ่มก่อนส่งต่อ');
  }
  if (p.kind === 'record_idea' || p.kind === 'no_action') {
    return toMac('pending_review', 'R11', 'ไอเดีย/ไม่ใช่งาน → ผู้นัดประชุมตรวจว่าจะเก็บไว้หรือไม่');
  }
  // An uploaded meeting is never routed by rule: the facilitator names the delegator for each item, one at a time.
  if (meeting.delegation === 'facilitator') {
    return toMac('pending_routing', 'FAC', 'รอผู้นัดประชุมกำหนดผู้จ่ายงานของรายการนี้');
  }
  if (['update_task', 'update_routine_occurrence'].includes(p.kind) && !p.target_id) {
    return toMac('pending_routing', 'R10', 'ยังระบุงานเดิมที่จะแก้ไม่ได้ → ผู้นัดประชุมเลือกงานหรือขอบเขตก่อน');
  }

  const { rule, label, prefs } = preference(p);
  if (!prefs.length) {
    return toMac('pending_routing', 'R10', 'ไม่มีบริบทหน่วยงาน/โปรเจกต์ → ผู้นัดประชุมระบุขอบเขตก่อน');
  }
  for (const o of prefs) {
    const h = holders(db, o.role, o.scopeType, o.scopeId);
    if (h.length === 1) {
      return {
        review_role: o.role, review_scope_type: o.scopeType, review_scope_id: o.scopeId, reviewer_id: h[0],
        routing_rule: rule, routing_reason: `${label} (${ROLE_LABEL[o.role]} ของ ${o.scopeId})`, state: 'pending_review',
      };
    }
    if (h.length > 1) {
      return toMac('pending_routing', 'R10', `มีผู้ถือบทบาท ${ROLE_LABEL[o.role]} ของ ${o.scopeId} มากกว่าหนึ่งคน (${h.join(', ')}) → ผู้นัดประชุมเลือกผู้จ่ายงาน`);
    }
  }
  const wanted = prefs.map((o) => `${ROLE_LABEL[o.role]} ของ ${o.scopeId}`).join(' / ');
  return toMac('pending_routing', 'R10', `ไม่พบผู้ถือบทบาทที่กำหนด (${wanted}) → พักไว้ที่ผู้นัดประชุม ไม่เดาผู้มีอำนาจเอง`);
}

export const REASON_TEXT = {
  context_missing: 'ยังไม่ทราบว่าเป็นงานของโปรเจกต์หรือหน่วยงานใด',
  owner_missing: 'ยังไม่ระบุผู้รับผิดชอบงาน',
  owner_ambiguous: 'ชื่อผู้รับผิดชอบงานตรงกับหลายคนหรือไม่พบในขอบเขต ต้องเลือกเอง',
  due_missing: 'ยังไม่มีวันส่ง (ต้องระบุวัน หรือยืนยันว่าไม่มีกำหนด)',
  due_ambiguous: 'วันส่งในข้อความไม่ชัดเจน ต้องระบุเอง',
  possible_duplicate: 'อาจซ้ำกับงานที่มีอยู่ ต้องตัดสินใจก่อน',
  target_not_found: 'ไม่พบงาน/รายการเดิมที่อ้างถึงในขอบเขตที่อนุญาต',
  target_ambiguous: 'มีงานเดิมที่อาจตรงมากกว่าหนึ่งรายการ ต้องเลือกเอง',
  patch_empty: 'ไม่มีค่าที่จะเปลี่ยนซึ่งมีหลักฐานรองรับ',
  needs_clarification: 'ต้องถามรายละเอียดเพิ่ม',
  source_revised: 'transcript ต้นทางถูกแก้ไขหลังสร้างข้อเสนอนี้ ต้องตรวจทานใหม่ก่อน',
  kpi_current_mismatch: 'ค่าเป้าหมายปัจจุบันในข้อความไม่ตรงกับข้อมูลที่บันทึกไว้',
  authority_unresolved: 'ยังไม่มีผู้จ่ายงาน (ผู้นัดประชุมต้องกำหนด)',
};

/** Reasons that block confirmation. Recomputed from the proposal's current fields after every change. */
export function computeReasons(p) {
  const r = [];
  const c = p.candidates || {};
  const notes = c.notes || {};
  const fs = p.field_sources || {};
  if (p.kind === 'create_task') {
    if (!p.project_id && !p.org_unit_id) r.push('context_missing');
    if (!p.owner_id) r.push(p.owner_hint || (p.owner_candidates || []).length ? 'owner_ambiguous' : 'owner_missing');
    if (!p.due_date && !p.no_deadline) r.push(p.due_text ? 'due_ambiguous' : 'due_missing');
    if ((c.duplicates || []).length && !fs.duplicateDecision) r.push('possible_duplicate');
  } else if (p.kind === 'update_task' || p.kind === 'update_routine_occurrence') {
    if (!p.target_id) r.push((c.target || []).length ? 'target_ambiguous' : 'target_not_found');
    else if (!Object.keys(p.patch || {}).length) r.push(notes.due ? 'due_ambiguous' : 'patch_empty');
  } else if (p.kind === 'change_routine_request' || p.kind === 'change_process_request' || p.kind === 'change_kpi_target_request') {
    if (!p.target_id) r.push('target_not_found');
    if (notes.kpi) r.push('kpi_current_mismatch');
  } else if (p.kind === 'ask_clarification') {
    r.push('needs_clarification');
  }
  if (fs.sourceRevised && !fs.sourceRevisionAck) r.push('source_revised');
  if (!p.reviewer_id || p.state === 'pending_routing') r.push('authority_unresolved');
  return r;
}
