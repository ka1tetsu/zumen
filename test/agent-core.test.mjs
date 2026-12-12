import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentError, PROVIDERS, TOOLS, executeTool, listModels, runAgent } from '../public/agent-core.js';
import { settings0 } from '../public/takeoff.js';

const site = () => ({ site: { name: '', reform: false }, rooms: [], settings: settings0() });
const YOSHITSU = { name: '洋室', wMm: 3640, dMm: 2730, chMm: 2400, doors: [{ wMm: 800, hMm: 2000 }], windows: [{ wMm: 1600, hMm: 1100 }], wall: { code: 'SP2801' }, ceiling: { on: true }, floor: { type: 'none' }, confidence: 'high' };

/** 決まった順に返事をする、にせの API */
function fakeApi(replies) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    const r = replies.shift();
    if (typeof r === 'number') return { ok: false, status: r, statusText: 'x', json: async () => ({ error: { message: 'err' } }) };
    return { ok: true, status: 200, json: async () => r };
  };
  return { calls, fetchImpl };
}
const toolCall = (id, name, args) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const msg = (m) => ({ choices: [{ message: m }] });

test('道具はどれも OpenAI 互換の function の形', () => {
  for (const t of TOOLS) {
    assert.equal(t.type, 'function');
    assert.match(t.function.name, /^[a-z_]+$/);
    assert.equal(t.function.parameters.type, 'object');
  }
});

test('エージェント: 部屋を入れ、拾い出し表を見て、返事をする', async () => {
  const st = site();
  const { calls, fetchImpl } = fakeApi([
    msg({ content: null, tool_calls: [toolCall('a', 'set_site', { name: '山田様邸', reform: true }), toolCall('b', 'upsert_rooms', { rooms: [YOSHITSU] })] }),
    msg({ content: '', tool_calls: [toolCall('c', 'get_takeoff', {})] }),
    msg({ content: '洋室を拾いました。壁は27.22㎡です。' }),
  ]);
  const seen = [];
  const out = await runAgent({ provider: 'groq', key: 'k-123', model: 'm', history: [{ role: 'user', content: '洋室です' }], st, onStep: (s) => seen.push(s.label), fetchImpl });

  assert.equal(out.text, '洋室を拾いました。壁は27.22㎡です。');
  assert.deepEqual(seen, ['現場を設定: 山田様邸・張替え', '部屋を足す: 洋室', '拾い出し表を確認']);
  assert.equal(st.site.name, '山田様邸');
  assert.equal(st.rooms.length, 1);

  // 送った中身
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer k-123');
  assert.equal(calls[0].body.messages[0].role, 'system');
  assert.match(calls[0].body.messages[0].content, /自分で掛け算や足し算をしない/);
  assert.equal(calls[0].body.tools.length, TOOLS.length);
  // 道具の結果が AI に返っている
  const toolMsgs = calls[2].body.messages.filter((m) => m.role === 'tool');
  assert.equal(toolMsgs.length, 3);
  assert.match(toolMsgs[2].content, /27.22/);
});

test('同じ名前の部屋は足さずに直す', () => {
  const st = site();
  executeTool(st, 'upsert_rooms', { rooms: [YOSHITSU] });
  const r = executeTool(st, 'upsert_rooms', { rooms: [{ name: '洋室', chMm: 2500 }] });
  assert.equal(st.rooms.length, 1);
  assert.equal(st.rooms[0].chMm, 2500);
  assert.equal(st.rooms[0].wMm, 3640, '書かなかった寸法は残る');
  assert.equal(r.done[0].action, '直した');
});

test('壊れた引数や知らない道具は、エラーとして AI に返して続ける', async () => {
  const st = site();
  const { calls, fetchImpl } = fakeApi([
    msg({ tool_calls: [{ id: 'x', type: 'function', function: { name: 'upsert_rooms', arguments: '{壊れた' } }, toolCall('y', 'delete_everything', {})] }),
    msg({ content: 'すみません、もう一度入れます。' }),
  ]);
  const out = await runAgent({ provider: 'gemini', key: 'k', model: 'm', history: [{ role: 'user', content: 'x' }], st, fetchImpl });
  assert.equal(out.steps.length, 2);
  const results = calls[1].body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
  assert.match(results[0].error, /JSON/);
  assert.match(results[1].error, /知らない道具/);
});

test('道具を使い続けたら、最後の回は道具なしで返事をさせる', async () => {
  const loop = Array.from({ length: 3 }, () => msg({ tool_calls: [toolCall('z', 'get_state', {})] }));
  const { calls, fetchImpl } = fakeApi([...loop, msg({ content: 'まとめです' })]);
  const out = await runAgent({ provider: 'groq', key: 'k', model: 'm', history: [{ role: 'user', content: 'x' }], st: site(), fetchImpl, maxRounds: 4 });
  assert.equal(out.text, 'まとめです');
  assert.equal(calls[3].body.tools, undefined);
});

test('キー違い・無料枠の上限は、分かる言葉のエラーにする', async () => {
  for (const [status, kind] of [[401, 'auth'], [429, 'limit'], [404, 'model']]) {
    const { fetchImpl } = fakeApi([status]);
    await assert.rejects(runAgent({ provider: 'openrouter', key: 'k', model: 'm', history: [{ role: 'user', content: 'x' }], st: site(), fetchImpl }),
      (e) => e instanceof AgentError && e.kind === kind);
  }
});

test('キー・モデルが無ければ、通信する前に止める', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; };
  await assert.rejects(runAgent({ provider: 'groq', key: '', model: 'm', history: [], st: site(), fetchImpl }), (e) => e.kind === 'setup');
  assert.equal(called, false);
});

test('モデル一覧: OpenRouter は無料モデルだけ、Gemini は名前の前置きを外す', async () => {
  const fr = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'a/b:free' }, { id: 'a/c' }, { id: 'd/e:free' }] }) });
  assert.deepEqual(await listModels('openrouter', 'k', { fetchImpl: fr }), ['a/b:free', 'd/e:free']);
  const fg = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'models/gemini-x-flash' }, { id: 'models/text-embedding-1' }] }) });
  assert.deepEqual(await listModels('gemini', 'k', { fetchImpl: fg }), ['gemini-x-flash']);
});

test('API の宛先は3社の公式のものだけ', () => {
  assert.deepEqual(Object.values(PROVIDERS).map((p) => new URL(p.base).host),
    ['generativelanguage.googleapis.com', 'api.groq.com', 'openrouter.ai']);
});
