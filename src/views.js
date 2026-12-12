// Read-only projections. Every view reads the same canonical rows; nothing here keeps a per-person copy.
import { pj } from './db.js';
import { isIsoDate } from './dates.js';
import { REASON_TEXT, ROLE_LABEL, computeReasons } from './route.js';
import { hasWorkAuthority, permissions, redirectTargets, workDelegator } from './review.js';
import { getPerson, getWork, meetingOfRevision, orgWithin, parseProposal, segmentMap } from './store.js';

const all = (db, sql, ...a) => db.prepare(sql).all(...a);
const one = (db, sql, ...a) => db.prepare(sql).get(...a);
const personName = (db, id) => (id ? getPerson(db, id)?.display_name ?? id : null);

export function refData(db) {
  const orgs = all(db, 'SELECT id, name, parent_id AS parentId, active FROM org_unit ORDER BY id').map((o) => ({ ...o, active: !!o.active }));
  const orgName = Object.fromEntries(orgs.map((o) => [o.id, o.name]));
  const roles = all(db, 'SELECT person_id, role, scope_type, scope_id, delegated FROM role_assignment ORDER BY id');
  return {
    orgs,
    people: all(db, 'SELECT id, display_name, org_unit_id, supervisor_id, is_admin FROM person WHERE active = 1 ORDER BY rowid').map((p) => ({
      id: p.id, name: p.display_name, orgUnitId: p.org_unit_id, orgName: orgName[p.org_unit_id], supervisorId: p.supervisor_id, isAdmin: !!p.is_admin,
      roles: roles.filter((r) => r.person_id === p.id).map((r) => ({
        role: r.role, label: ROLE_LABEL[r.role] || r.role, scopeType: r.scope_type, scopeId: r.scope_id, delegated: !!r.delegated,
      })),
    })),
    projects: all(db, 'SELECT id, title, org_unit_id AS orgUnitId, owner_id AS ownerId FROM project ORDER BY id'),
    routines: all(db, 'SELECT id, title, org_unit_id AS orgUnitId FROM routine_template ORDER BY id'),
    series: [...new Set(roles.filter((r) => r.scope_type === 'series').map((r) => r.scope_id))],
    demo: Object.fromEntries(all(db, 'SELECT key, value FROM demo_meta').map((r) => [r.key, r.value])),
  };
}

function kpiLinks(db, w) {
  const out = all(db, 'SELECT k.id, k.name, l.provenance FROM work_item_kpi l JOIN kpi k ON k.id = l.kpi_id WHERE l.work_item_id = ?', w.id)
    .map((k) => ({ id: k.id, name: k.name, link: 'direct', via: null, provenance: k.provenance }));
  const add = (rows, via) => {
    for (const k of rows) if (!out.some((o) => o.id === k.id)) out.push({ id: k.id, name: k.name, link: 'inherited', via, provenance: k.provenance });
  };
  if (w.project_id) add(all(db, 'SELECT k.id, k.name, l.provenance FROM project_kpi l JOIN kpi k ON k.id = l.kpi_id WHERE l.project_id = ?', w.project_id), `โปรเจกต์ ${w.project_id}`);
  if (w.routine_template_id) add(all(db, 'SELECT k.id, k.name, l.provenance FROM routine_kpi l JOIN kpi k ON k.id = l.kpi_id WHERE l.routine_template_id = ?', w.routine_template_id), `routine ${w.routine_template_id}`);
  return out;
}

export function workView(db, w) {
  return {
    id: w.id, title: w.title, ownerId: w.owner_id, ownerName: personName(db, w.owner_id),
    orgUnitId: w.org_unit_id, orgName: one(db, 'SELECT name FROM org_unit WHERE id = ?', w.org_unit_id)?.name,
    projectId: w.project_id, projectTitle: w.project_id ? one(db, 'SELECT title FROM project WHERE id = ?', w.project_id)?.title : null,
    routineTemplateId: w.routine_template_id,
    routineTitle: w.routine_template_id ? one(db, 'SELECT title FROM routine_template WHERE id = ?', w.routine_template_id)?.title : null,
    periodKey: w.period_key, type: w.type, status: w.status, dueDate: w.due_date, noDeadline: !!w.no_deadline,
    version: w.version, changeRequestId: w.change_request_id, sourceProposalId: w.source_proposal_id,
    createdAt: w.created_at, updatedAt: w.updated_at, kpis: kpiLinks(db, w),
    delegatorId: workDelegator(db, w), delegatorName: personName(db, workDelegator(db, w)),
    inheritedFromId: w.inherited_from ?? null, inheritedFromName: personName(db, w.inherited_from),
  };
}

/**
 * Whose work a person may browse. `team` is everyone below them in the reporting line, at any depth.
 * `all` adds themselves and everyone in their own department or a unit beneath it.
 */
export function circle(db, actorId) {
  const me = actorId ? db.prepare('SELECT id, org_unit_id FROM person WHERE id = ?').get(actorId) : null;
  if (!me) return { team: [], peers: [], all: [] };
  const people = all(db, 'SELECT id, org_unit_id, supervisor_id FROM person');
  const team = new Set();
  for (let grew = true; grew;) {
    grew = false;
    for (const p of people) if (p.id !== me.id && !team.has(p.id) && (p.supervisor_id === me.id || team.has(p.supervisor_id))) { team.add(p.id); grew = true; }
  }
  const dept = people.filter((p) => orgWithin(db, p.org_unit_id, me.org_unit_id)).map((p) => p.id);
  // Peers: the rest of the person's own department, not themselves and not anyone already counted as their team.
  return { team: [...team], peers: dept.filter((id) => id !== me.id && !team.has(id)), all: [...new Set([me.id, ...team, ...dept])] };
}

export function workList(db, f = {}) {
  let rows = all(db, 'SELECT * FROM work_item ORDER BY (due_date IS NULL), due_date, id');
  if (f.scope) {
    const c = circle(db, f.actorId);
    const ok = new Set(f.scope === 'mine' ? [f.actorId] : f.scope === 'team' ? c.team : f.scope === 'peers' ? c.peers : c.all);
    // Work a person handed out stays in their "all" view, wherever its owner sits.
    rows = rows.filter((w) => ok.has(w.owner_id) || (f.scope === 'all' && workDelegator(db, w) === f.actorId));
  }
  if (f.ownerId) rows = rows.filter((w) => w.owner_id === f.ownerId);
  if (f.projectId) rows = rows.filter((w) => w.project_id === f.projectId);
  if (f.routineId) rows = rows.filter((w) => w.routine_template_id === f.routineId);
  if (f.orgUnitId) rows = rows.filter((w) => orgWithin(db, w.org_unit_id, f.orgUnitId));
  // `can` lets the list offer a status or due-date change in place, only to the people the detail page would let do it.
  let items = rows.map((w) => ({ ...workView(db, w), can: f.actorId ? { edit: hasWorkAuthority(db, w, f.actorId) && w.type !== 'routine_occurrence', status: w.owner_id === f.actorId || hasWorkAuthority(db, w, f.actorId) } : null }));
  if (f.kpiId) items = items.filter((w) => w.kpis.some((k) => k.id === f.kpiId));
  const q = typeof f.q === 'string' ? f.q.trim().toLowerCase().slice(0, 100) : '';
  if (q) items = items.filter((w) => [w.id, w.title, w.ownerName, w.projectId, w.projectTitle, w.routineTitle].some((v) => v && String(v).toLowerCase().includes(q)));
  return items;
}

function evidenceView(db, p, segMap) {
  return p.evidence.map((e) => {
    const s = segMap.get(e.seg);
    return { seg: e.seg, quote: e.quote, ts: s?.ts ?? null, speaker: s?.speaker_label ?? null };
  });
}

export function workDetail(db, id, actorId = null) {
  const w = getWork(db, id);
  if (!w) return null;
  const trail = all(db, "SELECT * FROM proposal WHERE result_type = 'work_item' AND result_id = ? ORDER BY decided_at", w.id).map(parseProposal).map((p) => {
    const m = meetingOfRevision(db, p.meeting_revision_id);
    return {
      proposalId: p.id, kind: p.kind, meetingId: m.id, meetingTitle: m.title, revisionId: p.meeting_revision_id,
      decidedBy: personName(db, p.decided_by), decidedAt: p.decided_at,
      evidence: evidenceView(db, p, segmentMap(db, p.meeting_revision_id)),
      userEvidence: p.user_evidence.map((u) => ({ ...u, byName: personName(db, u.by) })),
      receipt: one(db, 'SELECT id, at, idempotency_key AS idempotencyKey FROM apply_receipt WHERE proposal_id = ?', p.id),
    };
  });
  const cr = w.change_request_id ? one(db, 'SELECT id, title, status FROM change_request WHERE id = ?', w.change_request_id) : null;
  const comments = all(db, 'SELECT * FROM work_comment WHERE work_item_id = ? ORDER BY id', w.id)
    .map((c) => ({ id: c.id, authorId: c.author_id, authorName: personName(db, c.author_id), body: c.body, at: c.created_at }));
  const canEdit = !!actorId && hasWorkAuthority(db, w, actorId);
  return { ...workView(db, w), trail, changeRequest: cr, comments, audit: auditList(db, { entityId: w.id }), permissions: { canEdit, canSetStatus: canEdit || w.owner_id === actorId, canReview: w.status === 'review' && !!actorId && (canEdit || workDelegator(db, w) === actorId) } };
}

const DIFF_LABEL = { dueDate: 'วันส่ง', status: 'สถานะ' };

export function proposalView(db, p, actorId, segMap = segmentMap(db, p.meeting_revision_id)) {
  const meeting = meetingOfRevision(db, p.meeting_revision_id);
  let target = null;
  const diff = [];
  if (p.target_type === 'work_item' && p.target_id) {
    const w = getWork(db, p.target_id);
    if (w) {
      target = { ...workView(db, w), stale: w.version !== p.base_version && p.state !== 'approved_and_applied' };
      const cur = { dueDate: w.due_date, status: w.status };
      for (const [f, to] of Object.entries(p.patch)) diff.push({ field: f, label: DIFF_LABEL[f] || f, from: cur[f] ?? null, to });
    }
  } else if (p.target_type === 'routine_template' && p.target_id) {
    const rt = one(db, 'SELECT * FROM routine_template WHERE id = ?', p.target_id);
    target = { id: rt.id, title: rt.title, activeVersion: rt.active_version, recurrence: rt.recurrence };
    diff.push({ field: 'template', label: 'แม่แบบ routine (คำขอเท่านั้น ยังไม่มีผล)', from: `เวอร์ชัน ${rt.active_version} ใช้อยู่`, to: p.patch.proposedChange });
  } else if (p.target_type === 'kpi' && p.target_id) {
    const k = one(db, 'SELECT * FROM kpi WHERE id = ?', p.target_id);
    const t = one(db, 'SELECT value FROM kpi_target WHERE kpi_id = ? AND period = ? ORDER BY version DESC LIMIT 1', k.id, p.patch.period ?? '');
    target = { id: k.id, title: `${k.name} · เป้าหมายช่วง ${p.patch.period}` };
    diff.push({ field: 'target', label: `เป้าหมาย ${p.patch.period} (คำขอเท่านั้น ยังไม่มีผล)`, from: t ? `${t.value}${k.unit}` : '-', to: `${p.patch.proposedTarget}${k.unit}` });
  }
  const cand = (ids) => ids.map((id) => {
    const x = getPerson(db, id);
    return x ? { id: x.id, name: x.display_name, orgUnitId: x.org_unit_id } : null;
  }).filter(Boolean);
  const related = p.related_draft_key
    ? one(db, 'SELECT id, title, state, result_type AS resultType, result_id AS resultId FROM proposal WHERE meeting_revision_id = ? AND draft_key = ?', p.meeting_revision_id, p.related_draft_key)
    : null;
  const reasons = ['approved_and_applied', 'rejected', 'deferred'].includes(p.state) ? [] : computeReasons(p);
  const perm = permissions(db, meeting, p, actorId);
  return {
    id: p.id, draftKey: p.draft_key, origin: p.origin, kind: p.kind, title: p.title, state: p.state, revision: p.revision,
    meetingId: meeting.id, meetingTitle: meeting.title, revisionId: p.meeting_revision_id,
    facilitatorId: meeting.coordinator_id, facilitatorName: personName(db, meeting.coordinator_id),
    evidence: evidenceView(db, p, segMap),
    userEvidence: p.user_evidence.map((u) => ({ ...u, byName: personName(db, u.by) })),
    fieldSources: p.field_sources, notes: p.candidates.notes || {},
    scopeType: p.scope_type, scopeId: p.scope_id, projectId: p.project_id, orgUnitId: p.org_unit_id,
    targetHint: p.target_hint, target, diff, baseVersion: p.base_version,
    targetCandidates: p.candidates.target || [], duplicates: p.candidates.duplicates || [],
    ownerHint: p.owner_hint, ownerId: p.owner_id, ownerName: personName(db, p.owner_id), ownerCandidates: cand(p.owner_candidates || []),
    dueText: p.due_text, dueDate: p.due_date, noDeadline: !!p.no_deadline, patch: p.patch, related,
    reviewRole: p.review_role, reviewRoleLabel: ROLE_LABEL[p.review_role] || p.review_role,
    reviewScopeType: p.review_scope_type, reviewScopeId: p.review_scope_id,
    reviewerId: p.reviewer_id, reviewerName: personName(db, p.reviewer_id),
    routingRule: p.routing_rule, routingReason: p.routing_reason,
    reasons: reasons.map((code) => ({ code, text: REASON_TEXT[code] || code })),
    resultType: p.result_type, resultId: p.result_id, decidedBy: personName(db, p.decided_by), decidedAt: p.decided_at, decisionNote: p.decision_note,
    receipt: one(db, 'SELECT id, at, idempotency_key AS idempotencyKey, proposal_revision AS proposalRevision FROM apply_receipt WHERE proposal_id = ?', p.id) ?? null,
    permissions: perm,
    redirectTargets: perm.canRedirect ? redirectTargets(db, meeting, p, actorId) : [],
  };
}

function meetingRow(db, m) {
  const revs = all(db, 'SELECT * FROM meeting_revision WHERE meeting_id = ? ORDER BY revision', m.id);
  const counts = {};
  for (const r of all(db, 'SELECT p.state, COUNT(*) AS n FROM proposal p JOIN meeting_revision r ON r.id = p.meeting_revision_id WHERE r.meeting_id = ? GROUP BY p.state', m.id)) counts[r.state] = r.n;
  return {
    id: m.id, title: m.title, occurredAt: m.occurred_at, timezone: m.timezone, sourceType: m.source_type, sourceKey: m.source_key,
    sourceKeyKind: m.source_key_kind, seriesId: m.series_id, projectId: m.project_id, orgUnitId: m.org_unit_id,
    ownerId: m.owner_id, ownerName: personName(db, m.owner_id), coordinatorId: m.coordinator_id, coordinatorName: personName(db, m.coordinator_id),
    revisions: revs.map((r) => ({
      id: r.id, revision: r.revision, contentHash: r.content_hash, normalizeMethod: r.normalize_method, importState: r.import_state,
      extractor: r.extractor, extractorNote: r.extractor_note, importedBy: personName(db, r.imported_by), importedAt: r.imported_at,
    })),
    counts,
  };
}

export const meetingList = (db) => all(db, 'SELECT * FROM meeting ORDER BY created_at DESC, id DESC').map((m) => meetingRow(db, m));

export function meetingDetail(db, id, actorId) {
  const m = one(db, 'SELECT * FROM meeting WHERE id = ?', id);
  if (!m) return null;
  const row = meetingRow(db, m);
  const proposals = [];
  const segments = {};
  for (const r of row.revisions) {
    const segMap = segmentMap(db, r.id);
    segments[r.id] = [...segMap.values()].map((s) => ({ seg: s.seg_key, ts: s.ts, speaker: s.speaker_label, text: s.text }));
    for (const p of all(db, 'SELECT * FROM proposal WHERE meeting_revision_id = ? ORDER BY id', r.id).map(parseProposal)) proposals.push(proposalView(db, p, actorId, segMap));
  }
  // Where this meeting's items stand: still drafts, turned into work, and how much of that work is finished.
  const made = proposals.filter((p) => p.resultType === 'work_item' && p.resultId).map((p) => one(db, 'SELECT status FROM work_item WHERE id = ?', p.resultId)).filter(Boolean);
  const progress = {
    total: proposals.length, drafts: proposals.filter((p) => String(p.state).startsWith('pending')).length,
    confirmed: proposals.filter((p) => p.state === 'approved_and_applied').length,
    dropped: proposals.filter((p) => p.state === 'rejected' || p.state === 'deferred').length,
    work: made.length, workDone: made.filter((w) => w.status === 'done').length,
  };
  return { ...row, segments, proposals, progress };
}

const TASK_KINDS = ['create_task', 'update_task', 'update_routine_occurrence'];
/** Task drafts this person is part of (to do, to hand out, or from a meeting they led), so drafts and work can sit in one list. */
export function drafts(db, actorId) {
  return all(db, "SELECT * FROM proposal WHERE state IN ('pending_routing','pending_clarification','pending_review') ORDER BY id").map(parseProposal)
    .filter((p) => TASK_KINDS.includes(p.kind))
    .map((p) => ({ p, m: meetingOfRevision(db, p.meeting_revision_id) }))
    .filter(({ p, m }) => p.reviewer_id === actorId || p.owner_id === actorId || m.coordinator_id === actorId)
    .map(({ p, m }) => ({
      id: p.id, draftKey: p.draft_key, title: p.title, kind: p.kind, state: p.state, meetingId: m.id, meetingTitle: m.title,
      ownerId: p.owner_id, ownerName: p.owner_id ? personName(db, p.owner_id) : null, dueDate: p.due_date, noDeadline: !!p.no_deadline,
      waitingId: p.reviewer_id, waitingName: p.reviewer_id ? personName(db, p.reviewer_id) : null,
    }));
}

export function queue(db, actorId) {
  return all(db, "SELECT * FROM proposal WHERE reviewer_id = ? AND state IN ('pending_routing','pending_clarification','pending_review') ORDER BY id", actorId ?? '')
    .map(parseProposal).map((p) => proposalView(db, p, actorId));
}

export function context(db) {
  const kpis = all(db, 'SELECT * FROM kpi ORDER BY id').map((k) => {
    const work = workList(db, { kpiId: k.id });
    return {
      id: k.id, name: k.name, definition: k.definition, unit: k.unit, ownerName: personName(db, k.owner_id), orgUnitId: k.org_unit_id,
      targets: all(db, 'SELECT period, value, version FROM kpi_target WHERE kpi_id = ? ORDER BY period, version', k.id),
      measurements: all(db, 'SELECT period, value, source, recorded_at AS recordedAt FROM kpi_measurement WHERE kpi_id = ? ORDER BY period', k.id),
      goals: all(db, 'SELECT goal_type AS goalType, goal_id AS goalId, provenance FROM goal_kpi WHERE kpi_id = ?', k.id),
      projects: all(db, 'SELECT p.id, p.title, l.provenance FROM project_kpi l JOIN project p ON p.id = l.project_id WHERE l.kpi_id = ?', k.id),
      routines: all(db, 'SELECT r.id, r.title, r.active_version AS activeVersion, r.recurrence, r.status, l.provenance FROM routine_kpi l JOIN routine_template r ON r.id = l.routine_template_id WHERE l.kpi_id = ?', k.id),
      workCount: work.length, workOpen: work.filter((w) => w.status !== 'done').length,
      pendingTargetRequests: all(db, "SELECT id, title, status, proposed_state AS proposed FROM change_request WHERE kind = 'kpi_target_change' AND target_id = ?", k.id)
        .map((c) => ({ ...c, proposed: pj(c.proposed) })),
    };
  });
  return {
    strategicGoals: all(db, 'SELECT * FROM strategic_goal ORDER BY id').map((g) => ({
      id: g.id, title: g.title, periodStart: g.period_start, periodEnd: g.period_end, ownerName: personName(db, g.owner_id), status: g.status,
      annualGoals: all(db, 'SELECT * FROM annual_goal WHERE strategic_goal_id = ? ORDER BY id', g.id).map((a) => ({
        id: a.id, title: a.title, periodStart: a.period_start, periodEnd: a.period_end, status: a.status,
      })),
    })),
    kpis,
    routines: all(db, 'SELECT * FROM routine_template ORDER BY id').map((r) => ({
      id: r.id, title: r.title, orgUnitId: r.org_unit_id, processOwner: personName(db, r.process_owner_id), execOwner: personName(db, r.exec_owner_id),
      recurrence: r.recurrence, activeVersion: r.active_version, status: r.status,
      occurrences: workList(db, { routineId: r.id }),
    })),
  };
}

export function records(db) {
  const meetingOf = (revId) => { const m = meetingOfRevision(db, revId); return { meetingId: m.id, meetingTitle: m.title, revisionId: revId }; };
  return {
    decisions: all(db, 'SELECT * FROM decision ORDER BY created_at DESC').map((d) => ({
      id: d.id, text: d.text, status: d.status, authority: personName(db, d.authority_id), scopeId: d.scope_id, evidence: pj(d.evidence), proposalId: d.proposal_id, createdAt: d.created_at, ...meetingOf(d.meeting_revision_id),
    })),
    changeRequests: all(db, 'SELECT * FROM change_request ORDER BY created_at DESC').map((c) => ({
      id: c.id, kind: c.kind, title: c.title, targetType: c.target_type, targetId: c.target_id, current: pj(c.current_state), proposed: pj(c.proposed_state),
      impactNote: c.impact_note, authorityRole: ROLE_LABEL[c.authority_role] || c.authority_role, authority: personName(db, c.authority_person_id),
      status: c.status, effectiveDate: c.effective_date, evidence: pj(c.evidence), proposalId: c.proposal_id, createdAt: c.created_at,
      implementationWorkItemId: c.implementation_work_item_id,
      implementationStatus: c.implementation_work_item_id ? getWork(db, c.implementation_work_item_id)?.status ?? null : null,
      ...meetingOf(c.meeting_revision_id),
    })),
    ideas: all(db, 'SELECT * FROM idea ORDER BY created_at DESC').map((i) => ({
      id: i.id, text: i.text, status: i.status, scopeId: i.scope_id, evidence: pj(i.evidence), proposalId: i.proposal_id, createdAt: i.created_at, ...meetingOf(i.meeting_revision_id),
    })),
  };
}

export function followUp(db, asOf, orgUnitId, actorId) {
  if (!isIsoDate(asOf)) return null;
  const work = workList(db, orgUnitId ? { orgUnitId } : {});
  const notDone = work.filter((w) => w.status !== 'done');
  const pend = all(db, "SELECT * FROM proposal WHERE state IN ('pending_routing','pending_clarification','pending_review') ORDER BY id")
    .map(parseProposal)
    .filter((p) => !orgUnitId || (p.org_unit_id ? orgWithin(db, p.org_unit_id, orgUnitId) : meetingOfRevision(db, p.meeting_revision_id).org_unit_id === orgUnitId))
    .map((p) => proposalView(db, p, actorId));
  const needsAssign = (p) => p.reasons.some((r) => r.code === 'owner_missing' || r.code === 'owner_ambiguous');
  return {
    asOf, orgUnitId: orgUnitId || null,
    overdue: notDone.filter((w) => w.dueDate && w.dueDate < asOf),
    open: notDone.filter((w) => !w.dueDate || w.dueDate >= asOf),
    awaitingAssignment: pend.filter((p) => p.state === 'pending_review' && needsAssign(p)),
    awaitingApproval: pend.filter((p) => p.state === 'pending_review' && !needsAssign(p)),
    pendingRouting: pend.filter((p) => p.state !== 'pending_review'),
    ...records(db),
  };
}

const daysBetween = (from, to) => Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${String(from).slice(0, 10)}T00:00:00Z`)) / 864e5);
/** In-app reminders worked out when the page is opened: nothing is sent to anyone. Late team work goes up to the supervisor; stalled drafts go to the facilitator. */
function nudges(db, actorId, today, waiting) {
  if (!isIsoDate(today) || !actorId) return [];
  const out = [];
  for (const p of waiting) {
    const row = one(db, 'SELECT updated_at FROM proposal WHERE id = ?', p.id);
    const d = daysBetween(row.updated_at, today);
    if (d >= 2) out.push({ kind: 'waiting_on_me', days: d, text: `ร่าง “${p.title}” รอคุณมา ${d} วันแล้ว`, href: p.state === 'pending_routing' ? `inbox/${p.meetingId}` : 'queue' });
  }
  for (const r of all(db, `SELECT p.id, p.title, p.reviewer_id, p.updated_at, m.id AS meeting_id FROM proposal p JOIN meeting_revision r ON r.id = p.meeting_revision_id JOIN meeting m ON m.id = r.meeting_id
      WHERE m.coordinator_id = ? AND p.state = 'pending_review' AND p.reviewer_id IS NOT NULL AND p.reviewer_id <> ? ORDER BY p.updated_at`, actorId, actorId)) {
    const d = daysBetween(r.updated_at, today);
    if (d >= 2) out.push({ kind: 'stalled_draft', days: d, text: `ร่าง “${r.title}” ค้างที่ ${personName(db, r.reviewer_id)} มา ${d} วันแล้ว`, href: `inbox/${r.meeting_id}` });
  }
  for (const w of all(db, `SELECT w.id, w.title, w.due_date, w.owner_id FROM work_item w JOIN person o ON o.id = w.owner_id
      WHERE o.supervisor_id = ? AND w.status <> 'done' AND w.due_date IS NOT NULL AND w.due_date < ? ORDER BY w.due_date`, actorId, today)) {
    const d = daysBetween(w.due_date, today);
    if (d >= 3) out.push({ kind: 'team_late', days: d, text: `งาน “${w.title}” ของ ${personName(db, w.owner_id)} เกินกำหนด ${d} วันแล้ว`, href: `work/${w.id}` });
  }
  return out.sort((a, b) => b.days - a.days).slice(0, 20);
}

/** What the home page shows one person: their review queue size, their open work and their in-app notices. */
export function home(db, actorId, today) {
  const mine = workList(db, { ownerId: actorId }).filter((w) => w.status !== 'done');
  const waiting = queue(db, actorId);
  const notices = all(db, 'SELECT * FROM notification WHERE person_id = ? ORDER BY id DESC LIMIT 30', actorId ?? '')
    .map((n) => ({ id: n.id, kind: n.kind, workItemId: n.work_item_id, text: n.text, at: n.created_at, read: !!n.read_at }));
  return {
    queueCount: waiting.length,
    // One line per proposal waiting on this person, with the single step it needs next.
    todo: waiting.map((p) => ({
      id: p.id, draftKey: p.draftKey, title: p.title, kind: p.kind, meetingId: p.meetingId, meetingTitle: p.meetingTitle,
      step: p.state === 'pending_routing' ? 'route' : p.state === 'pending_clarification' ? 'clarify' : p.permissions.canApply ? 'confirm' : 'assign',
    })),
    work: mine.map((w) => ({ ...w, overdue: !!(w.dueDate && isIsoDate(today) && w.dueDate < today) })),
    toReview: workList(db, {}).filter((w) => w.status === 'review' && w.delegatorId === actorId),
    // Direct reports and their unfinished work, for a supervisor.
    team: all(db, 'SELECT id, display_name FROM person WHERE supervisor_id = ? AND active = 1 ORDER BY display_name, id', actorId ?? '').map((m) => ({
      id: m.id, name: m.display_name,
      work: workList(db, { ownerId: m.id }).filter((w) => w.status !== 'done').map((w) => ({ ...w, overdue: !!(w.dueDate && isIsoDate(today) && w.dueDate < today) })),
    })),
    notices, unread: notices.filter((n) => !n.read).length,
    nudges: nudges(db, actorId, today, waiting),
    // People with no part in handing work out only need their own work, not the drafts pages.
    seesDrafts: waiting.length > 0 || !!one(db, 'SELECT 1 AS x FROM role_assignment WHERE person_id = ? LIMIT 1', actorId ?? '')
      || !!one(db, 'SELECT 1 AS x FROM meeting WHERE coordinator_id = ? OR owner_id = ? LIMIT 1', actorId ?? '', actorId ?? '')
      || !!one(db, 'SELECT 1 AS x FROM person WHERE id = ? AND is_admin = 1', actorId ?? '')
      || !!one(db, 'SELECT 1 AS x FROM person WHERE supervisor_id = ? AND active = 1 LIMIT 1', actorId ?? ''),
    isCoordinator: !!one(db, "SELECT 1 AS x FROM meeting WHERE coordinator_id = ? OR owner_id = ? LIMIT 1", actorId ?? '', actorId ?? '')
      || !!one(db, "SELECT 1 AS x FROM role_assignment WHERE person_id = ? AND role IN ('mac','meeting_owner') LIMIT 1", actorId ?? ''),
  };
}

export function markNoticesRead(db, actorId) {
  db.prepare('UPDATE notification SET read_at = ? WHERE person_id = ? AND read_at IS NULL').run(new Date().toISOString(), actorId);
  return { ok: true };
}

export function auditList(db, { proposalId, entityId, limit = 200 } = {}) {
  let rows;
  if (proposalId) rows = all(db, 'SELECT * FROM audit_event WHERE proposal_id = ? ORDER BY id DESC', proposalId);
  else if (entityId) rows = all(db, 'SELECT * FROM audit_event WHERE entity_id = ? ORDER BY id DESC', entityId);
  else rows = all(db, 'SELECT * FROM audit_event ORDER BY id DESC LIMIT ?', Math.min(500, Math.max(1, Number(limit) || 200)));
  return rows.map((a) => ({
    id: a.id, at: a.at, actorId: a.actor_id, actorName: personName(db, a.actor_id), action: a.action, result: a.result,
    proposalId: a.proposal_id, proposalRevision: a.proposal_revision, entityType: a.entity_type, entityId: a.entity_id,
    before: pj(a.before), after: pj(a.after), evidence: pj(a.evidence), note: a.note, idempotencyKey: a.idempotency_key,
  }));
}
