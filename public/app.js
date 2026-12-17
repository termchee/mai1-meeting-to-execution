import { FILE_LIMIT_BYTES, docxToTranscript, fileToTranscript, suggestMeta } from './transcript-file.js';
// Single-page demo UI. All server data is rendered with textContent; nothing from a transcript is treated as HTML.
const KIND = {
  create_task: 'งานใหม่', update_task: 'แก้งานเดิม', update_routine_occurrence: 'แก้รอบงาน routine',
  create_routine_request: 'คำขอสร้าง routine', change_routine_request: 'คำขอเปลี่ยน routine', change_process_request: 'คำขอเปลี่ยนกระบวนการ',
  change_kpi_target_request: 'คำขอเปลี่ยนเป้า KPI', create_project_request: 'คำขอเปิดโปรเจกต์', record_decision: 'ข้อตกลง',
  record_idea: 'ไอเดีย', ask_clarification: 'ต้องถามเพิ่ม', no_action: 'ไม่ต้องทำอะไร',
};
// What people see on a card: seven plain labels instead of twelve system kinds.
const KIND_SHORT = { create_task: 'งานใหม่', update_task: 'แก้งานเดิม', update_routine_occurrence: 'แก้งานเดิม', create_routine_request: 'คำขอเปลี่ยนแปลง', change_routine_request: 'คำขอเปลี่ยนแปลง',
  change_process_request: 'คำขอเปลี่ยนแปลง', change_kpi_target_request: 'คำขอเปลี่ยนแปลง', create_project_request: 'คำขอเปลี่ยนแปลง', record_decision: 'ข้อตกลง', record_idea: 'ไอเดีย', ask_clarification: 'ต้องถามเพิ่ม', no_action: 'ไม่ต้องทำอะไร' };
const KIND_GROUP = (k) => (['create_task', 'update_task', 'update_routine_occurrence'].includes(k) ? 'งาน' : k === 'record_decision' ? 'ข้อตกลง' : 'อื่น ๆ');
const STATE = {
  pending_review: ['รอผู้มีอำนาจตรวจ', 'wait'], pending_routing: ['รอผู้นำประชุมกำหนดผู้จ่ายงาน', 'bad'], pending_clarification: ['รอถามเพิ่ม', 'bad'],
  approved_and_applied: ['บันทึกแล้ว', 'ok'], rejected: ['ปฏิเสธ', 'bad'], deferred: ['พักไว้', 'hold'],
};
const WSTATUS = { todo: 'ยังไม่เริ่ม', in_progress: 'กำลังทำ', blocked: 'ติดขัด', rework: 'ส่งกลับแก้ไข', review: 'รอตรวจรับ', done: 'เสร็จ' };
// The owner picks from these; "review" and "rework" are set by the hand-in and send-back steps.
const MOVABLE = ['todo', 'in_progress', 'blocked', 'done'];
const moveOpts = (w) => Object.entries(WSTATUS).filter(([v]) => MOVABLE.includes(v) || v === w.status).map(([v, l]) => opt(v, v === 'done' && w.status !== 'done' ? 'เสร็จ (ส่งตรวจรับ)' : l, v === w.status));
const WCLS = { todo: 'hold', in_progress: 'prog', blocked: 'bad', rework: 'bad', review: 'rev', done: 'ok' };
// Yellow means one thing in this app: the item is waiting on the signed-in person.
const needsMe = (w) => (w.ownerId === S.actor && ['todo', 'in_progress', 'blocked', 'rework'].includes(w.status)) || (w.delegatorId === S.actor && w.status === 'review');
const WTYPE = { project_task: 'งานโปรเจกต์', ad_hoc: 'งานทั่วไป', routine_occurrence: 'รอบงาน routine' };
const SOURCE = { transcript: 'จาก transcript', user: 'กำหนดเองโดยคน', user_no_deadline: 'คนยืนยันว่าไม่มีกำหนด', meeting_context: 'จากบริบทการประชุม', exact_id: 'ตรงรหัสในข้อความ' };
const RESULT_TYPE = { work_item: 'งาน', change_request: 'คำขอเปลี่ยนแปลง', decision: 'ข้อตกลง', idea: 'ไอเดีย', none: 'ไม่มีรายการใหม่' };
const ACTION = { work_edit: 'แก้รายละเอียดงาน', apply: 'ยืนยันและบันทึก', work_status: 'เปลี่ยนสถานะงาน', comment: 'เขียนความเห็น', edit: 'แก้ไขร่าง', redirect: 'ส่งต่อ', decide: 'ตัดสินร่าง', ack: 'ยืนยันว่าตรวจทานแล้ว', refresh: 'โหลดข้อมูลงานล่าสุด', manual_draft: 'สร้างร่างด้วยมือ', import: 'นำเข้าประชุม', extractor_error: 'AI ทำงานไม่สำเร็จ', reset: 'ล้างข้อมูลเดโม', work_inherit: 'รับงานต่อจากคนที่ลาออก', admin_org_add: 'เพิ่มบริษัท/ฝ่าย', admin_org_deactivate: 'ปิดใช้งานบริษัท/ฝ่าย', admin_org_activate: 'เปิดใช้งานบริษัท/ฝ่าย', admin_org_delete: 'ลบบริษัท/ฝ่าย', admin_person_add: 'เพิ่มพนักงาน', admin_person_move: 'ย้ายฝ่าย/หัวหน้างาน', admin_person_resign: 'บันทึกการลาออก', admin_person_unresign: 'ยกเลิกการลาออก', admin_account_set: 'ตั้งบัญชีเข้าใช้', admin_account_clear: 'ลบบัญชีเข้าใช้', work_return_owner: 'คืนงานให้เจ้าของเดิม', admin_person_deactivate: 'ปิดใช้งานพนักงาน', admin_person_activate: 'เปิดใช้งานพนักงาน', admin_person_delete: 'ลบพนักงาน' };
const RESULT = { ok: 'สำเร็จ', forbidden: 'ไม่มีสิทธิ์', conflict: 'ข้อมูลเปลี่ยนไปแล้ว', error: 'ผิดพลาด', replayed: 'บันทึกไปแล้ว' };
const ENTITY = { work_item: 'งาน', change_request: 'คำขอเปลี่ยนแปลง', decision: 'ข้อตกลง', idea: 'ไอเดีย', proposal: 'ร่าง', meeting: 'การประชุม' };
const FIELD = { owner: 'ผู้รับผิดชอบงาน', due: 'วันส่ง', scope: 'ขอบเขต', period: 'รอบ', proposedTarget: 'เป้าที่เสนอ', proposedChange: 'สิ่งที่เสนอเปลี่ยน', value: 'ค่า', unit: 'หน่วย', version: 'เวอร์ชัน', activeVersion: 'เวอร์ชันที่ใช้อยู่', active_version: 'เวอร์ชันที่ใช้อยู่', baseVersion: 'เวอร์ชันอ้างอิง', state: 'สถานะร่าง', reviewer: 'ผู้จ่ายงาน', role: 'บทบาทผู้ตรวจ', proposed: 'สิ่งที่เสนอ', type: 'ชนิดงาน', no_deadline: 'ไม่มีกำหนดส่ง', noDeadline: 'ไม่มีกำหนดส่ง', project_id: 'โปรเจกต์', projectId: 'โปรเจกต์', org_unit_id: 'หน่วยงาน', orgUnitId: 'หน่วยงาน', scopeId: 'ขอบเขต', scopeType: 'ชนิดขอบเขต', target: 'เป้า', status: 'สถานะ', due_date: 'วันส่ง', dueDate: 'วันส่ง', owner_id: 'ผู้รับผิดชอบงาน', ownerId: 'ผู้รับผิดชอบงาน', title: 'ชื่อ', text: 'ข้อความ', reviewer_id: 'ผู้จ่ายงาน', kind: 'ประเภท' };
// Role names and a few system words come from the server in English; the screen shows them in Thai.
const TERMS = [['Project Approval Authority', 'ผู้อนุมัติโปรเจกต์'], ['KPI Approval Authority', 'ผู้อนุมัติ KPI'], ['Decision Owner', 'ผู้ตัดสินใจ'], ['Project Owner', 'เจ้าของโปรเจกต์'],
  ['Department Manager', 'ผู้จัดการหน่วยงาน'], ['Process Owner', 'เจ้าของกระบวนการ'], ['Meeting Owner', 'เจ้าของการประชุม'], ['เป็นผู้ assign', 'เป็นผู้มอบหมาย'], ['transcript', 'บันทึกประชุม'], ['ข้อเสนอ', 'ร่าง'], ['comment #', 'ความเห็นที่ '], ['receipt ', 'ใบรับ ']];
const th = (text) => TERMS.reduce((t, [a, b]) => t.split(a).join(b), String(text ?? ''));
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const CR_STATUS = { approved_not_implemented: 'อนุมัติคำขอแล้ว · ยังไม่มีผลใช้จริง' };
// The first four are the everyday tabs; the rest sit behind "เพิ่มเติม". "queue" stays a page (reached from the home list) but has no tab.
const MAIN_TABS = ['home', 'import', 'inbox', 'work'];
const MORE_TABS = ['context', 'followup', 'audit', 'admin'];
const TABS = [['home', 'รอฉันทำ'], ['import', 'นำเข้าประชุม'], ['inbox', 'ร่างจากประชุม'], ['queue', 'รอฉันตรวจ'], ['work', 'งาน'], ['context', 'เป้าหมาย & KPI'], ['followup', 'ติดตาม'], ['audit', 'ประวัติ'], ['admin', 'ผู้ดูแลระบบ']];

const main = document.getElementById('main');
const S = { ref: null, actor: null, expert: false, cardMode: 'compact', openCards: new Set(), inboxFilter: 'all', keys: new Map(), workMode: 'list', calMonth: null };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'tid') el.dataset.testid = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(3)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
/** Appends children, skipping null/false (Element.append would print them as text). */
const put = (el, ...kids) => { el.append(...kids.flat(3).filter((k) => k != null && k !== false)); return el; };
/** Replaces the page content; accepts nested arrays and skips null/false. */
const mount = (...kids) => main.replaceChildren(...kids.flat(3).filter((k) => k != null && k !== false));
const chip = (text, cls = '') => h('span', { class: `chip ${cls}` }, text);
const opt = (value, label, selected) => h('option', { value, selected: selected || null }, label);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage may be unavailable */ } },
};

async function api(path, body) {
  const res = await fetch(`/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Demo-Actor': S.actor || '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || `ผิดพลาด (${res.status})`), { status: res.status, data });
  return data;
}

function flash(text, err = false) {
  const box = document.getElementById('flash');
  text = th(text);
  // Shown as a toast that stays on screen wherever the page is scrolled; a click or a newer message clears it.
  const el = h('div', { class: err ? 'err' : '', tid: err ? 'flash-error' : 'flash-ok', title: 'กดเพื่อปิด', onclick: () => { if (box.firstChild === el) box.replaceChildren(); } }, text);
  box.replaceChildren(el);
  setTimeout(() => { if (box.firstChild === el) box.replaceChildren(); }, err ? 15000 : 8000);
}
/** Shows a running timer and blocks the page while a slow request (the AI call) is in flight. Returns a function that ends it. */
function busy(text) {
  const box = document.getElementById('flash');
  const t0 = Date.now();
  const line = h('span', null, text);
  const el = h('div', { class: 'busy', tid: 'busy' }, h('span', { class: 'spin' }), line);
  box.replaceChildren(el);
  main.inert = true;
  main.setAttribute('aria-busy', 'true');
  const timer = setInterval(() => { line.textContent = `${text} · ผ่านไป ${Math.round((Date.now() - t0) / 1000)} วินาที`; }, 1000);
  const done = () => {
    clearInterval(timer);
    main.inert = false;
    main.removeAttribute('aria-busy');
    if (box.firstChild === el) box.replaceChildren();
  };
  done.set = (next) => { text = next; };
  return done;
}
async function act(fn, okText) {
  try {
    const r = await fn();
    if (okText) flash(typeof okText === 'function' ? okText(r) : okText);
    await render();
    return r;
  } catch (e) {
    flash(e.message, true);
    if (e.status === 409) await render();
    return null;
  }
}

const personName = (id) => S.ref.people.find((p) => p.id === id)?.name || id || '-';
const personLabel = (p) => `${p.name} · ${p.orgName}`;
const fmtDay = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '-');
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) + ` (${d})` : '-');
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'medium', timeStyle: 'short' }) : '-');
const route = () => {
  const [name, ...rest] = location.hash.replace(/^#/, '').split('/');
  return { name: TABS.some((t) => t[0] === name) ? name : 'home', arg: rest.join('/') ? decodeURIComponent(rest.join('/')) : null };
};
const go = (hash) => { if (location.hash === `#${hash}`) render(); else location.hash = hash; };

function idemKey(p) {
  const k = `${p.id}:${p.revision}`;
  if (!S.keys.has(k)) S.keys.set(k, `${p.id}-r${p.revision}-${crypto.randomUUID()}`);
  return S.keys.get(k);
}

// ---------- proposal card ----------
// Quotes are folded away by default; inside, long quotes are clamped to two lines with a toggle.
function evidenceBlock(evidence) {
  const one = (e) => {
    const long = e.quote.length > 110;
    const q = h('span', { class: long ? 'quote clamp' : 'quote' }, `“${e.quote}”`);
    const more = long ? h('button', { class: 'linkbtn', type: 'button', 'aria-expanded': 'false', onclick: (ev) => {
      const open = q.classList.toggle('clamp') === false;
      ev.target.textContent = open ? 'ย่อ' : 'ดูเต็ม';
      ev.target.setAttribute('aria-expanded', String(open));
    } }, 'ดูเต็ม') : null;
    return h('blockquote', { tid: `evidence-${e.seg}` }, h('span', { class: 'src' }, h('b', { class: 'who' }, e.speaker || 'ไม่ระบุผู้พูด'), h('span', { class: 'when' }, [e.ts, e.seg].filter(Boolean).join(' · '))), q, more);
  };
  if (!evidence.length) return [];
  return [h('details', { class: 'more', tid: 'evidence-box' }, h('summary', null, `ดูบทพูดจากที่ประชุม (${evidence.length} บรรทัด)`), evidence.map(one))];
}

function proposalCard(p) {
  const [stText, stCls] = STATE[p.state] || [p.state, ''];
  const cls = p.state === 'approved_and_applied' ? 'applied' : p.state === 'pending_review' ? 'pending' : p.state.startsWith('pending') ? 'stuck' : p.state === 'rejected' ? 'rejected' : 'closed';
  const k = p.draftKey;
  const perm = p.permissions;
  const kv = [];
  const more = [];
  const ROW = { 'ผู้รับผิดชอบงาน': 'owner', 'วันส่ง': 'due', 'ผู้จ่ายงาน': 'delegator' };
  const add = (dt, ...dd) => kv.push(h('dt', null, dt), h('dd', { 'data-row': ROW[dt] || null }, ...dd));
  // The three rows people act on: the answer in bold, where it came from on its own small line, "change" at the right edge.
  const val = (...c) => h('span', { class: 'val' }, ...c);
  const note = (text) => (text ? h('span', { class: 'note' }, text) : null);
  const day = (d) => h('time', { datetime: d, title: d }, fmtDay(d));
  const addMore = (dt, ...dd) => more.push(h('dt', null, dt), h('dd', null, ...dd));
  const idTag = () => null;
  // Who has to act next, and what they have to do. Shown first so nobody has to work it out from the chips.
  const fac = p.facilitatorName || 'ผู้นำประชุม';
  const ready = (p.kind !== 'create_task' || p.ownerId) && (p.kind !== 'create_task' || p.dueDate || p.noDeadline);
  const wait = p.state === 'pending_routing' ? [p.facilitatorId, fac, 'เลือกผู้จ่ายงาน']
    : p.state === 'pending_clarification' ? [p.reviewerId || p.facilitatorId, p.reviewerName || fac, 'ตอบคำถามและระบุประเภท/ขอบเขต']
      : p.state === 'pending_review' ? [p.reviewerId, p.reviewerName || 'ผู้จ่ายงาน', ready ? 'ตรวจแล้วกดยืนยัน' : 'ใส่ผู้รับผิดชอบงานและวันส่ง แล้วกดยืนยัน'] : null;
  // One line with the three things people look for; the rest of the card is folded unless it is this person's turn.
  const isTask = p.kind === 'create_task' || p.kind === 'update_task' || p.kind === 'update_routine_occurrence';
  const sumOwner = p.kind === 'create_task' ? (p.ownerName && p.ownerId ? p.ownerName : 'ยังไม่มีคนทำ') : p.target?.ownerName || '';
  const sumDue = p.kind === 'create_task' ? (p.noDeadline ? 'ไม่มีกำหนดส่ง' : p.dueDate ? `ส่ง ${shortDate(p.dueDate)}` : 'ยังไม่มีวันส่ง') : (p.patch?.dueDate ? `ส่ง ${shortDate(p.patch.dueDate)}` : '');
  const summaryLine = h('div', { class: 'sumline keep mute small', tid: `sum-${k}` }, [isTask ? sumOwner : '', isTask ? sumDue : '', p.reviewerName && p.state !== 'pending_routing' ? `ผู้จ่ายงาน ${p.reviewerName}` : ''].filter(Boolean).join(' · '));
  const waitLine = wait ? h('div', { class: `waiting keep${wait[0] === S.actor ? ' me' : ''}`, tid: `waiting-${k}`, 'data-who': wait[0] || '' }, wait[0] === S.actor ? `รอคุณ: ${wait[2]}` : `รอ ${wait[1]}: ${wait[2]}`) : null;

  if (p.target) add('งานเดิมที่จะแก้', h('a', { class: 'link', href: p.target.type ? `#work/${p.target.id}` : '#context' }, p.target.id), ` ${p.target.title}`, p.target.version ? h('span', { class: 'mute small' }, ` · เวอร์ชัน ${p.target.version}${p.target.ownerName ? ` · เจ้าของ ${p.target.ownerName} (ไม่เปลี่ยน)` : ''}`) : null);
  else if (p.notes.target) add('งานเดิมที่จะแก้', h('span', { class: 'block' }, p.notes.target));
  if (p.kind === 'create_task') {
    add('ผู้รับผิดชอบงาน', val(p.ownerId ? p.ownerName : h('span', { class: 'block' }, p.ownerHint ? `“${p.ownerHint}” ยังระบุตัวบุคคลไม่ได้${p.notes.owner ? `: ${p.notes.owner}` : ''}` : 'ยังไม่ระบุ')),
      note(p.ownerId && p.fieldSources.owner ? th(SOURCE[p.fieldSources.owner]) : ''));
    add('วันส่ง', val(p.noDeadline ? 'ไม่มีกำหนดส่ง' : p.dueDate ? day(p.dueDate) : h('span', { class: 'block' }, p.notes.due || 'ยังไม่ระบุ')),
      note(p.fieldSources.due ? `${th(SOURCE[p.fieldSources.due])}${p.dueText && p.fieldSources.due === 'transcript' ? ` “${p.dueText}”` : ''}` : ''));
  }
  if ((p.kind === 'update_task' || p.kind === 'update_routine_occurrence') && p.target?.ownerName) {
    add('ผู้รับผิดชอบงาน', val(p.target.ownerName), note('คงเดิม'));
    add('วันส่ง', p.patch.dueDate ? [val(day(p.patch.dueDate)), note(p.target.dueDate ? `เดิม ${fmtDay(p.target.dueDate)}` : '')] : p.target.dueDate ? [val(day(p.target.dueDate)), note('คงเดิม')] : val('ไม่มีกำหนดส่ง'));
  }
  add('ผู้จ่ายงาน', p.state === 'pending_routing' || !p.reviewerName ? h('span', { class: 'block', tid: `no-delegator-${p.draftKey}` }, 'ยังไม่ได้กำหนด — ผู้นำประชุมต้องเลือก') : [val(p.reviewerName), note(th(p.reviewRoleLabel))]);

  if (p.facilitatorName) addMore('ผู้นำประชุม', val(p.facilitatorName));
  if (p.scopeId) addMore('ขอบเขต', val(`${p.scopeType === 'project' ? 'โปรเจกต์' : p.scopeType === 'org' ? 'หน่วยงาน (งานทั่วไป)' : p.scopeType} ${p.scopeId}`), note(p.fieldSources.scope ? th(SOURCE[p.fieldSources.scope] || '') : ''));
  else if (p.notes.context) addMore('ขอบเขต', h('span', { class: 'block' }, p.notes.context));
  if (p.related) addMore('เกี่ยวข้องกับ', val(`${p.related.title}${p.related.resultId ? ` → ${p.related.resultId}` : ' (ยังไม่บันทึก)'}`));
  addMore('ทำไมส่งให้คนนี้', val(th(p.routingReason)), note(`กฎ ${p.routingRule}`));

  const card = h('section', { class: `card ${cls}${wait && wait[0] === S.actor ? ' mine' : ''}`, tid: `proposal-${k}`, 'data-state': p.state, 'data-reviewer': p.reviewerId || '', 'data-kind': p.kind },
    h('div', { class: 'row keep' }, h('span', { class: 'chip kind', 'data-kind': p.kind, title: KIND[p.kind] || p.kind }, KIND_SHORT[p.kind] || p.kind), chip(stText, stCls), chip(p.origin === 'manual' ? 'สร้างด้วยมือ' : `AI Auto-generated${String(p.state).startsWith('pending') ? ' · รอคนยืนยัน' : ''}`, 'mock'), h('span', { class: 'mute small' }, k)),
    h('h3', { class: 'keep', tid: `title-${k}` }, p.title),
    waitLine,
    summaryLine,
    evidenceBlock(p.evidence),
    p.diff.map((d) => h('div', { class: 'diff', tid: `diff-${k}` }, `${d.label}: `, h('span', { class: 'from' }, d.field === 'dueDate' ? fmtDay(d.from) : String(d.from ?? '-')), ' → ', h('span', { class: 'to' }, d.field === 'dueDate' ? fmtDay(d.to) : String(d.to)))),
    h('dl', { class: 'kv facts' }, kv),
    p.notes.questions ? h('div', { class: 'mute' }, `คำถามที่ต้องตอบ: ${p.notes.questions.join(' · ')}`) : null,
    p.notes.verifier ? h('div', { class: 'reasons', tid: `verifier-${k}` }, `AI ผู้ตรวจทักท้วงร่างนี้ (ผู้ร่างทบทวนแล้ว โปรดตรวจจุดนี้เป็นพิเศษ): ${p.notes.verifier}`) : null,
    p.duplicates.length ? h('div', { class: 'reasons' }, 'งานที่อาจซ้ำ: ', p.duplicates.map((d) => `${d.id} “${d.title}” (คล้าย ${Math.round(d.score * 100)}%)`).join(', ')) : null,
    p.reasons.length ? h('div', { class: 'reasons', tid: `reasons-${k}` }, 'ยังค้าง:', h('ul', null, p.reasons.map((r) => h('li', null, th(r.text))))) : null,
    h('details', { class: 'more', tid: `details-${k}` }, h('summary', null, 'รายละเอียดเพิ่มเติม'),
      h('dl', { class: 'kv facts plain' }, more),
      p.userEvidence.length ? h('div', null, h('div', { class: 'mute small' }, `ข้อมูลที่คนกำหนดเอง (${p.userEvidence.length}) ไม่ใช่คำพูดในบันทึกประชุม`),
        p.userEvidence.map((u) => h('div', { class: 'small mute', tid: `user-evidence-${k}` }, `${FIELD[u.field] || u.field} = ${u.value ?? '-'} · โดย ${u.byName} · ${fmtTime(u.at)}`))) : null,
      h('a', { class: 'link small', href: `#audit/${p.id}` }, 'ดูประวัติของรายการนี้')),
  );

  if (p.state === 'approved_and_applied') {
    put(card, h('div', { class: 'row keep', tid: `result-${k}` }, chip('บันทึกแล้ว', 'ok'),
      p.resultType === 'work_item' ? h('a', { class: 'link', href: `#work/${p.resultId}` }, `งาน ${p.resultId}`) : h('a', { class: 'link', href: '#followup' }, `${RESULT_TYPE[p.resultType] || p.resultType} ${p.resultId ?? ''}`),
      h('span', { class: 'mute small' }, `โดย ${p.decidedBy} · ${fmtTime(p.decidedAt)} · ใบรับ ${p.receipt?.id}`)));
  } else if (!p.state.startsWith('pending')) {
    put(card, h('div', { class: 'mute' }, `${stText} โดย ${p.decidedBy}${p.decisionNote ? ` — ${p.decisionNote}` : ''}`));
    if (p.state === 'deferred') put(card, h('div', { class: 'actions' }, h('button', { class: 'ghost', tid: `reopen-${k}`, onclick: () => act(() => api(`proposals/${p.id}/decide`, { revision: p.revision, action: 'reopen' }), 'เปิดรายการใหม่แล้ว') }, 'เปิดรายการนี้ใหม่')));
  } else {
    put(card, actionsFor(p, perm, k));
    // "Change" sits on the row it changes; the form opens right under the rows instead of further down the card.
    const rows = card.querySelector('dl.kv');
    const hook = (formTid, rowTids, linkTid, focusTid) => {
      const form = card.querySelector(`details[data-testid="${formTid}"]`);
      if (!form || form.open) return;
      form.classList.add('inline');
      rows.after(form);
      rowTids.forEach((rt, i) => {
        const dd = card.querySelector(`[data-row="${rt}"]`);
        if (dd) dd.append(' ', h('button', { class: 'linkbtn chg', type: 'button', tid: `${linkTid}${i ? `-${i}` : ''}`, onclick: () => { form.open = !form.open; if (form.open) form.querySelector(`[data-testid="${focusTid[i] || focusTid[0]}"]`)?.focus(); } }, 'เปลี่ยน'));
      });
    };
    hook(`reroute-box-${k}`, ['delegator'], `chg-delegator-${k}`, [`reroute-q-${k}`]);
    hook(`assign-${k}`, ['owner', 'due'], `chg-assign-${k}`, [`owner-q-${k}`, `due-${k}`]);
  }
  const myTurn = wait && wait[0] === S.actor;
  // Someone else's turn: folded to three lines. My turn: the step I have to take stays open, the background folds away.
  const fold = myTurn ? 'focus' : 'compact';
  const full = S.cardMode === 'full' || S.openCards.has(p.id);
  if (!full) card.classList.add(fold);
  if (S.cardMode !== 'full') {
    const tog = h('button', { class: 'linkbtn keep', type: 'button', tid: `toggle-${k}`, 'aria-expanded': String(full), onclick: () => {
      const open = card.classList.toggle(fold) === false;
      if (open) S.openCards.add(p.id); else S.openCards.delete(p.id);
      tog.textContent = open ? 'ย่อ' : 'ดูรายละเอียด';
      tog.setAttribute('aria-expanded', String(open));
    } }, full ? 'ย่อ' : 'ดูรายละเอียด');
    summaryLine.after(tog);
  }
  return card;
}

function actionsFor(p, perm, k) {
  const box = h('div', { class: 'actions' });
  const post = (path, body, ok) => act(() => api(`proposals/${p.id}/${path}`, { revision: p.revision, ...body }), ok);
  const isUpdate = p.kind === 'update_task' || p.kind === 'update_routine_occurrence';

  if (p.target?.stale) {
    put(box, h('div', { class: 'block', tid: `stale-${k}` }, `งาน ${p.target.id} ถูกแก้ไปแล้ว (เวอร์ชัน ${p.target.version}, ร่างอ้างเวอร์ชัน ${p.baseVersion}) ต้องโหลดใหม่แล้วตรวจอีกครั้ง`),
      perm.canEditMeta ? h('button', { class: 'ghost', tid: `refresh-${k}`, onclick: () => post('refresh', {}, 'โหลดข้อมูลงานล่าสุดแล้ว กรุณาตรวจอีกครั้ง') }, 'โหลดข้อมูลงานล่าสุด') : null);
  }
  if (p.reasons.some((r) => r.code === 'source_revised') && perm.canAck) {
    put(box, h('button', { class: 'ghost', tid: `ack-${k}`, onclick: () => post('ack', {}, 'บันทึกว่าตรวจทานกับฉบับแก้ไขแล้ว') }, 'ยืนยันว่าตรวจทานกับบันทึกประชุมฉบับแก้ไขแล้ว'));
  }

  if (perm.canEditMeta) {
    const needScope = ['create_task', 'record_decision', 'ask_clarification'].includes(p.kind) && (!p.scopeId || p.kind === 'ask_clarification');
    if (['ask_clarification', 'no_action', 'record_idea'].includes(p.kind) || needScope) {
      const kindSel = h('select', { tid: `kind-${k}` }, opt('', '(คงประเภทเดิม)'), ['create_task', 'record_decision', 'record_idea', 'no_action'].filter((x) => x !== p.kind).map((x) => opt(x, `เปลี่ยนเป็น: ${KIND[x]}`)));
      const scopeSel = h('select', { tid: `scope-${k}` }, opt('', '(คงขอบเขตเดิม)'),
        S.ref.projects.map((x) => opt(`P:${x.id}`, `โปรเจกต์ ${x.id} ${x.title}`)), S.ref.orgs.map((x) => opt(`O:${x.id}`, `งานทั่วไปของ ${x.name}`)));
      put(box, h('div', { class: 'grid' },
        h('label', { class: 'field' }, 'ผู้นำประชุม: ระบุประเภท', kindSel), h('label', { class: 'field' }, 'ผู้นำประชุม: ระบุขอบเขต', scopeSel),
        h('button', { class: 'ghost', tid: `save-meta-${k}`, onclick: () => {
          const edits = {};
          if (kindSel.value) edits.kind = kindSel.value;
          if (scopeSel.value.startsWith('P:')) edits.projectId = scopeSel.value.slice(2);
          if (scopeSel.value.startsWith('O:')) edits.orgUnitId = scopeSel.value.slice(2);
          if (!Object.keys(edits).length) return flash('ยังไม่ได้เลือกประเภทหรือขอบเขต', true);
          return post('edit', { edits }, 'บันทึกแล้ว ระบบคำนวณผู้จ่ายงานใหม่ตามกฎ');
        } }, 'บันทึกประเภท/ขอบเขต')));
    }
    if (isUpdate && !p.target) {
      const cands = p.targetCandidates;
      const tSel = cands.length ? h('select', { tid: `target-${k}` }, opt('', '(เลือกงานเดิม)'), cands.map((c) => opt(c.id, `${c.id} ${c.title} (คล้าย ${Math.round(c.score * 100)}%)`)))
        : h('input', { type: 'text', tid: `target-${k}`, placeholder: 'รหัสงานเดิม เช่น W-ROUTE-12' });
      put(box, h('div', { class: 'grid' }, h('label', { class: 'field' }, 'เลือกงานเดิมที่จะแก้', tSel),
        h('button', { class: 'ghost', tid: `save-target-${k}`, onclick: () => (tSel.value ? post('edit', { edits: { targetId: tSel.value.trim() } }, 'เลือกงานเดิมแล้ว') : flash('ยังไม่ได้เลือกงาน', true)) }, 'ใช้งานนี้')));
    }
  }

  // Until the facilitator has named a delegator, that is the only step on offer: no assign form, no dead confirm button.
  const routeFirst = p.state === 'pending_routing' && p.routingRule === 'FAC' && perm.canRedirect;
  if (!routeFirst && perm.canAssign && (p.kind === 'create_task' || isUpdate)) {
    const fields = [];
    let ownerSel = null;
    if (p.kind === 'create_task') {
      const candIds = p.ownerCandidates.map((c) => c.id);
      const sorted = [...S.ref.people].sort((a, b) => candIds.includes(b.id) - candIds.includes(a.id));
      ownerSel = h('select', { tid: `owner-${k}` });
      // Type-to-filter: matches name, id or team. The chosen person stays listed so a filter never drops the selection.
      const fill = (q) => {
        const keep = ownerSel.value || p.ownerId || '';
        const hit = sorted.filter((x) => !q || x.id === keep || personLabel(x).toLowerCase().includes(q));
        ownerSel.replaceChildren();
        put(ownerSel, opt('', hit.length ? `(เลือกผู้รับผิดชอบงาน · ${hit.length} คน)` : '(ไม่พบชื่อที่ค้นหา)'), hit.map((x) => opt(x.id, personLabel(x), x.id === keep)));
      };
      fill('');
      const ownerQ = h('input', { type: 'search', tid: `owner-q-${k}`, placeholder: 'พิมพ์ค้นหาชื่อหรือทีม', oninput: (e) => fill(e.target.value.trim().toLowerCase()) });
      fields.push(h('label', { class: 'field' }, 'ผู้รับผิดชอบงาน', ownerQ, ownerSel));
    }
    const dueIn = h('input', { type: 'date', tid: `due-${k}`, value: (isUpdate ? p.patch.dueDate : p.dueDate) || '' });
    fields.push(h('label', { class: 'field' }, isUpdate ? 'วันส่งใหม่' : 'วันส่ง', dueIn));
    const save = h('button', { class: 'ghost', tid: `save-assign-${k}`, onclick: () => {
      const edits = {};
      if (ownerSel && ownerSel.value && ownerSel.value !== p.ownerId) edits.ownerId = ownerSel.value;
      const cur = (isUpdate ? p.patch.dueDate : p.dueDate) || '';
      if (dueIn.value && dueIn.value !== cur) edits.dueDate = dueIn.value;
      if (!Object.keys(edits).length) return flash('ยังไม่มีค่าที่เปลี่ยน', true);
      return post('edit', { edits }, 'บันทึกผู้รับผิดชอบงาน/วันส่งแล้ว');
    } }, 'บันทึกผู้รับผิดชอบงาน/วันส่ง');
    const complete = (p.kind !== 'create_task' || p.ownerId) && ((isUpdate ? p.patch.dueDate : p.dueDate) || p.noDeadline);
    const form = h('div', { class: 'grid' }, fields, save);
    put(box, complete ? h('details', { tid: `assign-${k}` }, h('summary', null, 'เปลี่ยนผู้รับผิดชอบงานหรือวันส่ง'), form) : h('div', { tid: `assign-${k}` }, h('b', { class: 'small' }, p.reviewerId === S.actor ? 'กำหนดผู้รับผิดชอบงานและวันส่ง' : `กำหนดผู้รับผิดชอบงานและวันส่ง (${p.reviewerName || 'ผู้จ่ายงาน'} ยังต้องยืนยันอีกครั้ง)`), form));
    if (p.kind === 'create_task' && !p.dueDate && !p.noDeadline) {
      put(box, h('button', { class: 'ghost', tid: `nodeadline-${k}`, onclick: () => post('edit', { edits: { noDeadline: true } }, 'บันทึกว่างานนี้ไม่มีกำหนดส่ง') }, 'ยืนยันว่างานนี้ไม่มีกำหนดส่ง'));
    }
    if (p.reasons.some((r) => r.code === 'possible_duplicate')) {
      put(box, h('button', { class: 'ghost', tid: `notdup-${k}`, onclick: () => post('edit', { edits: { duplicateDecision: 'create_new' } }, 'บันทึกว่าเป็นงานใหม่ ไม่ซ้ำ') }, 'ยืนยันว่าเป็นงานใหม่ ไม่ซ้ำกับงานเดิม'));
    }
  }

  const applyBtn = h('button', { class: 'primary', tid: `apply-${k}`, disabled: !perm.canApply || null, onclick: async (e) => {
    e.target.disabled = true;
    await act(() => api('apply', { proposalId: p.id, revision: p.revision, idempotencyKey: idemKey(p) }),
      (r) => (r.replayed ? `รายการนี้บันทึกไปแล้ว (ใบรับเดิม ${r.receipt.id}) ไม่บันทึกซ้ำ` : `บันทึกแล้ว: ${RESULT_TYPE[r.result.type] || r.result.type} ${r.result.id ?? ''} · ใบรับ ${r.receipt.id}`));
  } }, p.kind.endsWith('_request') ? 'อนุมัติคำขอ (ยังไม่มีผลใช้จริง)' : 'ยืนยันและบันทึก');
  if (!routeFirst) put(box, applyBtn, perm.applyBlock ? h('div', { class: 'block', tid: `block-${k}` }, `ยืนยันไม่ได้: ${th(perm.applyBlock)}`) : null);

  if (perm.canRedirect) {
    const ok = new Set(p.redirectTargets || []);
    const q = h('input', { type: 'text', tid: `reroute-q-${k}`, placeholder: 'พิมพ์ชื่อหรือหน่วยงานเพื่อค้นหา' });
    const sel = h('select', { tid: `reroute-to-${k}` });
    const fresh = !p.reviewerId || p.state === 'pending_routing';
    const why = h('input', { type: 'text', tid: `reroute-why-${k}`, value: fresh ? 'ผู้นำประชุมกำหนดผู้จ่ายงาน' : 'แก้ผู้จ่ายงานหลังนำเข้าประชุม' });
    const warn = h('div', { class: 'block', tid: `reroute-block-${k}` });
    const btn = h('button', { class: 'ghost', tid: `reroute-${k}`, disabled: '', onclick: () => post('redirect', { toPersonId: sel.value, reason: why.value }, 'กำหนดผู้จ่ายงานแล้ว ผู้จ่ายงานต้องระบุผู้รับผิดชอบงาน วันส่ง แล้วกดยืนยัน') }, fresh ? 'กำหนดผู้จ่ายงาน' : 'ยืนยันเปลี่ยนผู้จ่ายงาน');
    const check = () => {
      const bad = sel.value && !ok.has(sel.value);
      const noWhy = why.value.trim().length < 3;
      btn.disabled = !sel.value || bad || noWhy;
      warn.textContent = bad ? `เปลี่ยนไม่ได้: ${personName(sel.value)} ไม่มีบทบาทที่รับรายการประเภทนี้ในขอบเขตนี้` : sel.value && noWhy ? 'ต้องระบุเหตุผล' : '';
    };
    const fill = () => {
      const was = sel.value;
      const t = q.value.trim().toLowerCase();
      const pool = S.ref.people.filter((x) => fresh || x.id !== p.reviewerId);
      const hits = pool.filter((x) => !t || personLabel(x).toLowerCase().includes(t));
      // One match is taken straight away; otherwise the first line says how many names are waiting in the list.
      const cur = t && hits.length === 1 ? hits[0].id : (hits.some((x) => x.id === was) ? was : '');
      const list = hits;
      sel.replaceChildren(opt('', !t ? '(เลือกผู้จ่ายงาน)' : hits.length ? `พบ ${hits.length} คน — กดเลือกที่นี่` : 'ไม่พบชื่อนี้ ลองพิมพ์สั้นลง'),
        ...list.filter((x) => ok.has(x.id)).map((x) => opt(x.id, personLabel(x), x.id === cur)),
        ...list.filter((x) => !ok.has(x.id)).map((x) => opt(x.id, `${personLabel(x)} · ไม่มีอำนาจรับเรื่องนี้`, x.id === cur)));
      check();
    };
    q.addEventListener('input', fill); sel.addEventListener('change', check); why.addEventListener('input', check);
    fill();
    // Default when nobody has been named yet: the supervisor of the person who will do the work.
    const boss = fresh && p.ownerId ? S.ref.people.find((x) => x.id === p.ownerId)?.supervisorId : null;
    if (boss && S.ref.people.some((x) => x.id === boss)) { sel.value = boss; check(); warn.textContent = sel.value === boss ? `เลือกให้ก่อนแล้ว: ${personName(boss)} เป็นหัวหน้าของผู้รับผิดชอบงาน เปลี่ยนได้` : ''; }
    put(box, h('details', { tid: `reroute-box-${k}`, open: fresh || null }, h('summary', null, fresh ? 'กำหนดผู้จ่ายงาน — ยังไม่มี' : `เปลี่ยนผู้จ่ายงาน (ตอนนี้: ${p.reviewerName || 'ยังไม่มี'})`),
      h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ค้นหา', q), h('label', { class: 'field' }, 'ผู้จ่ายงานใหม่', sel), h('label', { class: 'field' }, 'เหตุผล', why)),
      h('div', { class: 'row btns' }, btn), warn));
  }

  if (perm.canDecide || perm.canRedirect) {
    const note = h('input', { type: 'text', tid: `note-${k}`, placeholder: 'เหตุผล (จำเป็นเมื่อส่งต่อ)' });
    const toSel = h('select', { tid: `redirect-to-${k}` }, opt('', '(ส่งต่อให้ใคร)'), S.ref.people.filter((x) => x.id !== p.reviewerId).map((x) => opt(x.id, personLabel(x))));
    put(box, h('details', { tid: `more-${k}` }, h('summary', null, 'ปฏิเสธ / พักไว้ / ส่งต่อ'),
      h('div', { class: 'grid' }, h('label', { class: 'field' }, 'เหตุผล', note), perm.canRedirect ? h('label', { class: 'field' }, 'ส่งต่อให้', toSel) : null),
      h('div', { class: 'row btns' },
        perm.canRedirect ? h('button', { class: 'ghost', tid: `redirect-${k}`, onclick: () => post('redirect', { toPersonId: toSel.value, reason: note.value }, 'ส่งต่อแล้ว ผู้จ่ายงานใหม่ต้องตรวจอีกครั้ง') }, 'ส่งต่อ') : null,
        perm.canDecide ? h('button', { class: 'ghost', tid: `defer-${k}`, onclick: () => post('decide', { action: 'defer', note: note.value }, 'พักรายการไว้ ไม่มีงานถูกสร้าง') }, 'พักไว้') : null,
        perm.canDecide ? h('button', { class: 'danger', tid: `reject-${k}`, onclick: () => post('decide', { action: 'reject', note: note.value }, 'ปฏิเสธรายการแล้ว ไม่มีงานถูกสร้าง') }, 'ปฏิเสธ') : null)));
  }
  return box;
}

// ---------- views ----------
async function viewImport() {
  const [fixtures, meetings, status] = await Promise.all([api('fixtures'), api('meetings'), api('status')]);
  const ai = status.liveProvider.enabled;
  const mode = h('select', { tid: 'extractor-mode' },
    ai ? opt('ai', status.liveProvider.verifierModel ? `AI จริง 2 ตัว (ผู้ร่าง ${status.liveProvider.model} + ผู้ตรวจ ${status.liveProvider.verifierModel})` : `AI จริง (${status.liveProvider.model})`, true) : null,
    opt('mock', 'ไม่ใช้ AI (ผลตัวอย่างสำเร็จรูป / สร้างด้วยมือ)', !ai));
  const doImport = async (body) => {
    const useAi = mode.value === 'ai';
    const done = useAi ? busy('AI กำลังอ่านบันทึกประชุม ปกติใช้ราว 1 นาที') : () => {};
    // Ask the server which AI is working right now, so the banner names it and its job.
    const progressId = useAi ? Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('') : undefined;
    const stageText = { draft: (m) => `AI ตัวที่ 1 (${m}) กำลังอ่านบันทึกและร่างงาน`, verify: (m) => `AI ตัวที่ 2 (${m}) กำลังตรวจทานร่าง`, revise: (m) => `AI ตัวที่ 1 (${m}) กำลังแก้ร่างตามข้อทักท้วง` };
    const poll = useAi ? setInterval(async () => {
      try { const s = await api(`import-progress?id=${progressId}`); if (stageText[s.stage]) done.set(`${stageText[s.stage](s.model)} · ปกติรวมราว 1 นาที`); } catch { /* keep the last text */ }
    }, 1000) : null;
    let r;
    try { r = await act(() => api('import', { ...body, extractor: useAi ? 'ai' : 'mock', progressId }), null); } finally { clearInterval(poll); done(); }
    if (!r) return;
    flash(r.duplicate ? `นำเข้าซ้ำ: ${r.note}` : `${r.revised ? 'ฉบับแก้ไข: ' : 'นำเข้าแล้ว: '}ได้ร่าง ${r.created} รายการ — ${r.note}${body.sourceType === 'paste' ? ' · ขั้นถัดไป: ผู้นำประชุมเลือกผู้จ่ายงานของแต่ละรายการ' : ''}`);
    go(`inbox/${r.meetingId}`);
  };
  const people = (tid, label) => h('label', { class: 'field' }, label, h('select', { tid }, opt('', '(ไม่ระบุ)'), S.ref.people.map((p) => opt(p.id, personLabel(p)))));
  const f = {
    title: h('input', { type: 'text', tid: 'paste-title', placeholder: 'เช่น ประชุมทีมผลิตประจำสัปดาห์' }),
    date: h('input', { type: 'date', tid: 'paste-date' }), time: h('input', { type: 'time', tid: 'paste-time', value: '15:00' }),
    project: h('select', { tid: 'paste-project' }, opt('', '(ไม่ระบุ)'), S.ref.projects.map((p) => opt(p.id, `${p.id} ${p.title}`))),
    org: h('select', { tid: 'paste-org' }, opt('', '(ไม่ระบุ)'), S.ref.orgs.map((o) => opt(o.id, o.name))),
    series: h('select', { tid: 'paste-series' }, opt('', '(ไม่ระบุ)'), S.ref.series.map((s) => opt(s, s))),
    sourceKey: h('input', { type: 'text', tid: 'paste-sourcekey', placeholder: 'ไม่บังคับ ถ้ามีรหัสไฟล์ต้นทาง' }),
    text: h('textarea', { tid: 'paste-text', placeholder: 'วางบันทึกประชุมที่นี่ (ข้อมูลสมมติเท่านั้น ห้ามใช้ข้อมูลบริษัทจริง)' }),
  };
  const fileNote = h('span', { class: 'mute small', tid: 'paste-file-note' }, 'ยังไม่ได้เลือกไฟล์');
  // A picked or dropped file is read in the browser only; Word files are unpacked in memory and nothing is sent until "นำเข้า".
  const takeFile = async (picked) => {
    if (!picked) return;
    const word = /\.docx$/i.test(picked.name);
    if (picked.size > (word ? 5 * FILE_LIMIT_BYTES : FILE_LIMIT_BYTES)) { file.value = ''; return flash(word ? 'ไฟล์ Word ใหญ่เกิน 5 MB' : 'ไฟล์ใหญ่เกิน 1 MB', true); }
    const r = word ? await docxToTranscript(await picked.arrayBuffer()) : fileToTranscript(picked.name, await picked.text());
    if (r.error) { file.value = ''; return flash(r.error, true); }
    f.text.value = r.text;
    fileNote.textContent = `อ่านไฟล์ ${picked.name} แล้ว ${r.text.split('\n').length} บรรทัด — ตรวจข้อความด้านล่างก่อนกดนำเข้า`;
    autofill({ fileName: picked.name, fileModified: picked.lastModified });
  };
  const file = h('input', { type: 'file', tid: 'paste-file', accept: '.txt,.vtt,.docx,text/plain,text/vtt', onchange: () => takeFile(file.files[0]) });
  const drop = h('div', { class: 'dropzone', tid: 'paste-drop' }, h('b', null, 'ลากไฟล์บันทึกประชุมมาวางที่นี่'), h('span', { class: 'mute small' }, ' หรือกดเลือกไฟล์ · รับ .docx .txt .vtt'), file);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); takeFile(e.dataTransfer.files[0]); });
  const owner = people('paste-owner', 'เจ้าของการประชุม');
  const coord = h('label', { class: 'field' }, 'ผู้นำประชุม * — คนนี้จะเป็นผู้กำหนดว่าใครจ่ายงานแต่ละรายการ', h('select', { tid: 'paste-coordinator' }, opt('', '(เลือกผู้นำประชุม)'), S.ref.people.map((p) => opt(p.id, personLabel(p)))));
  // Fills only fields the user has left empty, marks them, and says where each guess came from.
  const autoNote = h('div', { class: 'mute small', tid: 'paste-autofill-note' });
  const FIELD_NAME = { title: 'ชื่อการประชุม', date: 'วันประชุม', time: 'เวลา', projectId: 'โปรเจกต์', orgUnitId: 'หน่วยงาน', seriesId: 'ชุดการประชุม', ownerId: 'เจ้าของการประชุม', coordinatorId: 'ผู้นำประชุม' };
  function autofill(fileInfo = {}) {
    if (!f.text.value.trim()) return flash('ยังไม่มีข้อความบันทึกประชุมให้อ่าน', true);
    const inputs = { title: f.title, date: f.date, time: f.time, projectId: f.project, orgUnitId: f.org, seriesId: f.series, ownerId: owner.querySelector('select'), coordinatorId: coord.querySelector('select') };
    const { values, why } = suggestMeta({ text: f.text.value, ref: S.ref, actorId: S.actor, ...fileInfo });
    const dateWasEmpty = !f.date.value;
    const filled = [];
    for (const [k, el] of Object.entries(inputs)) {
      const empty = k === 'time' ? dateWasEmpty && !el.dataset.touched : !el.value;
      if (!values[k] || !empty) continue;
      el.value = values[k];
      if (el.value !== values[k]) { el.value = ''; continue; }
      el.classList.add('autofilled');
      filled.push(`${FIELD_NAME[k]} (${why[k]})`);
    }
    autoNote.textContent = filled.length ? `เติมให้อัตโนมัติ ${filled.length} ช่อง โปรดตรวจก่อนนำเข้า: ${filled.join(' · ')}` : 'ไม่มีช่องว่างที่เดาได้จากบันทึกนี้';
  }
  for (const el of [f.title, f.date, f.time, f.project, f.org, f.series, owner.querySelector('select'), coord.querySelector('select')]) {
    el.addEventListener('input', () => { el.classList.remove('autofilled'); el.dataset.touched = '1'; });
  }
  const need = (label, el) => h('label', { class: 'field' }, label, el);
  mount(
    h('section', { class: 'card', tid: 'import-card' }, h('h2', null, 'นำเข้าบันทึกประชุม'),
      h('div', { class: 'stepline' }, h('span', { class: 'stepn' }, '1'), h('b', null, 'ใส่บันทึกประชุม')),
      drop, fileNote,
      need('หรือวางข้อความบันทึกประชุมที่นี่', f.text),
      h('div', { class: 'stepline' }, h('span', { class: 'stepn' }, '2'), h('b', null, 'เลือกผู้นำประชุม')),
      coord,
      h('div', { class: 'stepline' }, h('span', { class: 'stepn' }, '3'), h('b', null, 'ตรวจชื่อและวันประชุม'), h('span', { class: 'mute small' }, ' ระบบเติมให้จากไฟล์เมื่อทำได้')),
      h('div', { class: 'grid' }, need('ชื่อการประชุม *', f.title), need('วันประชุม *', f.date), need('เวลา *', f.time)), autoNote,
      h('details', { class: 'more', tid: 'paste-more', open: S.expert ? '' : null }, h('summary', null, 'ตัวเลือกเพิ่มเติม (ไม่บังคับ)'),
        h('div', { class: 'grid' }, need('โปรเจกต์', f.project), need('หน่วยงาน', f.org), need('ชุดการประชุม', f.series), owner, need('รหัสแหล่งที่มา', f.sourceKey)),
        h('div', { class: 'row btns' }, h('button', { class: 'ghost', tid: 'paste-autofill', onclick: () => autofill() }, 'เติมช่องจากบันทึกอีกครั้ง'))),
      h('div', { class: 'row btns' }, h('button', { tid: 'paste-submit', onclick: () => {
        if (!f.date.value || !f.time.value) return flash('ต้องระบุวันและเวลาประชุม', true);
        if (!coord.querySelector('select').value) { coord.querySelector('select').focus(); return flash('ต้องเลือกผู้นำประชุม ก่อนนำเข้า', true); }
        return doImport({ sourceType: 'paste', text: f.text.value, meta: {
          title: f.title.value, occurredAt: `${f.date.value}T${f.time.value}:00+07:00`, projectId: f.project.value, orgUnitId: f.org.value, seriesId: f.series.value,
          ownerId: owner.querySelector('select').value, coordinatorId: coord.querySelector('select').value, sourceKey: f.sourceKey.value, delegation: 'facilitator' } });
      } }, 'นำเข้าบันทึกประชุม'))),
    h('section', { class: 'card' }, h('h2', null, 'การประชุมที่นำเข้าแล้ว'),
      meetings.length ? meetings.map((m) => h('div', { class: 'item', tid: `meeting-${m.id}` }, h('a', { class: 'link', href: `#inbox/${m.id}` }, `${m.id} ${m.title}`),
        h('div', { class: 'mute small' }, `${fmtTime(m.occurredAt)} · ฉบับล่าสุด ${m.revisions.at(-1).revision} · ร่าง ${Object.values(m.counts).reduce((a, b) => a + b, 0)} รายการ`)))
        : h('p', { class: 'mute' }, 'ยังไม่มี')),
    h('details', { class: 'card fold', tid: 'demo-tools', open: '' }, h('summary', null, 'ประชุมตัวอย่าง (ข้อมูลสมมติ) และเครื่องมือเดโม'),
      h('h4', null, 'ลองด้วยประชุมตัวอย่าง'),
      fixtures.map((x) => h('div', { class: 'item' }, h('div', { class: 'row' }, chip('ข้อมูลสมมติ', 'mock'), h('b', null, x.label)),
        h('div', { class: 'mute small' }, `${x.meta.title} · ${fmtTime(x.meta.occurredAt)}`),
        h('details', null, h('summary', null, 'ดูบันทึกประชุมตัวอย่าง'), x.text.split('\n').map((l) => h('div', { class: 'seg' }, l))),
        h('button', { tid: `load-fixture-${x.id}`, onclick: () => doImport({ sourceType: 'fixture', fixtureId: x.id }) }, `นำเข้า${x.label}`))),
      h('h4', null, 'ตัวสกัดร่าง'),
      h('label', { class: 'field' }, 'ใช้ตัวสกัด', mode),
      h('p', { class: 'mute', tid: 'extractor-status' }, ai
        ? `AI จริง: เปิด — ${status.liveProvider.verifierModel ? 'AI ตัวแรกอ่านบันทึกประชุมแล้วเขียนร่างพร้อมอ้างบรรทัดหลักฐาน AI ตัวที่สอง (คนละโมเดล) อ่านทวนร่างเทียบกับบันทึกและทักท้วง แล้วตัวแรกแก้ตามหนึ่งรอบ' : 'AI อ่านบันทึกประชุมแล้วเขียนร่างพร้อมอ้างบรรทัดหลักฐาน'} ส่วนการจับคู่งานเดิม การส่งต่อผู้มีอำนาจ และการบันทึก เป็นโค้ดตายตัว และทุกรายการต้องมีคนอนุมัติ · SharePoint: ปิด · ${status.network}`
        : `AI จริง: ปิด (${status.liveProvider.note}) — ตัวอย่าง A และ B ใช้ผลสำเร็จรูป (${status.extractor}) · SharePoint: ปิด · ${status.network}`),
      h('details', { class: 'more', tid: 'reset-box', open: S.expert ? '' : null }, h('summary', null, 'ล้างฐานข้อมูลเดโม'), h('p', { class: 'mute' }, 'ล้างเฉพาะฐานข้อมูลเดโมในเครื่องนี้ (ไฟล์ที่มีป้าย demo-sandbox) แล้ว seed ข้อมูลสมมติใหม่'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'reset-ok', 'data-testid': 'reset-confirm' }), 'เข้าใจว่าข้อมูลเดโมทั้งหมดจะถูกล้าง'),
      h('button', { class: 'danger', tid: 'reset-demo', onclick: () => (document.getElementById('reset-ok').checked ? act(() => api('demo/reset', { confirm: 'RESET-DEMO' }), 'ล้างและ seed ข้อมูลเดโมใหม่แล้ว') : flash('ต้องติ๊กยืนยันก่อน', true)) }, 'ล้างข้อมูลเดโม'))),
  );
}

async function viewInbox(arg) {
  const meetings = await api('meetings');
  if (!meetings.length) return mount(h('section', { class: 'card' }, h('p', null, 'ยังไม่มีการประชุม ไปที่ "นำเข้าประชุม" ก่อน')));
  const id = meetings.some((m) => m.id === arg) ? arg : meetings[0].id;
  const m = await api(`meetings/${id}`);
  const last = m.revisions.at(-1);
  const byKind = {};
  for (const p of m.proposals) byKind[KIND_GROUP(p.kind)] = (byKind[KIND_GROUP(p.kind)] || 0) + 1;
  const FILTERS = { all: ['ทั้งหมด', () => true], ask: ['ต้องถามเพิ่ม/รอระบุ', (p) => p.state === 'pending_routing' || p.state === 'pending_clarification' || p.reasons.length > 0],
    review: ['รอผู้มีอำนาจตรวจ', (p) => p.state === 'pending_review'], done: ['บันทึกแล้ว', (p) => p.state === 'approved_and_applied'], closed: ['ปฏิเสธ/พักไว้', (p) => p.state === 'rejected' || p.state === 'deferred'] };
  const shown = m.proposals.filter(FILTERS[S.inboxFilter][1]);
  const coordHere = S.actor === m.coordinatorId || S.actor === m.ownerId || S.ref.people.find((p) => p.id === S.actor)?.roles.some((r) => r.scopeType === 'series' && r.scopeId === m.seriesId);

  const segs = m.segments[last.id] || [];
  const md = { kind: h('select', { tid: 'manual-kind' }, ['create_task', 'update_task', 'record_decision', 'record_idea', 'ask_clarification'].map((x) => opt(x, KIND[x]))),
    title: h('input', { type: 'text', tid: 'manual-title', placeholder: 'หัวข้อร่าง' }),
    scope: h('select', { tid: 'manual-scope' }, opt('', '(ใช้บริบทของการประชุม)'), S.ref.projects.map((x) => opt(`P:${x.id}`, `โปรเจกต์ ${x.id}`)), S.ref.orgs.map((x) => opt(`O:${x.id}`, `งานทั่วไป ${x.name}`))),
    target: h('input', { type: 'text', tid: 'manual-target', placeholder: 'รหัสงานเดิม (เฉพาะแก้งานเดิม)' }), due: h('input', { type: 'date', tid: 'manual-due' }) };
  const segChecks = segs.map((s) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: s.seg, 'data-testid': `manual-seg-${s.seg}` }), `${s.seg} ${s.speaker ? `${s.speaker}: ` : ''}${s.text}`));

  // Naming the delegator for many items at once: tick the items, pick one person, one button.
  const toRoute = m.proposals.filter((p) => p.state === 'pending_routing' && p.permissions.canRedirect);
  const bulk = (() => {
    if (toRoute.length < 2) return null;
    const boxes = toRoute.map((p) => [p, h('input', { type: 'checkbox', 'data-testid': `bulk-pick-${p.draftKey}`, onchange: () => sync() })]);
    const q = h('input', { type: 'search', tid: 'bulk-q', placeholder: 'พิมพ์ชื่อหรือหน่วยงานเพื่อค้นหา' });
    const sel = h('select', { tid: 'bulk-to' });
    const btn = h('button', { class: 'primary', tid: 'bulk-assign', disabled: '' }, 'กำหนดผู้จ่ายงาน');
    const all = h('input', { type: 'checkbox', 'data-testid': 'bulk-all', onchange: () => { for (const [, b] of boxes) b.checked = all.checked; sync(); } });
    const picked = () => boxes.filter(([, b]) => b.checked).map(([p]) => p);
    const sync = () => {
      const n = picked().length;
      all.checked = n === boxes.length;
      btn.disabled = !n || !sel.value;
      btn.textContent = n ? `กำหนดผู้จ่ายงานให้ ${n} รายการ` : 'กำหนดผู้จ่ายงาน';
    };
    const fill = () => {
      const t = q.value.trim().toLowerCase();
      const hits = S.ref.people.filter((x) => !t || personLabel(x).toLowerCase().includes(t));
      const cur = t && hits.length === 1 ? hits[0].id : (hits.some((x) => x.id === sel.value) ? sel.value : '');
      sel.replaceChildren(opt('', !t ? '(เลือกผู้จ่ายงาน)' : hits.length ? `พบ ${hits.length} คน — กดเลือกที่นี่` : 'ไม่พบชื่อนี้ ลองพิมพ์สั้นลง'), ...hits.map((x) => opt(x.id, personLabel(x), x.id === cur)));
      sync();
    };
    q.addEventListener('input', fill); sel.addEventListener('change', sync);
    btn.addEventListener('click', async () => {
      const list = picked();
      const to = sel.value;
      const end = busy(`กำลังกำหนดผู้จ่ายงาน ${list.length} รายการ`);
      const failed = [];
      for (const p of list) {
        try { await api(`proposals/${p.id}/redirect`, { revision: p.revision, toPersonId: to, reason: 'ผู้นำประชุมกำหนดผู้จ่ายงาน' }); } catch (e) { failed.push(`${p.title}: ${e.message}`); }
      }
      end();
      if (failed.length) flash(`กำหนดได้ ${list.length - failed.length} จาก ${list.length} รายการ · ไม่สำเร็จ: ${failed.join(' | ')}`, true);
      else flash(`กำหนด ${personName(to)} เป็นผู้จ่ายงานของ ${list.length} รายการแล้ว ผู้จ่ายงานต้องใส่ผู้รับผิดชอบงาน วันส่ง แล้วกดยืนยัน`);
      await render();
    });
    fill();
    return h('section', { class: 'card bulk', tid: 'bulk-route' }, h('h2', null, `กำหนดผู้จ่ายงานทีละหลายรายการ (รออยู่ ${toRoute.length})`),
      h('p', { class: 'mute small' }, 'ติ๊กรายการที่จะให้คนเดียวกันเป็นผู้จ่ายงาน เลือกชื่อ แล้วกดปุ่มครั้งเดียว รายการที่เหลือทำซ้ำกับคนถัดไปได้'),
      h('label', { class: 'check' }, all, h('b', null, 'เลือกทั้งหมด')),
      h('div', { class: 'bulklist' }, boxes.map(([p, b]) => h('label', { class: 'check' }, b, `${KIND[p.kind] || p.kind}: ${p.title}`))),
      h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ค้นหา', q), h('label', { class: 'field' }, 'ผู้จ่ายงาน', sel)),
      h('div', { class: 'row btns' }, btn));
  })();

  mount(
    h('section', { class: 'card', tid: 'meeting-header' },
      h('label', { class: 'field' }, 'การประชุม', h('select', { tid: 'meeting-select', onchange: (e) => go(`inbox/${e.target.value}`) }, meetings.map((x) => opt(x.id, `${x.id} ${x.title}`, x.id === id)))),
      h('div', { class: 'mute' }, `${fmtTime(m.occurredAt)} · เจ้าของ ${m.ownerName ?? '-'} · ผู้นำประชุม ${m.coordinatorName ?? '-'}${m.projectId ? ` · โปรเจกต์ ${m.projectId}` : ''}`),
      last.importState !== 'imported' ? h('div', { class: 'row' }, chip(last.importState === 'revised_needs_review' ? 'ฉบับแก้ไข ต้องตรวจทานใหม่' : last.importState, 'bad')) : null,
      h('div', { class: 'progress', tid: 'meeting-progress' },
        h('div', { class: 'pbar', role: 'img', 'aria-label': 'ความคืบหน้าของการประชุมนี้' }, h('span', { class: `pdone w${m.progress.total ? Math.round((m.progress.workDone / m.progress.total) * 20) * 5 : 0}` }), h('span', { class: `pconf w${m.progress.total ? Math.round(((m.progress.confirmed - m.progress.workDone > 0 ? m.progress.confirmed - m.progress.workDone : 0) / m.progress.total) * 20) * 5 : 0}` })),
        h('span', { class: 'small' }, `ทั้งหมด ${m.progress.total} รายการ · ยังเป็นร่าง ${m.progress.drafts} · ยืนยันแล้ว ${m.progress.confirmed} (เป็นงาน ${m.progress.work} · เสร็จ ${m.progress.workDone})${m.progress.dropped ? ` · ปฏิเสธ/พักไว้ ${m.progress.dropped}` : ''}`)),
      h('div', { class: 'row', tid: 'kind-counts' }, Object.entries(byKind).map(([kd, n]) => chip(`${kd} ${n}`, 'kind'))),
      h('div', { class: 'row', tid: 'state-counts' }, Object.entries(m.counts).map(([st, n]) => chip(`${STATE[st]?.[0] || st} ${n}`, STATE[st]?.[1]))),
      h('details', { tid: 'transcript' }, h('summary', null, `ดูบันทึกประชุมฉบับที่ ${last.revision} (${segs.length} บรรทัด)`), segs.map((s) => h('div', { class: 'seg' }, h('b', null, [s.seg, s.ts, s.speaker].filter(Boolean).join(' · ')), s.text))),
      h('details', { tid: 'tech-meeting' }, h('summary', null, 'รายละเอียดทางเทคนิค'),
        h('div', { class: 'row' }, chip(`แหล่งข้อมูล: ${m.sourceType}`, 'mock'), chip(`ตัวสกัด: ${last.extractor}`, 'mock'), chip(`ฉบับที่ ${last.revision}`)),
        h('dl', { class: 'kv' }, h('dt', null, 'เขตเวลา'), h('dd', null, m.timezone), h('dt', null, 'บริบท'), h('dd', null, `โปรเจกต์ ${m.projectId ?? '-'} · หน่วยงาน ${m.orgUnitId ?? '-'} · ชุดการประชุม ${m.seriesId ?? '-'}`),
          h('dt', null, 'รหัสแหล่งที่มา'), h('dd', null, `${m.sourceKey} (${m.sourceKeyKind})`), h('dt', null, 'ลายนิ้วมือเนื้อหา'), h('dd', null, `${last.contentHash.slice(0, 16)}… · ${last.normalizeMethod}`)),
        h('p', { class: 'mute', tid: 'extractor-note' }, last.extractorNote || ''))),
    h('div', { class: 'row filters', tid: 'inbox-filters' }, Object.entries(FILTERS).map(([key, [label]]) => h('button', { class: S.inboxFilter === key ? '' : 'ghost', tid: `filter-${key}`, onclick: () => { S.inboxFilter = key; render(); } }, `${label} (${m.proposals.filter(FILTERS[key][1]).length})`)),
      h('button', { class: 'ghost', tid: 'card-mode', 'aria-pressed': String(S.cardMode === 'full'), onclick: () => { S.cardMode = S.cardMode === 'full' ? 'compact' : 'full'; store.set('mai1.cards', S.cardMode); S.openCards.clear(); render(); } }, S.cardMode === 'full' ? 'แสดงแบบย่อ' : 'แสดงเต็มทุกใบ')),
    bulk,
    h('p', { class: 'mute' }, 'ทุกร่างแสดงที่นี่เพื่อให้ผู้นำประชุมตรวจความครบถ้วน แต่ยืนยันได้เฉพาะผู้จ่ายงานที่มีอำนาจในขอบเขตนั้น'),
    shown.length ? shown.map(proposalCard) : h('section', { class: 'card', tid: 'no-proposals' }, h('p', null, m.proposals.length ? 'ไม่มีรายการในตัวกรองนี้' : 'ยังไม่มีร่างสำหรับการประชุมนี้')),
    coordHere ? h('section', { class: 'card', tid: 'manual-form' }, h('h2', null, 'สร้างร่างด้วยมือ (ผู้นำประชุม/เจ้าของการประชุม)'),
      h('p', { class: 'mute' }, 'ต้องเลือกบรรทัดในบันทึกประชุมเป็นหลักฐาน ส่วนที่กรอกเองจะถูกเก็บเป็น "ข้อมูลที่คนกำหนดเอง" และยังต้องให้ผู้มีอำนาจยืนยัน'),
      h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ประเภท', md.kind), h('label', { class: 'field' }, 'หัวข้อ', md.title), h('label', { class: 'field' }, 'ขอบเขต', md.scope), h('label', { class: 'field' }, 'งานเดิม', md.target), h('label', { class: 'field' }, 'วันส่งใหม่ (แก้งานเดิม)', md.due)),
      h('h4', null, 'หลักฐาน'), segChecks,
      h('button', { tid: 'manual-submit', onclick: () => act(() => api(`meetings/${m.id}/drafts`, { kind: md.kind.value, title: md.title.value,
        segKeys: segChecks.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value),
        projectId: md.scope.value.startsWith('P:') ? md.scope.value.slice(2) : undefined, orgUnitId: md.scope.value.startsWith('O:') ? md.scope.value.slice(2) : undefined,
        targetId: md.target.value.trim() || undefined, dueDate: md.due.value || undefined }), 'สร้างร่างแล้ว รอผู้มีอำนาจตรวจ') }, 'สร้างร่าง')) : null,
  );
}

async function viewQueue() {
  const items = await api('queue');
  const me = S.ref.people.find((p) => p.id === S.actor);
  // One table for the delegator: who does it and by when, for every new task waiting here, then one button.
  const rows = items.filter((p) => p.kind === 'create_task' && p.state === 'pending_review' && p.permissions.canAssign).map((p) => {
    const candIds = p.ownerCandidates.map((c) => c.id);
    const people = [...S.ref.people].sort((a, b) => candIds.includes(b.id) - candIds.includes(a.id));
    return { p, pick: h('input', { type: 'checkbox', checked: '', 'aria-label': `เลือก ${p.title}`, 'data-testid': `row-pick-${p.draftKey}` }),
      owner: h('select', { tid: `row-owner-${p.draftKey}`, 'aria-label': 'ผู้รับผิดชอบงาน' }, opt('', '(เลือกคนทำ)'), people.map((x) => opt(x.id, personLabel(x), x.id === p.ownerId))),
      due: h('input', { type: 'date', tid: `row-due-${p.draftKey}`, 'aria-label': 'วันส่ง', value: p.dueDate || '', disabled: p.noDeadline ? '' : null }) };
  });
  const results = h('div', { tid: 'batch-results' });
  const fillOwner = h('select', { tid: 'fill-owner', 'aria-label': 'คนทำสำหรับแถวที่เลือก' }, opt('', '(คนทำ)'), S.ref.people.map((x) => opt(x.id, personLabel(x))));
  const fillDue = h('input', { type: 'date', tid: 'fill-due', 'aria-label': 'วันส่งสำหรับแถวที่เลือก' });
  const go = h('button', { class: 'primary', tid: 'batch-confirm' }, '');
  const chosen = () => rows.filter((r) => r.pick.checked);
  const sync = () => { go.textContent = `บันทึกและยืนยัน ${chosen().length} รายการ`; go.disabled = !chosen().length; };
  for (const r of rows) r.pick.addEventListener('change', sync);
  sync();
  go.addEventListener('click', async () => {
    const out = [];
    const sent = [];
    const end = busy(`กำลังบันทึกและยืนยัน ${chosen().length} รายการ`);
    try {
      for (const r of chosen()) {
        const { p } = r;
        const edits = {};
        if (r.owner.value && r.owner.value !== p.ownerId) edits.ownerId = r.owner.value;
        if (r.due.value && r.due.value !== (p.dueDate || '')) edits.dueDate = r.due.value;
        if (!r.owner.value) { out.push([p, 'ยังไม่ได้เลือกผู้รับผิดชอบงาน']); continue; }
        if (!r.due.value && !p.noDeadline) { out.push([p, 'ยังไม่ได้ใส่วันส่ง']); continue; }
        try { if (Object.keys(edits).length) await api(`proposals/${p.id}/edit`, { revision: p.revision, edits }); sent.push(p); } catch (e) { out.push([p, e.message]); }
      }
      if (sent.length) {
        const fresh = await api('queue');
        const list = sent.map((p) => fresh.find((x) => x.id === p.id)).filter(Boolean);
        const res = await api('apply-batch', { items: list.map((p) => ({ proposalId: p.id, revision: p.revision, idempotencyKey: idemKey(p) })) });
        for (const x of res) out.push([list.find((p) => p.id === x.proposalId), x.ok ? null : x.message, x]);
      }
    } catch (e) { out.push([null, e.message]); }
    end();
    const okN = out.filter((o) => !o[1]).length;
    await render();
    if (okN === out.length) flash(`บันทึกและยืนยันแล้ว ${okN} รายการ กลายเป็นงานของผู้รับผิดชอบแต่ละคน`); else flash(`ยืนยันได้ ${okN} จาก ${out.length} รายการ ดูรายการที่ยังไม่ผ่านด้านบน`, true);
    document.querySelector('[data-testid=batch-results]')?.replaceChildren(...out.filter((o) => o[1]).map(([p, msg]) => h('div', { class: 'block' }, `✗ ${p?.title ?? ''}: ${th(msg)}`)));
  });
  mount(
    h('section', { class: 'card' }, h('h2', { tid: 'queue-title' }, `รอ ${me?.name ?? '-'} ตรวจ (${items.length})`),
      h('p', { class: 'mute' }, 'รายการที่รอคุณในฐานะผู้จ่ายงาน'),
      rows.length > 1 ? h('div', { tid: 'batch-table' }, h('h4', null, `ใส่คนทำและวันส่งทีเดียว (${rows.length} งานใหม่)`),
        h('div', { class: 'row fillrow' }, h('span', { class: 'small' }, 'ใส่ค่าเดียวกันให้แถวที่ติ๊ก:'), fillOwner, fillDue,
          h('button', { class: 'ghost', tid: 'fill-apply', onclick: () => { for (const r of chosen()) { if (fillOwner.value) r.owner.value = fillOwner.value; if (fillDue.value && !r.due.disabled) r.due.value = fillDue.value; } } }, 'ใส่ให้แถวที่ติ๊ก')),
        h('div', { class: 'tablewrap' }, h('table', { class: 'batch-table' },
          h('thead', null, h('tr', null, h('th', null, ''), h('th', null, 'งาน'), h('th', null, 'ผู้รับผิดชอบงาน'), h('th', null, 'วันส่ง'))),
          h('tbody', null, rows.map((r) => h('tr', { tid: `row-${r.p.draftKey}` }, h('td', null, r.pick), h('td', null, h('b', null, r.p.title), r.p.ownerHint && !r.p.ownerId ? h('div', { class: 'mute small' }, `ในที่ประชุมเอ่ยถึง “${r.p.ownerHint}”`) : null),
            h('td', null, r.owner), h('td', null, r.due, r.p.noDeadline ? h('div', { class: 'mute small' }, 'ไม่มีกำหนดส่ง') : null)))))),
        h('div', { class: 'row btns' }, go),
        h('p', { class: 'mute small' }, 'ต้องการดูบทพูดหรือปฏิเสธรายการใด เปิดการ์ดของรายการนั้นด้านล่าง')) : null, results),
    items.length ? items.map(proposalCard) : h('section', { class: 'card', tid: 'queue-empty' }, h('p', null, 'ไม่มีรายการรอผู้ใช้นี้ตรวจ')),
  );
}

/** Turns a stored value into words: no braces, no quotes, known codes in Thai. */
function plain(v, key) {
  if (v === null || v === undefined || v === '') return '-';
  if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่ใช่';
  if (Array.isArray(v)) return v.map((x) => plain(x)).join(', ') || '-';
  if (typeof v === 'object') return Object.entries(v).filter(([, x]) => x !== null && typeof x !== 'object').map(([k, x]) => `${FIELD[k] || k} ${plain(x, k)}`).join(' · ') || '-';
  if (key === 'status' || key === 'state') return WSTATUS[v] || STATE[v]?.[0] || CR_STATUS[v] || String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtDate(v);
  const person = S.ref?.people.find((p) => p.id === v);
  return person ? person.name : th(v);
}
/** One line per field that differs between two stored snapshots. */
function changeLines(before, after) {
  const skip = new Set(['updated_at', 'updatedAt', 'created_at', 'createdAt', 'id']);
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].filter((k) => !skip.has(k));
  const lines = keys.filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null))
    .map((k) => h('div', { class: 'small' }, `${FIELD[k] || k}: `, before ? [h('span', { class: 'from' }, plain(before[k], k)), ' → '] : null, h('b', null, plain(after?.[k], k))));
  return lines.length ? lines : [h('div', { class: 'small mute' }, 'ไม่มีค่าที่เปลี่ยน')];
}
const shortDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('th-TH', { timeZone: 'UTC', day: 'numeric', month: 'short' });
/** Round badge with the first letter of a person's name; colour is fixed per person id. */
function avatar(id, name) {
  const letter = [...String(name || '?').replace(/^คุณ/, '')][0] || '?';
  let n = 0;
  for (const c of String(id)) n = (n * 31 + c.charCodeAt(0)) % 6;
  return h('span', { class: `avatar a${n}${id === S.actor ? ' me' : ''}`, title: `${name} (${id})`, 'aria-hidden': 'true' }, letter);
}
function dueChip(w) {
  if (w.status === 'done' || !w.dueDate) return null;
  const t = today();
  if (w.dueDate < t) return chip(`เกินกำหนด ${Math.round((Date.parse(t) - Date.parse(w.dueDate)) / 864e5)} วัน`, 'bad');
  if (w.dueDate === t) return chip('ส่งวันนี้', 'due');
  return null;
}
const leftChip = (w) => (w.inheritedFromName ? h('span', { class: 'chip hold', tid: 'inherited-chip' }, `งานของพนักงานที่ลาออก: ${w.inheritedFromName}`) : null);
// Title first, status chips on the line below. `mine` drops the owner, which the page already implies.
function workRow(w, { mine = false } = {}) {
  const where = w.projectId ? `โปรเจกต์ ${w.projectId}` : w.routineTemplateId ? `งานประจำ ${w.routineTemplateId} รอบ ${w.periodKey}` : `งานทั่วไป ${w.orgName}`;
  const due = w.noDeadline ? 'ไม่มีกำหนดส่ง' : `ส่ง ${fmtDate(w.dueDate)}`;
  return h('div', { class: `item wk st-${w.status}${!mine && needsMe(w) ? ' mine' : ''}`, tid: `work-${w.id}`, 'data-status': w.status, 'data-due': w.dueDate || '', 'data-owner': w.ownerId, 'data-version': w.version },
    h('div', { class: 'wtitle' }, h('a', { class: 'link', href: `#work/${w.id}` }, h('b', null, w.title))),
    h('div', { class: 'row' }, chip(w.id), chip(WTYPE[w.type]),
      w.can?.status && !['review', 'done'].includes(w.status)
        ? h('select', { class: `chipsel ${WCLS[w.status]}`, tid: `row-status-${w.id}`, 'aria-label': `สถานะของงาน ${w.title}`, onchange: (e) => moveWork(w, e.target.value) }, moveOpts(w))
        : chip(WSTATUS[w.status], WCLS[w.status]),
      !mine && needsMe(w) ? h('span', { class: 'chip warn', tid: `mine-${w.id}` }, 'รอคุณ') : null,
      w.can?.edit && w.status !== 'done'
        ? h('label', { class: 'chipdate', title: 'แก้วันส่ง' }, 'ส่ง', h('input', { type: 'date', tid: `row-due-${w.id}`, 'aria-label': `วันส่งของงาน ${w.title}`, value: w.dueDate || '',
          onchange: (e) => { if (e.target.value && e.target.value !== w.dueDate) act(() => api(`work/${encodeURIComponent(w.id)}/edit`, { version: w.version, dueDate: e.target.value }), `เปลี่ยนวันส่งของ “${w.title}” แล้ว และแจ้งเจ้าของงานในแอป`); } })) : null,
      dueChip(w), leftChip(w)),
    mine ? h('div', { class: 'mute small' }, `${due} · ${where}${w.delegatorName ? ` · ผู้จ่ายงาน ${w.delegatorName}` : ''}`)
      : h('div', { class: 'mute small who' }, avatar(w.ownerId, w.ownerName), `${w.ownerName} · ${due} · ${where}${w.delegatorName ? ` · ผู้จ่ายงาน ${w.delegatorName}` : ''} · เวอร์ชัน ${w.version}`),
    w.kpis.length ? h('div', { class: 'row' }, w.kpis.map((k) => chip(`KPI ${k.id} ${k.name} · ${k.link === 'direct' ? 'ลิงก์ตรง' : `สืบทอดจาก${k.via}`}`, k.link === 'direct' ? 'kind' : ''))) : mine ? null : h('div', { class: 'mute small' }, 'ยังไม่มีลิงก์ KPI'));
}

const moveWork = (w, status) => act(() => api(`work/${encodeURIComponent(w.id)}/status`, { status, version: w.version }), (r) => (r.status === 'review' ? `ส่งงาน ${w.id} ให้ ${r.delegatorName || 'ผู้จ่ายงาน'} ตรวจรับแล้ว` : `ย้ายงาน ${w.id} ไป “${WSTATUS[r.status] || WSTATUS[status]}” แล้ว`));

function workBoard(items) {
  return h('div', { class: 'board', tid: 'work-board' }, Object.entries(WSTATUS).map(([status, label]) => {
    const list = items.filter((w) => w.status === status);
    const col = h('div', { class: `col st-${status}`, tid: `col-${status}`, 'data-status': status },
      h('h3', null, label, h('span', { class: 'mute small' }, ` ${list.length}`)),
      list.map((w) => h('div', { class: `bcard st-${w.status}${needsMe(w) ? ' mine' : ''}`, tid: `card-${w.id}`, draggable: 'true', 'data-status': w.status,
        ondragstart: (e) => { e.dataTransfer.setData('text/plain', w.id); e.dataTransfer.effectAllowed = 'move'; } },
        h('a', { class: 'link', href: `#work/${w.id}` }, w.title),
        dueChip(w), needsMe(w) ? chip('รอคุณ', 'warn') : null,
        h('div', { class: 'row bmeta' }, avatar(w.ownerId, w.ownerName), h('span', { class: 'mute small grow' }, `${w.ownerName} · ${w.noDeadline ? 'ไม่มีกำหนด' : shortDate(w.dueDate)}`),
          h('label', { class: 'movebtn', title: 'ย้ายไปสถานะอื่น' }, h('span', { 'aria-hidden': 'true' }, '⋯'),
            h('select', { tid: `move-${w.id}`, 'aria-label': `ย้ายงาน ${w.id} ไปสถานะ`, onchange: (e) => moveWork(w, e.target.value) }, moveOpts(w)))))),
      list.length ? null : h('p', { class: 'mute small' }, 'ไม่มีงาน'));
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', () => col.classList.remove('over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault(); col.classList.remove('over');
      const w = items.find((x) => x.id === e.dataTransfer.getData('text/plain'));
      if (w && w.status !== status) moveWork(w, status);
    });
    return col;
  }));
}

function workCalendar(items) {
  const month = S.calMonth || (S.calMonth = today().slice(0, 7));
  const [y, m] = month.split('-').map(Number);
  const shift = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); S.calMonth = d.toISOString().slice(0, 7); render(); };
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // week starts on Monday
  const t = today();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('div', { class: 'day pad' }));
  for (let d = 1; d <= days; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const list = items.filter((w) => w.dueDate === iso);
    cells.push(h('div', { class: `day${iso === t ? ' today' : ''}${list.length ? '' : ' empty'}`, tid: `day-${iso}`, 'data-count': list.length },
      h('div', { class: 'dnum' }, h('span', { class: 'wide' }, String(d)), h('span', { class: 'narrow' }, fmtDate(iso))),
      list.map((w) => h('a', { class: `ev ${w.status === 'done' ? 'done' : iso < t ? 'late' : ''}`, href: `#work/${w.id}`, title: `${w.id} · ${w.ownerName}` }, w.title))));
  }
  const none = items.filter((w) => !w.dueDate);
  return h('div', { tid: 'work-calendar' },
    h('div', { class: 'row calnav' }, h('button', { class: 'ghost', tid: 'cal-prev', onclick: () => shift(-1) }, '← เดือนก่อน'),
      h('b', { tid: 'cal-month' }, new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' })),
      h('button', { class: 'ghost', tid: 'cal-next', onclick: () => shift(1) }, 'เดือนถัดไป →')),
    h('div', { class: 'cal' }, ['จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'].map((d) => h('div', { class: 'dow' }, d)), cells),
    h('p', { class: 'mute small' }, `งานที่ครบกำหนดในเดือนนี้ ${items.filter((w) => w.dueDate?.startsWith(month)).length} งาน`),
    none.length ? h('div', null, h('h4', null, `ไม่มีกำหนดส่ง (${none.length})`), none.map((w) => workRow(w))) : null);
}

async function viewWork(arg) {
  const f = S.workFilter || (S.workFilter = { scope: 'mine', ownerId: '', projectId: '', orgUnitId: '', routineId: '', kpiId: '', q: '' });
  const ctx = await api('context');
  const qs = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const items = await api(`work${qs ? `?${qs}` : ''}`);
  const circle = await api('circle');
  const draftRows = f.scope === 'mine' && !f.ownerId && !f.q ? await api('drafts') : [];
  const whose = (scope, tid, label) => h('button', { class: f.scope === scope && !f.ownerId ? '' : 'ghost', tid, 'aria-pressed': String(f.scope === scope && !f.ownerId), onclick: () => { f.scope = scope; f.ownerId = ''; render(); } }, label);
  const sel = (key, tid, label, options) => h('label', { class: 'field' }, label, h('select', { tid, onchange: (e) => { f[key] = e.target.value; render(); } }, opt('', '(ทั้งหมด)'), options.map(([v, l]) => opt(v, l, f[key] === v))));
  const search = h('input', { type: 'text', tid: 'work-search', value: f.q || '', maxlength: 100, placeholder: 'ค้นหาชื่องาน รหัส เจ้าของ หรือโปรเจกต์', onkeydown: (e) => { if (e.key === 'Enter') { f.q = search.value.trim(); render(); } } });
  const modes = [['list', 'รายการ'], ['board', 'กระดาน'], ['calendar', 'ปฏิทิน']];
  const extra = ['ownerId', 'projectId', 'orgUnitId', 'routineId', 'kpiId'].filter((k) => f[k]).length;
  const page = [
    draftRows.length ? h('section', { class: 'card', tid: 'work-drafts' }, h('h2', null, `ร่างที่ยังไม่ยืนยัน (${draftRows.length})`),
      h('p', { class: 'mute small' }, 'งานที่มาจากประชุมแต่ยังไม่มีคนยืนยัน เมื่อยืนยันแล้วจะย้ายลงไปอยู่ในรายการงานด้านล่าง'),
      draftRows.map((x) => h('div', { class: 'item', tid: `draft-${x.draftKey}` },
        h('div', { class: 'wtitle' }, h('a', { class: 'link', href: x.waitingId === S.actor && x.state !== 'pending_routing' ? '#queue' : `#inbox/${x.meetingId}` }, h('b', null, x.title))),
        h('div', { class: 'row' }, chip('ร่าง', 'mock'), chip(x.waitingId === S.actor ? 'รอคุณ' : `รอ ${x.waitingName || 'ผู้นำประชุม'}`, x.waitingId === S.actor ? 'warn' : ''),
          h('span', { class: 'mute small' }, `${x.ownerName || 'ยังไม่มีคนทำ'} · ${x.noDeadline ? 'ไม่มีกำหนดส่ง' : x.dueDate ? `ส่ง ${shortDate(x.dueDate)}` : 'ยังไม่มีวันส่ง'} · ${x.meetingTitle}`))))) : null,
    h('section', { class: 'card' }, h('h2', null, 'งาน'),
      h('div', { class: 'row seg-ctl', tid: 'work-modes' }, modes.map(([v, l]) => h('button', { class: S.workMode === v ? '' : 'ghost', tid: `mode-${v}`, 'aria-pressed': String(S.workMode === v), onclick: () => { S.workMode = v; store.set('mai1.workMode', v); render(); } }, l))),
      h('div', { class: 'row searchrow' }, search, h('button', { class: 'ghost', tid: 'work-search-go', onclick: () => { f.q = search.value.trim(); render(); } }, 'ค้นหา'),
        f.q ? h('button', { class: 'ghost', tid: 'work-search-clear', onclick: () => { f.q = ''; render(); } }, 'ล้างคำค้น') : null),
      h('div', { class: 'row whose', tid: 'work-whose' },
        whose('mine', 'whose-mine', 'ของฉัน'),
        circle.team.length ? whose('team', 'whose-team', `ทีมของฉัน (${circle.team.length} คน)`) : null,
        circle.peers.length ? whose('peers', 'whose-peers', `เพื่อนร่วมงานของฉัน (${circle.peers.length} คน)`) : null,
        h('span', { class: 'mute', tid: 'work-count' }, `พบ ${items.length} งาน`),
        extra ? h('button', { class: 'ghost', tid: 'filters-clear', onclick: () => { Object.assign(f, { ownerId: '', projectId: '', orgUnitId: '', routineId: '', kpiId: '' }); render(); } }, `ล้างตัวกรอง (${extra})`) : null),
      h('details', { class: 'more', tid: 'work-filters', open: store.get('mai1.filtersOpen') === '1' || extra ? '' : null, ontoggle: (e) => store.set('mai1.filtersOpen', e.target.open ? '1' : '0') }, h('summary', null, `ตัวกรองเพิ่มเติม${extra ? ` (ใช้อยู่ ${extra})` : ''}`),
        h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ของใคร', h('select', { tid: 'work-owner', onchange: (e) => { f.ownerId = e.target.value; f.scope = 'all'; render(); } }, opt('', '(ทั้งหมดที่ฉันดูได้)'), S.ref.people.filter((p) => circle.all.includes(p.id)).map((p) => opt(p.id, personLabel(p), f.ownerId === p.id)))), sel('projectId', 'work-project', 'โปรเจกต์', S.ref.projects.map((p) => [p.id, `${p.id} ${p.title}`])),
          sel('orgUnitId', 'work-org', 'หน่วยงาน', S.ref.orgs.map((o) => [o.id, o.name])), sel('routineId', 'work-routine', 'งานประจำ', S.ref.routines.map((r) => [r.id, `${r.id} ${r.title}`])),
          sel('kpiId', 'work-kpi', 'KPI', ctx.kpis.map((k) => [k.id, `${k.id} ${k.name}`])))),
      S.workMode === 'board' ? workBoard(items) : S.workMode === 'calendar' ? workCalendar(items) : items.length ? items.map((w) => workRow(w)) : h('p', { class: 'mute', tid: 'work-empty' }, f.scope === 'mine' ? 'ยังไม่มีงานที่คุณรับผิดชอบ งานจะมาอยู่ที่นี่เมื่อผู้จ่ายงานยืนยันร่างจากประชุม' : 'ไม่พบงานตามตัวกรองนี้')),
  ];
  if (!arg) return mount(page);
  // A work item opens in a side panel over the list, so closing it returns to the same place.
  let detail;
  try { detail = await viewWorkDetail(arg); } catch (e) { detail = [h('a', { class: 'link', href: '#work' }, '✕ ปิด'), h('p', { class: 'block' }, e.message)]; }
  const close = () => go('work');
  const panel = h('aside', { class: 'drawer', tid: 'work-drawer', role: 'dialog', 'aria-label': 'รายละเอียดงาน', tabindex: '-1', onkeydown: (e) => { if (e.key === 'Escape') close(); } }, detail);
  mount(h('div', { class: 'behind', inert: '' }, page.filter(Boolean)), h('div', { class: 'drawer-back', tid: 'drawer-back', onclick: close }), panel);
  panel.focus({ preventScroll: true });
}

async function viewWorkDetail(id) {
  const w = await api(`work/${encodeURIComponent(id)}`);
  const stSel = h('select', { tid: 'status-select' }, moveOpts(w));
  const back = h('textarea', { tid: 'return-comment', class: 'short', maxlength: 1000, placeholder: 'ถ้าจะส่งกลับ: เขียนว่าต้องแก้หรือทำเพิ่มอะไร' });
  const wurl = `work/${encodeURIComponent(w.id)}`;
  const can = w.permissions || {};
  const ed = { title: h('input', { type: 'text', tid: 'edit-title', value: w.title, maxlength: 200 }),
    owner: h('select', { tid: 'edit-owner' }, S.ref.people.map((p) => opt(p.id, personLabel(p), p.id === w.ownerId))),
    due: h('input', { type: 'date', tid: 'edit-due', value: w.dueDate || '', disabled: w.type === 'routine_occurrence' ? '' : null }) };
  const saveEdit = () => act(() => {
    const body = { version: w.version };
    if (ed.title.value.trim() !== w.title) body.title = ed.title.value;
    if (ed.owner.value !== w.ownerId) body.ownerId = ed.owner.value;
    if (ed.due.value && ed.due.value !== w.dueDate) body.dueDate = ed.due.value;
    return api(`work/${encodeURIComponent(w.id)}/edit`, body);
  }, 'บันทึกการแก้ไขแล้ว และแจ้งเจ้าของงานในแอป');
  const mention = h('select', { class: 'mini', tid: 'comment-mention', 'aria-label': 'เอ่ยถึงใคร', onchange: (e) => { if (e.target.value) { body.value = `${body.value}${body.value && !/\s$/.test(body.value) ? ' ' : ''}@${e.target.value} `; e.target.value = ''; body.focus(); } } },
    opt('', '@ เอ่ยถึง…'), S.ref.people.filter((p) => p.id !== S.actor).map((p) => opt(p.id, personLabel(p))));
  const body = h('textarea', { tid: 'comment-body', class: 'short', maxlength: 1000, placeholder: 'เขียนความคืบหน้า คำถาม หรือสิ่งที่ติดขัด' });
  return [
    h('a', { class: 'link drawer-x', href: '#work', tid: 'drawer-close' }, '✕ ปิด'),
    h('section', { class: 'card', tid: 'work-detail' }, workRow(w),
      can.canReview ? h('div', { class: 'reviewbox', tid: 'review-box' }, h('b', null, `${w.ownerName} ส่งงานนี้ให้คุณตรวจรับ`),
        h('label', { class: 'field' }, 'ความเห็นถึงผู้รับผิดชอบงาน', back),
        h('div', { class: 'row btns' },
          h('button', { tid: 'accept-work', onclick: () => act(() => api(`${wurl}/status`, { status: 'done', version: w.version }), 'ตรวจรับแล้ว งานเสร็จสมบูรณ์ และแจ้งผู้รับผิดชอบงานในแอป') }, 'ตรวจรับงาน (เสร็จ)'),
          h('button', { class: 'danger', tid: 'return-work', onclick: () => act(() => api(`${wurl}/return`, { comment: back.value, version: w.version }), 'ส่งงานกลับให้แก้ไขแล้ว และแจ้งผู้รับผิดชอบงานในแอป') }, 'ส่งกลับให้แก้ไข')))
        : w.status === 'review' ? h('div', { class: 'reasons', tid: 'review-wait' }, `ส่งให้ ${w.delegatorName || 'ผู้จ่ายงาน'} ตรวจรับแล้ว กำลังรอผล`)
          : w.status === 'rework' ? h('div', { class: 'reasons', tid: 'rework-note' }, `${w.delegatorName || 'ผู้จ่ายงาน'} ส่งงานนี้กลับให้แก้ไข ดูรายละเอียดในความเห็นด้านล่าง แก้เสร็จแล้วเลือก “เสร็จ (ส่งตรวจรับ)” อีกครั้ง`) : null,
      w.changeRequest ? h('div', { class: 'reasons' }, `งานนี้เป็นงานลงมือทำของคำขอ ${w.changeRequest.id} “${w.changeRequest.title}” (${CR_STATUS[w.changeRequest.status] || w.changeRequest.status}) — งานเสร็จไม่ได้แปลว่ามาตรฐานใหม่มีผล`) : null,
      can.canSetStatus ? h('div', { class: 'row statusrow' }, h('label', { class: 'field' }, 'สถานะ', stSel),
        h('button', { class: 'ghost', tid: 'status-save', onclick: () => act(() => api(`work/${encodeURIComponent(w.id)}/status`, { status: stSel.value, version: w.version }), (r) => (r.status === 'review' ? `ส่งให้ ${r.delegatorName || 'ผู้จ่ายงาน'} ตรวจรับแล้ว งานจะเสร็จเมื่อผู้จ่ายงานตรวจรับ` : 'บันทึกสถานะแล้ว (ค่า KPI ไม่เปลี่ยนตามสถานะงาน)')) }, 'บันทึกสถานะ'))
        : h('p', { class: 'mute small', tid: 'status-readonly' }, 'เปลี่ยนสถานะได้เฉพาะเจ้าของงานหรือผู้มีอำนาจของงานนี้'),
      can.canEdit ? h('details', { class: 'more', tid: 'work-edit' }, h('summary', null, 'แก้ชื่องาน ผู้รับผิดชอบงาน หรือวันส่ง'),
        h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ชื่องาน', ed.title), h('label', { class: 'field' }, 'ผู้รับผิดชอบงาน', ed.owner), h('label', { class: 'field' }, w.type === 'routine_occurrence' ? 'วันส่ง (รอบงานประจำ แก้ผ่านที่ประชุม)' : 'วันส่ง', ed.due)),
        h('div', { class: 'row' }, h('button', { tid: 'edit-save', onclick: saveEdit }, 'บันทึกการแก้ไข'), h('span', { class: 'mute small' }, 'แก้ได้เพราะคุณเป็นผู้มีอำนาจของงานนี้ ทุกการแก้ถูกเก็บในประวัติ'))) : null),
    h('section', { class: 'card', tid: 'work-comments' }, h('h2', null, `ความเห็น (${w.comments.length})`),
      w.comments.length ? w.comments.map((c) => h('div', { class: 'item', tid: 'comment' }, h('div', { class: 'small mute who' }, avatar(c.authorId, c.authorName), `${c.authorName} · ${fmtTime(c.at)}`), h('div', { class: 'pre' }, c.body)))
        : h('p', { class: 'mute' }, 'ยังไม่มีความเห็น'),
      h('label', { class: 'field' }, 'เขียนความเห็น', body),
      h('div', { class: 'row' }, mention, h('span', { class: 'mute small' }, 'พิมพ์ @ชื่อ หรือ @รหัส เพื่อแจ้งคนนั้นในแอป')),
      h('div', { class: 'row' }, h('button', { tid: 'comment-save', onclick: () => act(() => api(`work/${encodeURIComponent(w.id)}/comments`, { body: body.value }), 'บันทึกความเห็นแล้ว') }, 'ส่งความเห็น'),
        h('span', { class: 'mute small' }, 'เจ้าของงานจะเห็นการแจ้งเตือนในหน้า “งานของฉัน” เท่านั้น ไม่มีการส่งอีเมลหรือข้อความออกนอกระบบ'))),
    h('section', { class: 'card', tid: 'work-trail' }, h('h2', null, 'ที่มาจากการประชุม'),
      w.trail.length ? w.trail.map((t) => h('div', { class: 'item' }, h('div', { class: 'row' }, chip(KIND[t.kind], 'kind'), h('a', { class: 'link', href: `#inbox/${t.meetingId}` }, `${t.meetingId} ${t.meetingTitle}`), chip(t.revisionId)),
        evidenceBlock(t.evidence), t.userEvidence.map((u) => h('div', { class: 'small mute' }, `กำหนดเองโดยคน: ${FIELD[u.field] || u.field} = ${u.value ?? '-'} · ${u.byName}`)),
        h('div', { class: 'mute small' }, `ยืนยันโดย ${t.decidedBy} · ${fmtTime(t.decidedAt)} · ใบรับ ${t.receipt?.id}`)))
        : h('p', { class: 'mute' }, 'งานนี้มาจากข้อมูลตั้งต้น ยังไม่มีร่างจากการประชุม')),
    h('section', { class: 'card' }, h('h2', null, 'ประวัติการเปลี่ยนแปลง'), auditRows(w.audit)),
  ];
}

async function viewHome() {
  const me = S.ref.people.find((p) => p.id === S.actor);
  const d = await api(`home?today=${today()}`);
  const late = d.work.filter((w) => w.overdue);
  const t = today();
  const week = new Date(Date.parse(t) + 7 * 864e5).toISOString().slice(0, 10);
  const byDue = [...d.work].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
  const groups = [['เกินกำหนด', byDue.filter((w) => w.overdue), 'late'], ['ภายใน 7 วัน', byDue.filter((w) => !w.overdue && w.dueDate && w.dueDate <= week), 'soon'],
    ['ถัดไป', byDue.filter((w) => w.dueDate && w.dueDate > week), 'later'], ['ไม่มีกำหนดส่ง', byDue.filter((w) => !w.dueDate), 'none']];
  // Everything waiting on this person, most blocking first, each with exactly one button.
  const STEP = { route: ['เลือกผู้จ่ายงาน', 'เลือกผู้จ่ายงาน'], clarify: ['ตอบคำถาม / ระบุประเภท', 'เปิดรายการ'], assign: ['ใส่ผู้รับผิดชอบงานและวันส่ง', 'ใส่คนทำ + วันส่ง'], confirm: ['พร้อมยืนยัน', 'ตรวจและยืนยัน'] };
  const todoRow = (tid, what, title, sub, label, href) => h('div', { class: 'item todo', tid }, h('div', { class: 'todotext' }, h('span', { class: 'chip warn' }, what), h('b', null, ` ${title}`), sub ? h('div', { class: 'mute small' }, sub) : null),
    h('a', { class: 'btn', href, tid: `${tid}-go` }, label));
  const todo = [];
  const routeBy = new Map();
  for (const x of d.todo.filter((y) => y.step === 'route')) routeBy.set(x.meetingId, [...(routeBy.get(x.meetingId) || []), x]);
  for (const [mid, list] of routeBy) todo.push(todoRow(`todo-route-${mid}`, STEP.route[0], `${list.length} รายการ`, `จากการประชุม: ${list[0].meetingTitle}`, list.length > 1 ? 'เลือกผู้จ่ายงาน (ทีละหลายรายการได้)' : STEP.route[1], `#inbox/${mid}`));
  for (const x of d.todo.filter((y) => y.step !== 'route')) todo.push(todoRow(`todo-${x.draftKey}`, STEP[x.step][0], x.title, `จากการประชุม: ${x.meetingTitle}`, STEP[x.step][1], '#queue'));
  for (const w of d.toReview) todo.push(todoRow(`todo-review-${w.id}`, 'ตรวจรับงาน', w.title, `${w.ownerName} ส่งงานมาให้ตรวจ`, 'ตรวจรับงาน', `#work/${w.id}`));
  for (const w of d.work.filter((x) => x.status === 'rework')) todo.push(todoRow(`todo-rework-${w.id}`, 'ถูกส่งกลับให้แก้', w.title, w.delegatorName ? `${w.delegatorName} ส่งกลับ` : '', 'เปิดงานเพื่อแก้', `#work/${w.id}`));
  const guideKey = `mai1.guide.${S.actor}`;
  const steps = d.seesDrafts
    ? [['1', 'นำเข้าบันทึกประชุม', 'ลากไฟล์มาวาง แล้วเลือกผู้นำประชุม'], ['2', 'ตรวจร่างงาน', 'ผู้นำประชุมเลือกผู้จ่ายงาน ผู้จ่ายงานใส่คนทำกับวันส่ง แล้วยืนยัน'], ['3', 'ตามงาน', 'ทุกอย่างที่รอคุณจะขึ้นในหน้านี้ กดปุ่มในแถวเพื่อทำต่อ']]
    : [['1', 'ดูงานของคุณ', 'งานที่ได้รับมอบจะขึ้นในหน้านี้ พร้อมวันส่ง'], ['2', 'อัปเดตสถานะ', 'เปิดงาน เลือกสถานะ ทำเสร็จแล้วเลือก “เสร็จ (ส่งตรวจรับ)”'], ['3', 'รอผลตรวจรับ', 'ผู้จ่ายงานจะรับงาน หรือส่งกลับพร้อมความเห็น']];
  const guide = store.get(guideKey) === '1' ? null : h('section', { class: 'card guide', tid: 'guide' }, h('div', { class: 'row' }, h('h2', null, 'เริ่มใช้ใน 3 ขั้น'),
    h('button', { class: 'ghost', tid: 'guide-close', onclick: () => { store.set(guideKey, '1'); render(); } }, 'เข้าใจแล้ว ไม่ต้องแสดงอีก')),
    h('div', { class: 'steps' }, steps.map(([n, a, b]) => h('div', { class: 'step' }, h('span', { class: 'stepn' }, n), h('div', null, h('b', null, a), h('div', { class: 'mute small' }, b))))));
  const teamOpen = d.team.reduce((n, m) => n + m.work.length, 0);
  const teamLate = d.team.reduce((n, m) => n + m.work.filter((w) => w.overdue).length, 0);
  mount(
    guide,
    h('section', { class: 'card', tid: 'home-todo' }, h('h2', { tid: 'todo-title' }, `รอ${me?.name ?? 'ฉัน'}ทำ (${d.todo.length + d.toReview.length + d.work.filter((x) => x.status === 'rework').length} รายการ)`),
      todo.length ? todo : h('p', { class: 'mute', tid: 'todo-empty' }, 'ไม่มีอะไรรอคุณอยู่ตอนนี้')),
    d.nudges.length ? h('section', { class: 'card nudges', tid: 'home-nudges' }, h('h2', null, `ค้างนานควรตาม (${d.nudges.length})`),
      d.nudges.map((n) => h('div', { class: 'item', tid: 'nudge', 'data-kind': n.kind }, h('a', { class: 'link', href: `#${n.href}` }, n.text))),
      h('p', { class: 'mute small' }, 'รายการนี้คำนวณตอนเปิดหน้า แสดงในแอปเท่านั้น ไม่มีการส่งข้อความถึงใคร')) : null,
    h('section', { class: 'card', tid: 'home' }, h('h2', { tid: 'home-title' }, `สวัสดี ${me?.name ?? ''}`),
      h('div', { class: 'tiles' },
        h('a', { class: 'tile', href: '#work', tid: 'home-open' }, h('span', { class: 'big' }, String(d.work.length)), h('span', null, 'งานของคุณที่ยังไม่เสร็จ')),
        h('a', { class: `tile${late.length ? ' hot' : ''}`, href: '#work', tid: 'home-late' }, h('span', { class: 'big' }, String(late.length)), h('span', null, 'เกินกำหนด')),
        d.isCoordinator ? h('a', { class: 'tile', href: '#import', tid: 'home-import' }, h('span', { class: 'big' }, '+'), h('span', null, 'นำเข้าบันทึกประชุม')) : null)),
    h('section', { class: 'card', tid: 'home-notices' },
      h('div', { class: 'row' }, h('h2', null, `แจ้งเตือน${d.unread ? ` (ใหม่ ${d.unread})` : ''}`),
        d.unread ? h('button', { class: 'ghost', tid: 'notices-read', onclick: () => act(() => api('notices/read', {}), null) }, 'อ่านแล้วทั้งหมด') : null),
      d.notices.length ? d.notices.map((n) => h('div', { class: `item${n.read ? '' : ' unread'}`, tid: 'notice', 'data-read': String(n.read), 'data-kind': n.kind },
        n.workItemId ? h('a', { class: 'link', href: `#work/${n.workItemId}` }, n.text) : h('span', null, n.text), h('div', { class: 'mute small' }, fmtTime(n.at))))
        : h('p', { class: 'mute' }, 'ยังไม่มีแจ้งเตือน'),
      h('p', { class: 'mute small' }, 'แจ้งเตือนแสดงในแอปนี้เท่านั้น ไม่มีการส่งอีเมลหรือข้อความถึงใคร')),
    d.toReview.length ? h('section', { class: 'card', tid: 'home-review-list' }, h('h2', null, `งานที่ส่งกลับมาให้ฉันตรวจรับ (${d.toReview.length})`), d.toReview.map((w) => workRow(w))) : null,
    d.team.length ? h('section', { class: 'card', tid: 'home-team' }, h('h2', null, `งานของลูกทีม (${d.team.length} คน)`),
      h('p', { class: 'teamsum', tid: 'team-summary' }, `สรุปทีมวันนี้: งานค้าง ${teamOpen} · เกินกำหนด ${teamLate} · รอคุณตรวจรับ ${d.toReview.length}`),
      h('p', { class: 'mute small' }, 'คนที่มีคุณเป็นหัวหน้างานโดยตรง และงานที่ยังไม่เสร็จของแต่ละคน'),
      d.team.every((m) => !m.work.length) ? h('p', { class: 'mute small' }, 'ลูกทีมทุกคนไม่มีงานค้าง') : null,
      d.team.some((m) => m.work.length) && d.team.some((m) => !m.work.length) ? h('p', { class: 'mute small', tid: 'team-idle' }, `ไม่มีงานค้าง ${d.team.filter((m) => !m.work.length).length} คน: ${d.team.filter((m) => !m.work.length).map((m) => m.name).join(', ')}`) : null,
      d.team.filter((m) => m.work.length).map((m) => h('details', { class: 'fold', tid: `team-${m.id}` },
        h('summary', null, `${m.name} · งานค้าง ${m.work.length}${m.work.some((w) => w.overdue) ? ` · เกินกำหนด ${m.work.filter((w) => w.overdue).length}` : ''}`),
        m.work.length ? m.work.map((w) => workRow(w, { mine: true })) : h('p', { class: 'mute small' }, 'ไม่มีงานค้าง')))) : null,
    h('section', { class: 'card', tid: 'home-work' }, h('h2', null, 'งานของฉันที่ยังไม่เสร็จ'),
      d.work.length ? groups.filter(([, list]) => list.length).map(([label, list, cls]) => h('div', { class: 'ugroup', tid: `home-group-${cls}` }, h('h4', { class: cls }, `${label} (${list.length})`), list.map((w) => workRow(w, { mine: true }))))
        : h('p', { class: 'mute' }, 'ไม่มีงานค้าง')),
  );
}

async function viewContext() {
  const c = await api('context');
  mount(
    h('section', { class: 'card' }, h('h2', null, 'เป้าหมาย (ข้อมูลตั้งต้น อ่านอย่างเดียว)'),
      c.strategicGoals.map((g) => h('div', { class: 'item' }, h('b', null, `${g.id} ${g.title}`), h('div', { class: 'mute small' }, `ระยะยาว ${g.periodStart} ถึง ${g.periodEnd}`),
        g.annualGoals.map((a) => h('div', { class: 'small' }, `↳ ${a.id} ${a.title} (${a.periodStart} ถึง ${a.periodEnd})`))))),
    c.kpis.map((k) => h('section', { class: 'card', tid: `kpi-${k.id}` }, h('h2', null, `KPI ${k.id} · ${k.name}`), h('p', { class: 'mute small' }, `${k.definition} · ผู้รับผิดชอบงาน ${k.ownerName}`),
      h('div', { class: 'grid' },
        h('div', null, h('div', { class: 'mute small' }, 'ค่าจริงล่าสุด (actual)'), k.measurements.length ? k.measurements.map((m) => h('div', null, h('span', { class: 'big', tid: `actual-${k.id}` }, `${m.value}${k.unit}`), h('div', { class: 'mute small' }, `ช่วง ${m.period} · แหล่ง: ${m.source}`))) : h('div', { class: 'mute' }, 'ยังไม่มี')),
        h('div', null, h('div', { class: 'mute small' }, 'เป้าหมาย (target)'), k.targets.length ? k.targets.map((t) => h('div', null, h('span', { class: 'big', tid: `target-${k.id}` }, `${t.value}${k.unit}`), h('div', { class: 'mute small' }, `ช่วง ${t.period} · เวอร์ชัน ${t.version}`))) : h('div', { class: 'mute' }, 'ยังไม่กำหนด'))),
      h('p', { class: 'mute small' }, 'ค่าจริงมาจากการวัดเท่านั้น ไม่เปลี่ยนเมื่อปิดงาน และระบบไม่คำนวณว่างานใดส่งผลต่อ KPI เท่าใด'),
      k.goals.length ? h('div', { class: 'row' }, k.goals.map((g) => chip(`เชื่อมเป้าหมาย ${g.goalId}`))) : null,
      h('div', { class: 'row' }, k.projects.map((p) => chip(`โปรเจกต์ ${p.id} ${p.title}`, 'kind')), k.routines.map((r) => chip(`routine ${r.id} ${r.title}`, 'kind'))),
      h('div', { class: 'small' }, h('a', { class: 'link', href: '#work', onclick: () => { S.workFilter = { scope: 'all', ownerId: '', projectId: '', orgUnitId: '', routineId: '', kpiId: k.id }; } }, `งานที่เกี่ยวข้อง ${k.workCount} งาน (เปิดอยู่ ${k.workOpen})`)),
      k.pendingTargetRequests.map((r) => h('div', { class: 'reasons', tid: `kpi-request-${k.id}` }, `คำขอ ${r.id}: เสนอเป้า ${r.proposed.proposedTarget}${k.unit} ช่วง ${r.proposed.period} — ${CR_STATUS[r.status] || r.status} (เป้าหมายด้านบนยังเป็นค่าเดิม)`)))),
    h('section', { class: 'card' }, h('h2', null, 'Routine: แม่แบบ กับ รอบงาน เป็นคนละรายการ'),
      c.routines.map((r) => h('div', { class: 'item', tid: `routine-${r.id}`, 'data-version': r.activeVersion }, h('b', null, `${r.id} ${r.title}`),
        h('div', { class: 'mute small' }, `แม่แบบเวอร์ชัน ${r.activeVersion} (${r.status}) · ${r.recurrence} · Process Owner ${r.processOwner}`), r.occurrences.map(workRow)))),
  );
}

function recordList(title, tid, rows, line) {
  return h('section', { class: 'card', tid }, h('h2', null, `${title} (${rows.length})`), rows.length ? rows.map(line) : h('p', { class: 'mute' }, 'ไม่มี'));
}
const propLine = (p) => h('div', { class: `item${p.reviewerId && p.reviewerId === S.actor ? ' wk mine' : ''}`, tid: `fu-${p.draftKey}` }, h('div', { class: 'row' }, chip(p.draftKey), h('span', { class: 'chip kind', 'data-kind': p.kind }, KIND[p.kind]), h('b', null, p.title)),
  h('div', { class: 'mute small' }, `ผู้จ่ายงาน ${p.reviewerName ?? '-'} · ${p.reasons.map((r) => r.text).join(' · ') || 'พร้อมยืนยัน'} · `, h('a', { class: 'link', href: `#inbox/${p.meetingId}` }, p.meetingTitle)));

async function viewFollowup() {
  const f = S.fu || (S.fu = { asOf: today(), orgUnitId: '' });
  const d = await api(`followup?asOf=${f.asOf}${f.orgUnitId ? `&orgUnitId=${f.orgUnitId}` : ''}`);
  const src = (r) => h('div', { class: 'mute small' }, 'จาก ', h('a', { class: 'link', href: `#inbox/${r.meetingId}` }, `${r.meetingId} ${r.meetingTitle}`), ` · หลักฐาน ${r.evidence.map((e) => e.seg).join(', ')}`);
  mount(
    h('section', { class: 'card' }, h('h2', null, 'ติดตามงาน ณ วันที่เลือก'),
      h('div', { class: 'grid' }, h('label', { class: 'field' }, 'ณ วันที่', h('input', { type: 'date', tid: 'asof', value: f.asOf, onchange: (e) => { if (e.target.value) { f.asOf = e.target.value; render(); } } })),
        h('label', { class: 'field' }, 'หน่วยงาน', h('select', { tid: 'fu-org', onchange: (e) => { f.orgUnitId = e.target.value; render(); } }, opt('', '(ทั้งหมด)'), S.ref.orgs.map((o) => opt(o.id, o.name, o.id === f.orgUnitId))))),
      h('p', { class: 'mute small' }, 'ทุกส่วนคำนวณจากรายการชุดเดียวกับหน้า "งาน" ไม่มีการส่งแจ้งเตือนจริง')),
    recordList('เกินกำหนด', 'fu-overdue', d.overdue, workRow), recordList('งานเปิด', 'fu-open', d.open, workRow),
    recordList('รอมอบหมายผู้รับผิดชอบงาน', 'fu-assign', d.awaitingAssignment, propLine), recordList('รอผู้มีอำนาจอนุมัติ', 'fu-approval', d.awaitingApproval, propLine),
    recordList('รอระบุขอบเขต / ต้องถามเพิ่ม', 'fu-routing', d.pendingRouting, propLine),
    recordList('ข้อตกลง', 'fu-decisions', d.decisions, (r) => h('div', { class: 'item' }, h('b', null, `${r.id} ${r.text}`), h('div', { class: 'mute small' }, `ยืนยันโดย ${r.authority}`), src(r))),
    recordList('คำขอเปลี่ยนแปลง', 'fu-changes', d.changeRequests, (r) => h('div', { class: 'item', tid: `cr-${r.id}`, 'data-status': r.status }, h('b', null, `${r.id} ${r.title}`),
      h('div', { class: 'row' }, chip(`สถานะคำขอ: ${CR_STATUS[r.status] || r.status}`, 'hold'), chip(r.implementationWorkItemId ? `งานลงมือทำ: ${r.implementationWorkItemId} (${WSTATUS[r.implementationStatus]})` : 'ยังไม่มีงานลงมือทำ')),
      h('div', { class: 'mute small' }, `เรื่อง ${r.targetId ?? '-'} · ตอนนี้: ${plain(r.current)} · ที่เสนอ: ${plain(r.proposed)} · อนุมัติคำขอโดย ${r.authority} (${th(r.authorityRole)}) · วันมีผล: ยังไม่กำหนด`), src(r))),
    recordList('ไอเดีย', 'fu-ideas', d.ideas, (r) => h('div', { class: 'item' }, h('b', null, `${r.id} ${r.text}`), src(r))),
  );
}

function auditRows(rows) {
  return rows.length ? rows.map((a) => h('div', { class: 'item', tid: 'audit-row', 'data-action': a.action, 'data-result': a.result },
    h('div', { class: 'row' }, chip(ACTION[a.action] || a.action, 'kind'), chip(RESULT[a.result] || a.result, a.result === 'ok' ? 'ok' : 'bad'), h('span', { class: 'small' }, `${a.actorName} (${a.actorId}) · ${fmtTime(a.at)}`)),
    h('div', { class: 'mute small' }, [a.proposalId && `ร่าง ${a.proposalId} ฉบับ ${a.proposalRevision ?? '-'}`, a.entityId && `${ENTITY[a.entityType] || a.entityType} ${a.entityId}`, a.evidence && `หลักฐาน ${a.evidence.revision} [${(a.evidence.segments || []).join(', ')}]`, a.note && th(a.note)].filter(Boolean).join(' · ')),
    a.before || a.after ? h('details', null, h('summary', null, 'ดูสิ่งที่เปลี่ยน'), changeLines(a.before, a.after)) : null))
    : h('p', { class: 'mute' }, 'ยังไม่มีประวัติ');
}

async function viewAudit(arg) {
  const rows = await api(arg ? `audit?proposalId=${encodeURIComponent(arg)}` : 'audit');
  mount(h('section', { class: 'card' }, h('h2', null, arg ? `ประวัติของร่าง ${arg}` : 'ประวัติล่าสุด'),
    h('p', { class: 'mute small' }, 'เก็บผู้กระทำ เวลา ค่าก่อน/หลัง รหัสช่วงข้อความที่อ้าง และใบรับ ไม่เก็บข้อความบันทึกประชุมซ้ำในประวัติ'),
    arg ? h('a', { class: 'link', href: '#audit' }, 'ดูทั้งหมด') : null, auditRows(rows)));
}

// ---- Admin: companies, departments, employees ----
const A = { open: null, q: '', name: '', pick: null };
const orgById = (orgs, id) => orgs.find((o) => o.id === id);
function orgRoot(orgs, id) {
  let o = orgById(orgs, id);
  for (let i = 0; o?.parentId && i < 20; i++) o = orgById(orgs, o.parentId);
  return o;
}
function orgPath(orgs, id) {
  const names = [];
  for (let o = orgById(orgs, id), i = 0; o && i < 20; o = orgById(orgs, o.parentId), i++) names.unshift(o.name);
  return names;
}
const adminAct = (fn, ok) => act(async () => { const r = await fn(); await loadRef(); return r; }, ok);
/** Company and department dropdowns with an inline "add" for each. value() is the department, or the company when none is picked. */
function orgPicker(orgs, current, k) {
  const companies = orgs.filter((o) => !o.parentId && (o.active || o.id === orgRoot(orgs, current)?.id));
  const co = h('select', { tid: `co-${k}`, 'aria-label': 'บริษัท' }, companies.map((o) => opt(o.id, o.name, o.id === orgRoot(orgs, current)?.id)));
  const dep = h('select', { tid: `dep-${k}`, 'aria-label': 'ฝ่าย/แผนก' });
  const fill = () => {
    const list = orgs.filter((o) => o.parentId && orgRoot(orgs, o.id)?.id === co.value && (o.active || o.id === current));
    dep.replaceChildren(opt('', '— ไม่ระบุฝ่าย/แผนก —', false), ...list.map((o) => opt(o.id, orgPath(orgs, o.id).slice(1).join(' › '), o.id === current)));
  };
  co.addEventListener('change', fill);
  fill();
  const adder = (label, tid, parent) => {
    const input = h('input', { type: 'text', maxlength: '80', placeholder: label, tid: `${tid}-name-${k}`, 'aria-label': label });
    const box = h('div', { class: 'row', hidden: true }, input,
      h('button', { type: 'button', tid: `${tid}-save-${k}`, onclick: () => adminAct(async () => { const r = await api('admin/orgs', { name: input.value, parentId: parent() }); A.pick = r.id; return r; }, `เพิ่ม “${input.value.trim()}” แล้ว`) }, 'บันทึก'));
    return [h('button', { type: 'button', class: 'linkbtn', tid: `${tid}-${k}`, onclick: () => { box.hidden = !box.hidden; if (!box.hidden) input.focus(); } }, `+ ${label}`), box];
  };
  const el = h('div', { class: 'grid' },
    h('label', null, 'บริษัท', co, adder('เพิ่มบริษัท', 'add-co', () => null)),
    h('label', null, 'ฝ่าย/แผนก', dep, adder('เพิ่มฝ่าย/แผนก', 'add-dep', () => dep.value || co.value)));
  return { el, value: () => dep.value || co.value };
}
function supervisorSelect(people, current, selfId, k) {
  return h('select', { tid: `sup-${k}`, 'aria-label': 'หัวหน้างาน' }, opt('', '— ยังไม่มีหัวหน้างาน —', !current),
    people.filter((p) => p.active && !p.leftAt && p.id !== selfId).map((p) => opt(p.id, `${p.name} (${p.nickname})`, p.id === current)));
}
/** A second click within the same card is needed, so nothing irreversible happens on one tap. */
function confirmButton(label, sure, tid, cls, run) {
  const go = h('button', { type: 'button', class: 'danger', tid: `${tid}-yes`, hidden: true, onclick: run }, sure);
  const no = h('button', { type: 'button', class: 'ghost', hidden: true, onclick: () => { go.hidden = no.hidden = true; first.hidden = false; } }, 'ยกเลิก');
  const first = h('button', { type: 'button', class: cls, tid, onclick: () => { go.hidden = no.hidden = false; first.hidden = true; } }, label);
  return [first, go, no];
}
async function viewAdmin() {
  const d = await api('admin');
  const { orgs, people } = d;
  const pick = A.pick && orgById(orgs, A.pick) ? A.pick : orgs.find((o) => !o.parentId && o.active)?.id;
  const name = h('input', { type: 'text', maxlength: '60', value: A.name, placeholder: 'เช่น สมชาย ใจดี', tid: 'emp-name', oninput: () => { A.name = name.value; } });
  const nick = h('input', { type: 'text', maxlength: '30', value: A.nick || '', placeholder: 'เช่น ชาย', tid: 'emp-nick', oninput: () => { A.nick = nick.value; } });
  const where = orgPicker(orgs, pick, 'new');
  const sup = supervisorSelect(people, null, null, 'new');
  const orgLine = (o, depth) => h('div', { class: `item d${Math.min(depth, 3)}${o.active ? '' : ' off'}`, tid: `org-${o.id}` },
    h('div', { class: 'row' }, h('b', null, o.name), chip(depth ? 'ฝ่าย/แผนก' : 'บริษัท', depth ? '' : 'kind'), chip(`พนักงาน ${o.people}`), o.active ? null : chip('ปิดใช้งาน', 'hold')),
    h('div', { class: 'row btns' },
      o.active ? h('button', { type: 'button', class: 'ghost', tid: `org-off-${o.id}`, onclick: () => adminAct(() => api(`admin/orgs/${o.id}/deactivate`, {}), `ปิดใช้งาน ${o.name} แล้ว`) }, 'ปิดใช้งาน')
        : h('button', { type: 'button', class: 'ghost', tid: `org-on-${o.id}`, onclick: () => adminAct(() => api(`admin/orgs/${o.id}/activate`, {}), `เปิดใช้งาน ${o.name} แล้ว`) }, 'เปิดใช้งาน'),
      confirmButton('ลบ', `ยืนยันลบ ${o.name}`, `org-del-${o.id}`, 'ghost', () => adminAct(() => api(`admin/orgs/${o.id}/delete`, {}), `ลบ ${o.name} แล้ว`))));
  const tree = (parentId, depth) => orgs.filter((o) => (o.parentId || null) === parentId).flatMap((o) => [orgLine(o, depth), ...tree(o.id, depth + 1)]);
  const personRows = (p) => {
    const k = p.id;
    const path = orgPath(orgs, p.orgUnitId);
    const state = p.leftAt ? chip('ลาออกแล้ว', 'bad') : p.active ? chip('ทำงานอยู่', 'ok') : chip('ปิดใช้งาน', 'hold');
    const formRow = h('tr', { class: 'formrow', tid: `emp-form-${k}`, hidden: A.open !== k });
    const toggle = h('button', { type: 'button', class: 'ghost', tid: `emp-open-${k}`, 'aria-expanded': String(A.open === k), onclick: () => {
      A.open = formRow.hidden ? k : null;
      for (const r of list.querySelectorAll('tr.formrow')) r.hidden = r !== formRow || A.open !== k;
      for (const b of list.querySelectorAll('[aria-expanded]')) b.setAttribute('aria-expanded', String(b === toggle && A.open === k));
    } }, p.leftAt ? 'ดู' : 'จัดการ');
    const row = h('tr', { tid: `emp-${k}`, 'data-name': `${p.name} ${p.nickname}`, class: p.leftAt || !p.active ? 'off' : '' },
      h('td', null, h('b', null, p.name), p.isAdmin ? [' ', chip('Admin', 'kind')] : null), h('td', null, p.nickname || '—'), h('td', null, p.username ? p.username : h('span', { class: 'mute' }, 'ยังไม่ตั้ง')), h('td', { class: 'wrap' }, path[0] || '-'), h('td', { class: 'wrap' }, path.slice(1).join(' › ') || '-'),
      h('td', null, p.supervisorName || '—'), h('td', { class: 'num' }, String(p.openWork)), h('td', { class: 'num' }, String(p.reports)), h('td', null, state), h('td', null, toggle));
    ['ชื่อ-นามสกุล', 'ชื่อเล่น', 'ชื่อผู้ใช้', 'บริษัท', 'ฝ่าย/แผนก', 'หัวหน้างาน', 'งานค้าง', 'ลูกทีม', 'สถานะ', ''].forEach((label, i) => { row.children[i].dataset.label = label; });
    const cell = h('td', { colspan: '10' });
    formRow.append(cell);
    if (p.leftAt) { put(cell, h('p', { class: 'mute small' }, `ลาออกเมื่อ ${fmtTime(p.leftAt)} งานที่ยังไม่เสร็จถูกโอนให้หัวหน้างานในตอนนั้น ประวัติเดิมยังอยู่ครบ`),
      h('div', { class: 'row btns' }, confirmButton('ยกเลิกการลาออก', `ยืนยัน: ${p.name} กลับมาทำงาน และโอนงานที่ยังไม่เสร็จกลับ`, `unresign-${k}`, 'ghost',
        () => adminAct(() => api(`admin/people/${k}/unresign`, {}), (r) => `ยกเลิกการลาออกของ ${p.name} แล้ว · โอนงานกลับ ${r.workReturned} งาน${r.teamReturned ? ` และลูกทีม ${r.teamReturned} คน` : ''}${r.workKept ? ` · ${r.workKept} งานที่ปิดไปแล้วหรือส่งต่อให้คนอื่นแล้ว คงอยู่ที่เดิม` : ''}`))),
      h('p', { class: 'mute small' }, 'งานที่หัวหน้าทำเสร็จไปแล้ว หรือส่งต่อให้คนอื่นแล้ว จะไม่ถูกโอนกลับ')); return [row, formRow]; }
    const to = orgPicker(orgs, p.orgUnitId, k);
    const boss = supervisorSelect(people, p.supervisorId, p.id, k);
    const user = h('input', { type: 'text', maxlength: '30', value: p.username, placeholder: 'เช่น somchai', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', tid: `acct-user-${k}` });
    const pass = h('input', { type: 'password', maxlength: '100', placeholder: p.hasPassword ? 'เว้นว่างไว้ถ้าไม่เปลี่ยน' : 'อย่างน้อย 8 ตัวอักษร', autocomplete: 'new-password', tid: `acct-pass-${k}` });
    put(cell,
      h('h4', null, `บัญชีเข้าใช้ของ ${p.name}`),
      h('div', { class: 'grid' }, h('label', null, 'ชื่อผู้ใช้ (username)', user), h('label', null, p.hasPassword ? 'รหัสผ่านใหม่' : 'รหัสผ่าน', pass)),
      h('div', { class: 'row btns' },
        h('button', { type: 'button', tid: `acct-save-${k}`, onclick: () => adminAct(() => api(`admin/people/${k}/account`, { username: user.value, password: pass.value }), `บันทึกบัญชีเข้าใช้ของ ${p.name} แล้ว`) }, 'บันทึกบัญชีเข้าใช้'),
        p.username ? confirmButton('ลบบัญชีเข้าใช้', `ยืนยันลบบัญชีเข้าใช้ของ ${p.name}`, `acct-clear-${k}`, 'ghost', () => adminAct(() => api(`admin/people/${k}/account`, { clear: true }), `ลบบัญชีเข้าใช้ของ ${p.name} แล้ว`)) : null),
      h('p', { class: 'mute small' }, 'พนักงานใช้ชื่อผู้ใช้และรหัสผ่านนี้ในหน้าต่าง login ของเว็บ แล้วจะเข้าเป็นตัวเองเท่านั้น · ระบบเก็บรหัสผ่านแบบเข้ารหัสทางเดียว ดูย้อนหลังไม่ได้ ถ้าลืมให้ตั้งใหม่ · ห้ามใช้รหัสผ่านที่ใช้กับระบบจริงอื่น'),
      h('h4', null, `โอนย้ายฝ่าย/แผนก หรือหัวหน้างานของ ${p.name}`), to.el, h('label', null, 'หัวหน้างาน', boss),
      h('div', { class: 'row btns' },
        h('button', { type: 'button', tid: `move-${k}`, onclick: () => adminAct(() => api(`admin/people/${k}/move`, { orgUnitId: to.value(), supervisorId: boss.value || null }), `บันทึกการย้ายของ ${p.name} แล้ว`) }, 'บันทึกการย้าย'),
        confirmButton('พนักงานลาออก', `ยืนยัน: ${p.name} ลาออก และโอนงานค้าง ${p.openWork} งานให้ ${p.supervisorName || 'หัวหน้างาน'}`, `resign-${k}`, 'danger',
          () => adminAct(() => api(`admin/people/${k}/resign`, {}), (r) => `บันทึกการลาออกของ ${p.name} แล้ว · โอนงาน ${r.workMoved} งาน${r.teamMoved ? ` และลูกทีม ${r.teamMoved} คน` : ''}ให้ ${r.toName}`)),
        p.active ? h('button', { type: 'button', class: 'ghost', tid: `emp-off-${k}`, onclick: () => adminAct(() => api(`admin/people/${k}/deactivate`, {}), `ปิดใช้งาน ${p.name} แล้ว`) }, 'ปิดใช้งานชั่วคราว')
          : h('button', { type: 'button', class: 'ghost', tid: `emp-on-${k}`, onclick: () => adminAct(() => api(`admin/people/${k}/activate`, {}), `เปิดใช้งาน ${p.name} แล้ว`) }, 'เปิดใช้งาน'),
        confirmButton('ลบ', `ยืนยันลบ ${p.name}`, `emp-del-${k}`, 'ghost', () => adminAct(() => api(`admin/people/${k}/delete`, {}), `ลบ ${p.name} แล้ว`))),
      h('p', { class: 'mute small' }, 'ลาออก = ปิดบัญชีถาวร งานที่ยังไม่เสร็จและลูกทีมย้ายไปหาหัวหน้างานทันที · ปิดใช้งานชั่วคราว = งานยังอยู่กับคนเดิม · ลบ = ใช้ได้เฉพาะรายชื่อที่เพิ่มผิดและยังไม่มีงานหรือประวัติ'));
    return [row, formRow];
  };
  const list = h('tbody', { tid: 'emp-list' });
  put(list, people.map(personRows));
  const table = h('div', { class: 'tablewrap' }, h('table', { class: 'grid-table', tid: 'emp-table' },
    h('thead', null, h('tr', null, ['ชื่อ-นามสกุล', 'ชื่อเล่น', 'ชื่อผู้ใช้', 'บริษัท', 'ฝ่าย/แผนก', 'หัวหน้างาน', 'งานค้าง', 'ลูกทีม', 'สถานะ', ''].map((c) => h('th', { scope: 'col' }, c)))), list));
  const q = h('input', { type: 'search', value: A.q, placeholder: 'ค้นหาชื่อหรือชื่อเล่น', tid: 'emp-q', 'aria-label': 'ค้นหาชื่อหรือชื่อเล่น' });
  const filter = () => { A.q = q.value; const s = q.value.trim().toLowerCase(); for (const el of list.children) { if (el.dataset.name != null) { el.hidden = !!s && !el.dataset.name.toLowerCase().includes(s); if (el.hidden) el.nextElementSibling.hidden = true; } } };
  q.addEventListener('input', filter);
  filter();
  mount(
    h('section', { class: 'card', tid: 'admin-add' }, h('h2', null, 'เพิ่มพนักงาน'),
      h('p', { class: 'mute small' }, 'ระบบนี้เป็นเดโม ใช้ชื่อสมมติเท่านั้น ห้ามกรอกข้อมูลพนักงานจริง'),
      h('div', { class: 'grid' }, h('label', null, 'ชื่อ-นามสกุล', name), h('label', null, 'ชื่อเล่น (ใช้เรียกในที่ประชุม และใช้ login)', nick)), where.el, h('label', null, 'หัวหน้างาน', sup),
      h('div', { class: 'row btns' }, h('button', { type: 'button', tid: 'emp-add', onclick: () => adminAct(async () => { const r = await api('admin/people', { name: name.value, nickname: nick.value, orgUnitId: where.value(), supervisorId: sup.value || null }); A.name = ''; A.nick = ''; A.open = r.id; return r; }, 'เพิ่มพนักงานแล้ว') }, 'เพิ่มพนักงาน'))),
    h('section', { class: 'card', tid: 'admin-people' }, h('h2', null, `พนักงาน (${people.filter((p) => !p.leftAt).length} คน · ลาออกแล้ว ${people.filter((p) => p.leftAt).length})`), q, table),
    h('section', { class: 'card', tid: 'admin-orgs' }, h('h2', null, 'บริษัทและฝ่าย/แผนก'),
      h('p', { class: 'mute small' }, 'ปิดใช้งาน = เลือกไม่ได้อีกในการเพิ่มหรือย้ายพนักงาน ข้อมูลเดิมยังอยู่ · ลบได้เฉพาะที่ยังไม่มีพนักงาน ฝ่ายย่อย งาน หรือการประชุมอ้างถึง'),
      tree(null, 0)),
  );
}

const VIEWS = { admin: viewAdmin, home: viewHome, import: viewImport, inbox: viewInbox, queue: viewQueue, work: viewWork, context: viewContext, followup: viewFollowup, audit: viewAudit };

// Renders run one at a time so a slow earlier render can never overwrite a newer view.
let renderChain = Promise.resolve();
function render() {
  renderChain = renderChain.then(doRender, doRender);
  return renderChain;
}

async function doRender() {
  const r = route();
  let qn = 0;
  let un = 0;
  let seesDrafts = true;
  try { const hm = await api(`home?today=${today()}`); seesDrafts = hm.seesDrafts; qn = hm.queueCount + hm.toReview.length + hm.work.filter((w) => w.status === 'rework').length; un = hm.unread; } catch { /* shown by the view */ }
  const me0 = S.ref.people.find((p) => p.id === S.actor);
  const label = Object.fromEntries(TABS);
  const tab = (name, cls = '') => h('a', { href: `#${name}`, class: `${r.name === name || (name === 'home' && r.name === 'queue') ? 'on' : ''} ${cls}`.trim(), tid: `tab-${name}` }, label[name],
    name === 'home' && qn ? h('span', { class: 'count', tid: 'todo-count', title: 'รายการที่รอคุณทำ' }, qn) : null, name === 'home' && un ? h('span', { class: 'count note', tid: 'notice-count', title: 'แจ้งเตือนใหม่' }, un) : null);
  const more = MORE_TABS.filter((name) => name !== 'admin' || me0?.isAdmin);
  const moreOpen = S.navMore || more.includes(r.name);
  document.getElementById('nav').replaceChildren(...MAIN_TABS.filter((name) => name !== 'inbox' || seesDrafts || r.name === 'inbox').map((name) => tab(name)),
    h('button', { class: 'ghost navmore', type: 'button', tid: 'tab-more', 'aria-expanded': String(moreOpen), onclick: () => { S.navMore = !moreOpen; render(); } }, moreOpen ? 'เพิ่มเติม ▴' : 'เพิ่มเติม ▾'),
    ...(moreOpen ? more.map((name) => tab(name, 'minor')) : []));
  const me = S.ref.people.find((p) => p.id === S.actor);
  document.getElementById('actor-roles').textContent = me?.roles.length ? th([...new Set(me.roles.map((x) => `${x.label}${x.delegated ? ' (รับมอบอำนาจ)' : ''}`))].join(' · ')) : 'ไม่มีบทบาทอนุมัติ';
  try { await VIEWS[r.name](r.arg); } catch (e) { mount(h('section', { class: 'card' }, h('p', { class: 'block' }, e.message))); }
  main.dataset.ready = String(Date.now());
}

// People can be added, closed or moved while the page is open, so the "acting as" list is rebuilt from the server.
async function loadRef() {
  S.ref = await api('ref');
  const saved = S.locked || S.actor || store.get('mai1.actor');
  S.actor = S.ref.people.some((p) => p.id === saved) ? saved : S.ref.people[0].id;
  document.getElementById('actor').replaceChildren(...S.ref.people.map((p) => opt(p.id, personLabel(p), p.id === S.actor)));
}

async function boot() {
  S.cardMode = store.get('mai1.cards') === 'full' ? 'full' : 'compact';
  S.expert = store.get('mai1.expert') === '1';
  S.workMode = ['list', 'board', 'calendar'].includes(store.get('mai1.workMode')) ? store.get('mai1.workMode') : (window.innerWidth >= 900 ? 'board' : 'list');
  const status = await api('status');
  S.locked = status.signedInAs || null;
  await loadRef();
  if (S.locked) {
    // Signed in as one person: show who, and take the role switcher away.
    document.getElementById('actor').hidden = true;
    document.getElementById('actor-label').textContent = 'เข้าใช้ในชื่อ';
    const me = S.ref.people.find((x) => x.id === S.locked);
    const who = document.getElementById('actor-name');
    who.textContent = me ? `${me.name} · ${me.orgName}` : S.locked;
    who.hidden = false;
  }
  const live = status.liveProvider;
  document.getElementById('mode-badge').textContent = live.enabled ? `ตัวสกัด AI จริง: ${live.model}` : 'ออฟไลน์ · ตัวสกัด AI ปิด (ใช้ผลตัวอย่างสำเร็จรูป)';
  const sel = document.getElementById('actor');
  sel.addEventListener('change', async () => {
    S.actor = sel.value;
    store.set('mai1.actor', S.actor);
    if (S.workFilter) Object.assign(S.workFilter, { scope: 'mine', ownerId: '' });
    document.getElementById('flash').replaceChildren();
    await render();
  });
  window.addEventListener('hashchange', render);
  await render();
}
boot().catch((e) => { main.textContent = `เปิดระบบไม่ได้: ${e.message}`; });
