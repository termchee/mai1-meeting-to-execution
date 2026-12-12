// Reconciler: read-only lookups that turn an extractor draft into a proposal with resolved references.
// It never creates people, projects or work; anything it cannot resolve uniquely is left for a human.
import { pj } from './db.js';
import { resolveDue, meetingLocalDate } from './dates.js';
import { similarity } from './text.js';
import { blankProposal, orgWithin } from './store.js';
import { KINDS, OPEN_STATES, assignedDelegator, routeProposal, computeReasons } from './route.js';

const SIMILAR = 0.6;
const WORK_STATUS = ['todo', 'in_progress', 'blocked', 'done'];

export function validateEvidence(segMap, evidence) {
  if (!Array.isArray(evidence) || evidence.length < 1 || evidence.length > 12) {
    return { ok: false, error: 'ต้องมีหลักฐานอย่างน้อย 1 ช่วง (ไม่เกิน 12)' };
  }
  for (const e of evidence) {
    const seg = e && typeof e.seg === 'string' ? segMap.get(e.seg) : null;
    if (!seg) return { ok: false, error: `ไม่พบช่วงข้อความ ${String(e?.seg).slice(0, 30)} ใน transcript ฉบับนี้` };
    if (typeof e.quote !== 'string' || !e.quote.trim() || !seg.text.includes(e.quote)) {
      return { ok: false, error: `ข้อความอ้างอิงไม่ตรงกับช่วง ${e.seg}` };
    }
  }
  return { ok: true };
}

const inEvidence = (hint, evidence) => !!hint && evidence.some((e) => e.quote.includes(hint));

/** People whose display name or alias equals the hint. `id` is set only for a single match inside the org scope. */
export function resolvePerson(db, hint, orgId) {
  const h = String(hint || '').trim().replace(/^คุณ/, '');
  if (!h) return { id: null, candidates: [] };
  const all = db.prepare('SELECT id, display_name, aliases, org_unit_id FROM person WHERE active = 1 ORDER BY id').all()
    .filter((p) => p.display_name.replace(/^คุณ/, '') === h || pj(p.aliases, []).includes(hint.trim()));
  const scoped = orgId ? all.filter((p) => orgWithin(db, p.org_unit_id, orgId)) : all;
  const list = scoped.length ? scoped : orgId ? [] : all;
  return { id: list.length === 1 ? list[0].id : null, candidates: list.map((p) => p.id), outOfScope: all.length - scoped.length };
}

export function findSimilarWork(db, title, { projectId, orgUnitId, openOnly = true }) {
  let rows;
  if (projectId) rows = db.prepare('SELECT id, title, status FROM work_item WHERE project_id = ?').all(projectId);
  else if (orgUnitId) rows = db.prepare("SELECT id, title, status FROM work_item WHERE project_id IS NULL AND org_unit_id = ? AND type = 'ad_hoc'").all(orgUnitId);
  else return [];
  return rows
    .filter((w) => !openOnly || w.status !== 'done')
    .map((w) => ({ id: w.id, title: w.title, score: Math.round(similarity(title, w.title) * 100) / 100 }))
    .filter((w) => w.score >= SIMILAR)
    .sort((a, b) => b.score - a.score);
}

function workInScope(db, meeting, w) {
  if (meeting.project_id && w.project_id === meeting.project_id) return true;
  return !!meeting.org_unit_id && orgWithin(db, w.org_unit_id, meeting.org_unit_id);
}

function applyScope(db, meeting, p, scope) {
  const notes = p.candidates.notes;
  const setProject = (id, source) => {
    const pr = db.prepare('SELECT id, org_unit_id FROM project WHERE id = ? OR code = ?').get(id, id);
    if (!pr) { notes.context = `ไม่พบโปรเจกต์ ${id}`; return; }
    Object.assign(p, { scope_type: 'project', scope_id: pr.id, project_id: pr.id, org_unit_id: pr.org_unit_id });
    p.field_sources.scope = source;
  };
  const setOrg = (id, source) => {
    if (!id) { notes.context = 'การประชุมนี้ไม่มีบริบทหน่วยงาน'; return; }
    Object.assign(p, { scope_type: 'org', scope_id: id, project_id: null, org_unit_id: id });
    p.field_sources.scope = source;
  };
  const type = scope?.type || 'meeting';
  if (type === 'unresolved') notes.context = 'ที่ประชุมยังไม่ได้ระบุหน่วยงาน';
  else if (type === 'project') setProject(scope.ref, 'transcript');
  else if (type === 'ad_hoc_org') setOrg(meeting.org_unit_id, 'transcript');
  else if (meeting.project_id) setProject(meeting.project_id, 'meeting_context');
  else if (meeting.org_unit_id) setOrg(meeting.org_unit_id, 'meeting_context');
  else notes.context = 'การประชุมนี้ไม่มีบริบทโปรเจกต์หรือหน่วยงาน';
}

function resolveDueInto(p, dueText, meeting, evidence, into) {
  if (!dueText) return;
  if (!inEvidence(dueText, evidence)) { p.candidates.notes.due = 'วันส่งที่เสนอไม่ปรากฏในข้อความหลักฐาน จึงไม่นำมาใช้'; return; }
  const r = resolveDue(dueText, meetingLocalDate(meeting.occurred_at));
  if (r.date) { into(r.date); p.field_sources.due = 'transcript'; p.candidates.notes.dueBasis = r.basis; } else p.candidates.notes.due = r.reason;
}

/** Builds an unsaved proposal from a draft. Returns { ok:false, error } when the draft's evidence is not valid. */
export function buildProposal(db, meeting, revisionId, segMap, draft, origin = 'extractor') {
  if (!draft || !KINDS.includes(draft.kind)) return { ok: false, error: `ประเภทข้อเสนอไม่ถูกต้อง: ${String(draft?.kind).slice(0, 40)}` };
  const title = String(draft.title || '').trim().slice(0, 300);
  if (!title) return { ok: false, error: 'ข้อเสนอไม่มีหัวข้อ' };
  const ev = validateEvidence(segMap, draft.evidence);
  if (!ev.ok) return ev;

  const p = Object.assign(blankProposal(), {
    meeting_revision_id: revisionId, draft_key: String(draft.key), origin, kind: draft.kind, title,
    evidence: draft.evidence.map((e) => ({ seg: e.seg, quote: e.quote })),
    related_draft_key: draft.relatedKey || null, state: 'draft',
  });
  const notes = p.candidates.notes;
  if (draft.questions) notes.questions = draft.questions.map(String).slice(0, 5);
  if (draft.reviewNote) notes.verifier = String(draft.reviewNote).slice(0, 400);
  const changes = draft.changes || {};

  if (['create_task', 'record_decision', 'record_idea', 'ask_clarification', 'no_action', 'create_project_request', 'create_routine_request'].includes(p.kind)) {
    applyScope(db, meeting, p, draft.scope);
  }

  if (p.kind === 'create_task') {
    if (draft.ownerHint) {
      if (inEvidence(draft.ownerHint, p.evidence)) {
        p.owner_hint = draft.ownerHint;
        const r = resolvePerson(db, draft.ownerHint, p.org_unit_id || meeting.org_unit_id);
        p.owner_candidates = r.candidates;
        if (r.id) { p.owner_id = r.id; p.field_sources.owner = 'transcript'; }
        else notes.owner = r.candidates.length ? 'ชื่อนี้ตรงกับหลายคน' : 'ไม่พบชื่อนี้ในขอบเขตของการประชุม';
      } else notes.owner = 'ชื่อผู้รับผิดชอบงานที่เสนอไม่ปรากฏในข้อความหลักฐาน จึงไม่นำมาใช้';
    }
    p.due_text = draft.dueText || null;
    resolveDueInto(p, draft.dueText, meeting, p.evidence, (d) => { p.due_date = d; });
    if (p.project_id || p.org_unit_id) {
      p.candidates.duplicates = findSimilarWork(db, title, { projectId: p.project_id, orgUnitId: p.org_unit_id });
    }
  }

  if (p.kind === 'update_task' || p.kind === 'update_routine_occurrence') {
    p.target_type = 'work_item';
    p.target_hint = draft.targetHint || null;
    let w = null;
    if (draft.targetHint && inEvidence(draft.targetHint, p.evidence)) {
      const found = db.prepare('SELECT * FROM work_item WHERE id = ?').get(draft.targetHint);
      if (!found) notes.target = `ไม่พบงานรหัส ${draft.targetHint} จึงไม่สร้างงานใหม่แทน`;
      else if (!workInScope(db, meeting, found)) notes.target = `งานรหัส ${draft.targetHint} อยู่นอกขอบเขตของการประชุมนี้`;
      else w = found;
      if (w) p.field_sources.target = 'exact_id';
    } else {
      const scope = { projectId: meeting.project_id, orgUnitId: meeting.project_id ? null : meeting.org_unit_id };
      p.candidates.target = findSimilarWork(db, draft.targetTitle || title, scope);
      notes.target = p.candidates.target.length
        ? 'ไม่มีรหัสงานในข้อความ พบงานชื่อใกล้เคียง ต้องให้คนเลือก'
        : 'ไม่มีรหัสงานในข้อความ และไม่พบงานชื่อใกล้เคียงในขอบเขต';
    }
    if (w) setTarget(db, p, w);
    resolveDueInto(p, changes.dueText, meeting, p.evidence, (d) => { p.patch.dueDate = d; });
    p.due_text = changes.dueText || null;
    if (changes.status && WORK_STATUS.includes(changes.status)) p.patch.status = changes.status;
  }

  if (p.kind === 'change_routine_request' || p.kind === 'change_process_request') {
    p.target_type = 'routine_template';
    p.target_hint = draft.targetHint || null;
    const rt = draft.targetHint && inEvidence(draft.targetHint, p.evidence)
      ? db.prepare('SELECT * FROM routine_template WHERE id = ?').get(draft.targetHint) : null;
    if (rt) {
      Object.assign(p, { target_id: rt.id, scope_type: 'routine', scope_id: rt.id, org_unit_id: rt.org_unit_id, base_version: rt.active_version });
      p.field_sources.target = 'exact_id';
    } else notes.target = `ไม่พบ routine ${draft.targetHint || '(ไม่ระบุรหัส)'}`;
    p.patch = { proposedChange: String(changes.proposedChange || title).slice(0, 500) };
  }
  if (p.kind === 'create_routine_request' || p.kind === 'create_project_request') {
    p.patch = { proposedChange: String(changes.proposedChange || title).slice(0, 500) };
  }

  if (p.kind === 'change_kpi_target_request') {
    p.target_type = 'kpi';
    p.target_hint = draft.targetHint || null;
    const k = draft.targetHint && inEvidence(draft.targetHint, p.evidence)
      ? db.prepare('SELECT * FROM kpi WHERE id = ?').get(draft.targetHint) : null;
    if (k) {
      Object.assign(p, { target_id: k.id, scope_type: 'kpi', scope_id: k.id, org_unit_id: k.org_unit_id });
      p.field_sources.target = 'exact_id';
      const period = String(changes.period || '');
      const cur = db.prepare('SELECT value, version FROM kpi_target WHERE kpi_id = ? AND period = ? ORDER BY version DESC LIMIT 1').get(k.id, period);
      const proposed = Number(changes.proposedTarget);
      p.patch = { period, proposedTarget: Number.isFinite(proposed) ? proposed : null };
      if (cur) p.base_version = cur.version;
      if (!cur || !Number.isFinite(proposed) || (changes.currentTarget != null && Number(changes.currentTarget) !== cur.value)) {
        notes.kpi = cur ? `เป้าหมายที่บันทึกไว้คือ ${cur.value}` : `ไม่มีเป้าหมายของช่วง ${period}`;
      }
    } else notes.target = `ไม่พบ KPI ${draft.targetHint || '(ไม่ระบุรหัส)'}`;
  }

  finalize(db, meeting, p);
  return { ok: true, proposal: p };
}

/** Points an update proposal at a work item and takes its scope and version from that item. */
export function setTarget(db, p, w) {
  p.target_id = w.id;
  p.target_type = 'work_item';
  p.base_version = w.version;
  p.project_id = w.project_id;
  p.org_unit_id = w.org_unit_id;
  if (w.type === 'routine_occurrence') {
    p.kind = 'update_routine_occurrence';
    p.scope_type = 'routine';
    p.scope_id = w.routine_template_id;
  } else {
    p.kind = 'update_task';
    p.scope_type = w.project_id ? 'project' : 'org';
    p.scope_id = w.project_id || w.org_unit_id;
  }
}

/** Re-runs routing and blocking reasons. Call after any change to kind, scope or target. */
export function finalize(db, meeting, p, { reroute = true } = {}) {
  if (assignedDelegator(p)) {
    // A delegator named by the facilitator keeps the item through later edits.
    if (OPEN_STATES.includes(p.state)) p.state = p.kind === 'ask_clarification' ? 'pending_clarification' : 'pending_review';
  } else if (reroute) Object.assign(p, routeProposal(db, meeting, p));
  p.pending_reasons = computeReasons(p);
  return p;
}
