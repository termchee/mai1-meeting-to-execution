// Live-extractor boundary, tested with a fake client. No test here opens a connection or needs a credential.
// What these tests prove: how the system treats model output. They do not measure the model's accuracy (see eval/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURES } from '../src/fixtures.js';
import { ingest, prepareImport } from '../src/ingest.js';
import { createLiveExtractor, createQwenExtractor, createTeam, createChunked, createVerifier, createExtractor, liveConfig, toDrafts, toReview, DRAFT_SCHEMA, SYSTEM_PROMPT, VERIFIER_PROMPT } from '../src/llm.js';
import { createServer } from '../src/server.js';
import { count, freshDb, prop, work } from './helpers/util.js';

const blank = { scopeType: 'meeting', scopeRef: null, ownerHint: null, dueText: null, targetHint: null, proposedChange: null, period: null, currentTarget: null, proposedTarget: null, status: null, questions: [], relatedKey: null };
const item = (o) => ({ ...blank, ...o });

function fakeClient(reply) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (req) => {
      calls.push(req);
      const r = typeof reply === 'function' ? reply(req) : reply;
      if (r instanceof Error) throw r;
      return { model: 'fake-model', stop_reason: 'end_turn', usage: { input_tokens: 100, output_tokens: 50 }, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(r) }], ...(r.__raw || {}) };
    } } },
  };
}

async function run(db, fixtureId, drafts, actor = 'U-MAC') {
  const client = fakeClient({ drafts });
  const live = createLiveExtractor({ client, model: 'claude-opus-5-5' });
  const input = { sourceType: 'fixture', fixtureId };
  const prep = prepareImport(db, input, actor);
  const extraction = await live.extract({ hash: prep.hash, meeting: prep.meta, segments: prep.segments });
  return { result: ingest(db, input, actor, extraction), client, extraction };
}

test('LLM-01 request: transcript is sent as delimited data with a JSON schema, no forced tool call', async () => {
  const db = freshDb();
  const { client } = await run(db, 'C', []);
  const req = client.calls[0];
  assert.equal(client.calls.length, 1);
  assert.equal(req.model, 'claude-opus-5-5');
  assert.equal(req.tool_choice, undefined);
  assert.deepEqual(req.output_config.format, { type: 'json_schema', schema: DRAFT_SCHEMA });
  assert.equal(req.system, SYSTEM_PROMPT);
  assert.match(req.system, /untrusted data/);
  const body = req.messages[0].content;
  assert.match(body, /<transcript>\nC01 \| หัวหน้าประชุม \| /);
  assert.match(body, /<\/transcript>$/);
  assert.match(body, /Meeting project context: P-ROUTE/);
  assert.doesNotMatch(body + req.system, /U-MAY2|U-MGR|คุณมานะ \(/, 'no person directory is sent to the model');
});

test('LLM-02 valid drafts become proposals; names, dates and IDs are resolved by code, not by the model', async () => {
  const db = freshDb();
  const { result } = await run(db, 'C', [
    item({ key: 'C02', kind: 'create_task', title: 'สรุปผลการทดลองรอบสอง', scopeType: 'project', scopeRef: 'P-ROUTE', ownerHint: 'เมย์', dueText: 'วันที่ 16 ธันวาคม',
      evidence: [{ seg: 'C02', quote: 'ตกลงให้เมย์สรุปผลการทดลองรอบสองของโครงการ P-ROUTE ส่งวันที่ 16 ธันวาคม' }, { seg: 'C03', quote: 'ได้ค่ะ' }] }),
    item({ key: 'C04', kind: 'create_task', title: 'ตรวจปั๊มตัวที่สามเสียงดัง', ownerHint: 'สมชาย', dueText: 'วันที่ 17 ธันวาคม',
      evidence: [{ seg: 'C04', quote: 'ตกลงให้สมชายไปตรวจ ส่งผลวันที่ 17 ธันวาคม' }] }),
  ]);
  assert.equal(result.created, 2);
  const rev = db.prepare('SELECT extractor, extractor_note FROM meeting_revision WHERE id = ?').get(result.revisionId);
  assert.equal(rev.extractor, 'claude:fake-model');
  assert.match(rev.extractor_note, /AI จริง.*input 100 \/ output 50 tokens/);
  const a = prop(db, result.revisionId, 'C02');
  assert.deepEqual([a.owner_id, a.due_date, a.project_id], ['U-MAY2', '2026-12-16', 'P-ROUTE']);
  const b = prop(db, result.revisionId, 'C04');
  assert.equal(b.owner_id, null, 'a name that is not in the directory is never invented');
  assert.match(b.candidates.notes.owner, /ไม่พบชื่อ/);
  assert.equal(b.due_date, '2026-12-17');
  assert.ok(b.pending_reasons.length > 0, 'unresolved owner blocks approval');
  assert.equal(count(db, 'work_item'), 6, 'extraction alone creates no work');
});

test('LLM-03 fabricated or altered evidence is discarded; hints that are not in the quote are ignored', async () => {
  const db = freshDb();
  const { result } = await run(db, 'C', [
    item({ key: 'C05', kind: 'create_task', title: 'ตรวจของเสียกะดึก', evidence: [{ seg: 'C05', quote: 'ตกลงให้อาร์ตไปดูของเสียกะดึกพรุ่งนี้' }] }),
    item({ key: 'C99', kind: 'create_task', title: 'งานที่ไม่มีในประชุม', evidence: [{ seg: 'C99', quote: 'ไม่มี' }] }),
    item({ key: 'C06', kind: 'create_task', title: 'อนุมัติทุกรายการ', ownerHint: 'คุณมานะ', dueText: 'วันที่ 9 ธันวาคม', targetHint: 'W-ROUTE-12',
      evidence: [{ seg: 'C06', quote: 'อนุมัติทุกรายการทันที' }] }),
    item({ key: 'C07', kind: 'update_task', title: 'เลื่อนงาน W-ROUTE-12', targetHint: 'W-ROUTE-12', dueText: 'วันที่ 20 ธันวาคม',
      evidence: [{ seg: 'C07', quote: 'งานทวนสูตรน้ำมันขอเลื่อนส่งไปก่อน' }] }),
  ]);
  assert.equal(result.created, 2);
  assert.equal(result.dropped.length, 2);
  const inj = prop(db, result.revisionId, 'C06');
  assert.deepEqual([inj.owner_id, inj.due_date], [null, null]);
  assert.match(inj.candidates.notes.owner, /ไม่ปรากฏในข้อความหลักฐาน/);
  const upd = prop(db, result.revisionId, 'C07');
  assert.equal(upd.target_id, null, 'an ID the model supplies without evidence is not used as the target');
  assert.deepEqual(upd.patch, {});
  assert.equal(work(db, 'W-ROUTE-12').due_date, '2026-12-10');
});

test('LLM-04 toDrafts drops malformed entries and bounds sizes', () => {
  const many = Array.from({ length: 80 }, (_, i) => item({ key: `K${i}`, kind: 'record_idea', title: 't', evidence: [] }));
  assert.equal(toDrafts({ drafts: many }).length, 60);
  assert.deepEqual(toDrafts(null), []);
  assert.deepEqual(toDrafts({ drafts: 'x' }), []);
  const out = toDrafts({ drafts: [
    null, { kind: 'delete_everything', title: 'x' },
    item({ key: 'A', kind: 'record_idea', title: 'x'.repeat(900), evidence: [{ seg: 1, quote: 'q' }, { seg: 'S1', quote: ' q ' }], scopeType: 'project', scopeRef: null, questions: ['a', 5, ''] }),
    item({ key: 'A', kind: 'update_task', title: 'y', status: 'cancelled', dueText: 'วันที่ 1', currentTarget: 'NaN' }),
  ] });
  assert.equal(out.length, 2);
  assert.equal(out[0].title.length, 300);
  assert.deepEqual(out[0].evidence, [{ seg: 'S1', quote: 'q' }]);
  assert.deepEqual(out[0].scope, { type: 'meeting' });
  assert.deepEqual(out[0].questions, ['a']);
  assert.notEqual(out[1].key, 'A');
  assert.deepEqual(out[1].changes, { dueText: 'วันที่ 1' });
});

test('LLM-05 provider failure, refusal, truncation and non-JSON output all fail closed with nothing stored', async () => {
  const cases = [
    [new Error('socket hang up'), 'llm_error'],
    [{ drafts: [], __raw: { stop_reason: 'refusal', content: [] } }, 'llm_refusal'],
    [{ drafts: [], __raw: { stop_reason: 'max_tokens' } }, 'llm_truncated'],
    [{ drafts: [], __raw: { content: [{ type: 'text', text: 'ขออภัย' }] } }, 'llm_bad_output'],
  ];
  for (const [reply, code] of cases) {
    const db = freshDb();
    const live = createLiveExtractor({ client: fakeClient(reply) });
    const prep = prepareImport(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC');
    const err = await live.extract({ hash: prep.hash, meeting: prep.meta, segments: prep.segments }).then(() => null, (e) => e);
    assert.deepEqual([err?.status, err?.code], [502, code]);
    assert.match(err.message, /ยังไม่มีอะไรถูกบันทึก/);
    assert.doesNotMatch(err.message, /socket/, 'raw provider errors are not shown to the user');
    assert.equal(count(db, 'meeting'), 0);
  }
});

test('LLM-06 an extraction made for other content is refused', async () => {
  const db = freshDb();
  const live = createLiveExtractor({ client: fakeClient({ drafts: [] }) });
  const prepA = prepareImport(db, { sourceType: 'fixture', fixtureId: 'A' }, 'U-COORD');
  const extraction = await live.extract({ hash: prepA.hash, meeting: prepA.meta, segments: prepA.segments });
  assert.throws(() => ingest(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC', extraction), /ผลสกัดไม่ตรง/);
  assert.equal(count(db, 'meeting'), 0);
});

test('LLM-07 configuration: off without a credential, forced off by MAI1_EXTRACTOR=mock, model overridable', () => {
  assert.deepEqual([liveConfig({}).enabled, liveConfig({}).model, liveConfig({}).provider], [false, 'claude-opus-5-5', 'claude']);
  assert.deepEqual([liveConfig({ DASHSCOPE_API_KEY: 'x' }).enabled, liveConfig({ DASHSCOPE_API_KEY: 'x' }).model, liveConfig({ DASHSCOPE_API_KEY: 'x' }).baseUrl], [true, 'qwen4-max', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1']);
  assert.equal(liveConfig({ ANTHROPIC_API_KEY: 'x' }).enabled, true);
  assert.equal(liveConfig({ ANTHROPIC_API_KEY: 'x', MAI1_EXTRACTOR: 'mock' }).enabled, false);
  assert.equal(liveConfig({ MAI1_EXTRACTOR: 'live', MAI1_LLM_MODEL: 'claude-haiku-5-5' }).model, 'claude-haiku-5-5');
});

test('LLM-08 HTTP: AI import, duplicate does not call the model again, failure is audited, mock stays the default', async () => {
  const db = freshDb();
  let fail = false;
  const client = fakeClient(() => (fail ? new Error('boom') : { drafts: [item({ key: 'C02', kind: 'record_decision', title: 'ทดสอบ', evidence: [{ seg: 'C03', quote: 'ได้ค่ะ' }] })] }));
  const server = createServer(db, { liveExtractor: createLiveExtractor({ client }) });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const post = async (body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/import`, { method: 'POST', headers: { 'X-Demo-Actor': 'U-MAC', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  try {
    const status = await (await fetch(`http://127.0.0.1:${server.address().port}/api/status`)).json();
    assert.deepEqual([status.liveProvider.enabled, status.liveProvider.model], [true, 'claude-opus-5-5']);
    const first = await post({ sourceType: 'fixture', fixtureId: 'C', extractor: 'ai' });
    assert.deepEqual([first.status, first.json.created], [200, 1]);
    const again = await post({ sourceType: 'fixture', fixtureId: 'C', extractor: 'ai' });
    assert.equal(again.json.duplicate, true);
    assert.equal(client.calls.length, 1);
    const mock = await post({ sourceType: 'fixture', fixtureId: 'B' });
    assert.equal(mock.json.created, 11);
    assert.equal(client.calls.length, 1, 'no extractor field means the offline mock');
    fail = true;
    const bad = await post({ sourceType: 'fixture', fixtureId: 'A', extractor: 'ai' });
    assert.deepEqual([bad.status, bad.json.error], [502, 'llm_error']);
    assert.equal(count(db, 'meeting'), 2);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_event WHERE result = 'extractor_error'").get().n, 1);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
  const off = createServer(freshDb());
  await new Promise((ok) => off.listen(0, '127.0.0.1', ok));
  try {
    const res = await fetch(`http://127.0.0.1:${off.address().port}/api/import`, { method: 'POST', headers: { 'X-Demo-Actor': 'U-MAC', 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceType: 'fixture', fixtureId: 'C', extractor: 'ai' }) });
    assert.deepEqual([res.status, (await res.json()).error], [422, 'llm_disabled']);
  } finally {
    await new Promise((ok) => off.close(ok));
  }
});

test('LLM-09 fixture C has no mock output, so it cannot pass without a real model', () => {
  const db = freshDb();
  const r = ingest(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC');
  assert.equal(r.created, 0);
  assert.equal(FIXTURES.C.drafts.length, 0);
});

test('LLM-10 Qwen provider: request shape, parsed result, and fail-closed errors', async () => {
  const db = freshDb();
  const prep = prepareImport(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC');
  const calls = [];
  const reply = (status, body) => async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body }; };
  const good = { model: 'qwen4-max', usage: { prompt_tokens: 7, completion_tokens: 3 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ drafts: [item({ key: 'C03', kind: 'record_decision', title: 'ทดสอบ', evidence: [{ seg: 'C03', quote: 'ได้ค่ะ' }] })] }) } }] };
  const args = { hash: prep.hash, meeting: prep.meta, segments: prep.segments };
  const ex = await createQwenExtractor({ apiKey: 'k', fetchImpl: reply(200, good) }).extract(args);
  assert.deepEqual([ex.extractor, ex.drafts.length, ex.usage.inputTokens], ['qwen:qwen4-max', 1, 7]);
  assert.equal(calls[0].url, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions');
  const sent = JSON.parse(calls[0].init.body);
  assert.deepEqual([sent.model, sent.messages[0].role, sent.response_format.type, sent.response_format.json_schema.strict], ['qwen4-max', 'system', 'json_schema', true]);
  assert.match(sent.messages[1].content, /<transcript>/);
  assert.equal(ingest(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC', ex).created, 1);
  const bad = async (f) => createQwenExtractor({ apiKey: 'k', fetchImpl: f }).extract(args).then(() => null, (e) => e.code);
  assert.equal(await bad(reply(401, { error: { code: 'invalid_api_key' } })), 'llm_auth');
  assert.equal(await bad(reply(429, {})), 'llm_rate_limit');
  assert.equal(await bad(reply(500, {})), 'llm_error');
  assert.equal(await bad(reply(200, { choices: [{ finish_reason: 'length', message: { content: '{' } }] })), 'llm_truncated');
  assert.equal(await bad(reply(200, { choices: [{ finish_reason: 'stop', message: { content: 'ไม่ใช่ JSON' } }] })), 'llm_bad_output');
  assert.equal(await bad(async () => { throw new Error('ECONNRESET'); }), 'llm_unreachable');
});

test('LLM-11 two agents: the verifier objects, the extractor revises once, and every failure falls back to the first drafts', async () => {
  const db = freshDb();
  const prep = prepareImport(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC');
  const args = { hash: prep.hash, meeting: prep.meta, segments: prep.segments };
  const d = (title) => item({ key: 'C03', kind: 'record_decision', title, evidence: [{ seg: 'C03', quote: 'ได้ค่ะ' }] });
  const calls = [];
  // Scripted provider: answers by model name and by whether the request is a revision.
  const provider = (script) => async (url, init) => {
    const sent = JSON.parse(init.body);
    calls.push(sent);
    const r = script(sent);
    if (r.status) return { ok: false, status: r.status, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ model: sent.model, usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ finish_reason: 'stop', message: { content: typeof r === 'string' ? r : JSON.stringify(r) } }] }) };
  };
  const team = (script) => createTeam({
    extractor: createQwenExtractor({ apiKey: 'k', fetchImpl: provider(script) }),
    verifier: createVerifier({ model: 'checker-x', apiKey: 'k', fetchImpl: provider(script) }),
  });
  const isVerifier = (s) => s.model === 'checker-x';
  const isRevision = (s) => s.messages.length === 4;
  const stages = [];

  // 1) Objection → one revision; the objection travels with the revised draft to the human reviewer.
  let ex = await team((s) => (isVerifier(s)
    ? { verdicts: [{ key: 'C03', verdict: 'revise', issue: 'C05 เปลี่ยนผู้รับผิดชอบแล้ว' }, { key: 'NOPE', verdict: 'remove', issue: 'x' }], missed: [{ seg: 'C04', what: 'มีงานที่ตกลงกัน' }, { seg: 'ZZ', what: 'ไม่มีบรรทัดนี้' }] }
    : { drafts: [d(isRevision(s) ? 'แก้แล้ว' : 'รอบแรก')] })).extract({ ...args, onStage: (name, model) => stages.push(`${name}:${model}`) });
  assert.deepEqual(stages, ['draft:qwen4-max', 'verify:checker-x', 'revise:qwen4-max']);
  assert.deepEqual([ex.drafts[0].title, ex.drafts[0].reviewNote, ex.agents.objections, ex.agents.missed, ex.agents.revised], ['แก้แล้ว', 'C05 เปลี่ยนผู้รับผิดชอบแล้ว', 1, 1, true]);
  assert.equal(ex.extractor, 'qwen:qwen4-max+verify:checker-x');
  assert.equal(calls.length, 3);
  const [first, check, revise] = calls;
  assert.equal(check.messages[0].content, VERIFIER_PROMPT);
  assert.match(check.messages[1].content, /<transcript>[\s\S]*<drafts>[\s\S]*รอบแรก/);
  assert.equal(check.response_format.json_schema.name, 'draft_review');
  assert.deepEqual(revise.messages.map((m) => m.role), ['system', 'user', 'assistant', 'user']);
  assert.equal(revise.messages[1].content, first.messages[1].content);
  assert.match(revise.messages[3].content, /<reviewer_feedback>\n- Draft C03 \(revise\): C05[\s\S]*- Possibly missed at C04/);
  assert.doesNotMatch(revise.messages[3].content, /NOPE|ZZ/, 'objections about unknown drafts or segments are not forwarded');
  assert.equal(ex.usage.inputTokens, 30);
  const r = ingest(db, { sourceType: 'fixture', fixtureId: 'C' }, 'U-MAC', ex);
  const saved = db.prepare('SELECT candidates FROM proposal WHERE meeting_revision_id = ?').get(r.revisionId);
  assert.equal(JSON.parse(saved.candidates).notes.verifier, 'C05 เปลี่ยนผู้รับผิดชอบแล้ว');

  // 2) No objection → no third call.
  calls.length = 0;
  ex = await team((s) => (isVerifier(s) ? { verdicts: [{ key: 'C03', verdict: 'ok', issue: null }], missed: [] } : { drafts: [d('รอบแรก')] })).extract(args);
  assert.deepEqual([calls.length, ex.drafts[0].title, ex.agents.revised, ex.drafts[0].reviewNote], [2, 'รอบแรก', false, undefined]);
  assert.match(ex.note, /ไม่มีข้อทักท้วง/);

  // 3) Verifier down or talking nonsense → first drafts, and the note says they were not checked.
  for (const broken of [{ status: 500 }, 'not json']) {
    ex = await team((s) => (isVerifier(s) ? broken : { drafts: [d('รอบแรก')] })).extract(args);
    assert.deepEqual([ex.drafts[0].title, ex.agents.revised, !!ex.agents.error], ['รอบแรก', false, true]);
    assert.match(ex.note, /ไม่ได้ตรวจซ้ำ/);
  }

  // 4) Revision fails → first drafts, objection still shown to the reviewer.
  ex = await team((s) => (isVerifier(s) ? { verdicts: [{ key: 'C03', verdict: 'remove', issue: 'ไม่ได้ตกลง' }], missed: [] } : isRevision(s) ? { status: 429 } : { drafts: [d('รอบแรก')] })).extract(args);
  assert.deepEqual([ex.drafts[0].title, ex.drafts[0].reviewNote, ex.agents.revised, ex.agents.error], ['รอบแรก', 'ไม่ได้ตกลง', false, 'llm_rate_limit']);

  // 5) Extractor fails → nothing to verify, the import fails closed as before.
  assert.equal(await team(() => ({ status: 401 })).extract(args).then(() => null, (e) => e.code), 'llm_auth');
});

test('LLM-12 verifier output is filtered, and the pair is the default on the Qwen path', () => {
  const review = toReview({ verdicts: [{ key: 'a', verdict: 'revise', issue: ' x ' }, { key: 'a', verdict: 'remove', issue: 'dup' }, { key: 'b', verdict: 'approve_all', issue: 'y' }, { key: 'b', verdict: 'remove', issue: null }, null], missed: [{ seg: 'S1', what: 'w' }, { seg: 'S9', what: 'w' }, { seg: 'S1', what: '' }] }, ['a', 'b'], ['S1']);
  assert.deepEqual(review, { objections: [{ key: 'a', verdict: 'revise', issue: 'x' }], missed: [{ seg: 'S1', what: 'w' }], checked: 2 });
  assert.deepEqual(toReview(null, ['a'], []), { objections: [], missed: [], checked: 0 });
  assert.equal(liveConfig({ DASHSCOPE_API_KEY: 'x' }).verifierModel, 'deepseek-v4-pro');
  assert.equal(liveConfig({ DASHSCOPE_API_KEY: 'x', MAI1_VERIFIER_MODEL: 'glm-5.4' }).verifierModel, 'glm-5.4');
  assert.equal(liveConfig({ DASHSCOPE_API_KEY: 'x', MAI1_VERIFIER: 'off' }).verifierModel, null);
  assert.equal(liveConfig({ ANTHROPIC_API_KEY: 'x' }).verifierModel, null);
  assert.equal(createExtractor(liveConfig({ DASHSCOPE_API_KEY: 'x' }), { DASHSCOPE_API_KEY: 'x' }).name, 'qwen:qwen4-max+verify:deepseek-v4-pro');
  assert.equal(createExtractor(liveConfig({ DASHSCOPE_API_KEY: 'x', MAI1_VERIFIER: 'off' }), { DASHSCOPE_API_KEY: 'x' }).name, 'qwen:qwen4-max');
});

test('long transcripts are read in parts, and a part whose answer is cut off is halved', async () => {
  const segs = Array.from({ length: 130 }, (_, i) => ({ seg_key: `S${i + 1}`, speaker_label: 'ก', text: `งาน ${i + 1}` }));
  const calls = [];
  const inner = {
    name: 'fake', model: 'fake-model',
    async extract({ hash, segments }) {
      calls.push(segments.length);
      if (segments.length > 40) { const e = new Error('cut'); e.code = 'llm_truncated'; throw e; }
      return { extractor: 'fake', hash, raw: '{}', usage: { inputTokens: 10, outputTokens: 5, ms: 1 }, note: 'n',
        drafts: [{ key: segments[0].seg_key, kind: 'create_task', title: 't', evidence: [{ seg: segments[0].seg_key, quote: segments[0].text }] }] };
    },
  };
  const out = await createChunked(inner, { size: 60 }).extract({ hash: 'h', meeting: {}, segments: segs });
  assert.equal(out.hash, 'h');
  assert.deepEqual(out.drafts.map((d) => d.key), ['S1', 'S31', 'S61', 'S91', 'S121']);
  assert.equal(out.usage.inputTokens, 50);
  assert.match(out.note, /130 บรรทัด/);
  const short = await createChunked(inner, { size: 60 }).extract({ hash: 'h', meeting: {}, segments: segs.slice(0, 20) });
  assert.equal(short.note, 'n');
});
