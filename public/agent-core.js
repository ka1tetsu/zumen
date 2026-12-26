/**
 * 無料で使える AI の API を「エージェント」として動かす中身(画面には触らない)。
 *
 * ・どの会社の API も OpenAI 互換の /chat/completions とツール呼び出し(tools)で話す
 * ・AI には道具(ツール)を渡し、部屋を入れる・拾い出し表を見る・見積を見る・チェックする、を自分で順にやらせる
 * ・数量と金額は必ず道具の結果(takeoff.js の計算)を使わせ、AI に計算はさせない
 * ・API キーは呼び出し側(画面)が端末に保存したものを受け取るだけ。ここでは保存も送信先の変更もしない
 */
import { MATERIALS } from './engine.js';
import { DEDUCT, checks, cleanRoom, order, quote, r2, snapshot, takeoff } from './takeoff.js';

export const PROVIDERS = {
  gemini: {
    name: 'Google Gemini',
    short: 'Gemini',
    base: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'Google AI Studio でキーを作る',
    note: '無料枠では、送った内容が Google の品質向上に使われることがあります。',
    pick: (id) => /gemini/i.test(id) && !/embedding|image|tts|audio|live/i.test(id),
  },
  groq: {
    name: 'Groq',
    short: 'Groq',
    base: 'https://api.groq.com/openai/v1',
    keyUrl: 'https://console.groq.com/keys',
    keyHint: 'Groq のコンソールでキーを作る',
    note: '画像を読めるモデルは限られます。',
    pick: (id) => !/whisper|tts|guard|embed/i.test(id),
  },
  openrouter: {
    name: 'OpenRouter(無料モデル)',
    short: 'OpenRouter',
    base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/keys',
    keyHint: 'OpenRouter でキーを作る',
    note: '無料モデル(:free)だけを一覧に出します。中身はモデルごとに違う会社が動かしています。',
    pick: (id) => id.endsWith(':free'),
    headers: { 'X-Title': 'Kurosu Keisan' },
  },
};

/* ===== AI に渡す道具 ===== */
const ROOM_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '既存の部屋を直すときはその id。新しい部屋は空' },
    name: { type: 'string', description: '部屋名(洋室1、LDK、トイレなど)' },
    wMm: { type: 'number', description: '内法の幅 mm' },
    dMm: { type: 'number', description: '内法の奥行 mm' },
    perimeterMm: { type: 'number', description: '長方形でない部屋の周長 mm。長方形なら 0' },
    areaM2: { type: 'number', description: '帖数しか分からないとき 帖×1.62。寸法があれば 0' },
    chMm: { type: 'number', description: '天井高 mm' },
    count: { type: 'integer', description: '同じ間取りの部屋の数' },
    doors: { type: 'array', items: { type: 'object', properties: { wMm: { type: 'number' }, hMm: { type: 'number' }, count: { type: 'integer' } } } },
    windows: { type: 'array', items: { type: 'object', properties: { wMm: { type: 'number' }, hMm: { type: 'number' }, count: { type: 'integer' } } } },
    wall: { type: 'object', properties: { code: { type: 'string', description: 'クロス品番' }, grade: { type: 'string', enum: ['mass', 'high'], description: '量産=mass / 1000番台=high' } } },
    ceiling: { type: 'object', properties: { on: { type: 'boolean' }, code: { type: 'string' }, grade: { type: 'string', enum: ['mass', 'high'] } } },
    floor: { type: 'object', properties: { type: { type: 'string', enum: ['none', 'cf', 'tile', 'carpet', 'other'] }, code: { type: 'string' } } },
    baseboard: { type: 'boolean', description: '巾木を拾うか' },
    mawari: { type: 'boolean', description: '廻り縁を拾うか' },
    extras: { type: 'array', description: '飾り棚 niche(wMm,hMm,dMm) / 間接照明 cove(lengthMm,developMm)',
      items: { type: 'object', properties: { kind: { type: 'string', enum: ['niche', 'cove'] }, name: { type: 'string' }, wMm: { type: 'number' }, hMm: { type: 'number' }, dMm: { type: 'number' }, lengthMm: { type: 'number' }, developMm: { type: 'number' }, count: { type: 'integer' } } } },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: '図面からどれだけ確かに読めたか' },
    note: { type: 'string', description: '読み切れなかったこと、芯々寸法など' },
  },
  required: ['name'],
};

const fn = (name, description, parameters = { type: 'object', properties: {} }) => ({ type: 'function', function: { name, description, parameters } });

export const TOOLS = [
  fn('get_state', 'いまの現場名・部屋の一覧(id つき)・設定を見る。部屋を直す前に使う。'),
  fn('upsert_rooms', '部屋を入れる、または直す。id か同じ名前の部屋があればその部屋を直し、無ければ足す。結果として各部屋の壁・天井・床の面積を返す。', {
    type: 'object', properties: { rooms: { type: 'array', items: ROOM_SCHEMA } }, required: ['rooms'] }),
  fn('remove_rooms', '部屋を消す。頼まれたときだけ使う。', { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } }, required: ['ids'] }),
  fn('set_site', '現場名と、新築か張替えか(張替えなら撤去を見積に入れる)を決める。', {
    type: 'object', properties: { name: { type: 'string' }, reform: { type: 'boolean' } } }),
  fn('set_settings', '開口の引き方・クロスの割増・材料の幅・見積の形を変える。頼まれたときだけ使う。', {
    type: 'object', properties: {
      deduct: { type: 'string', enum: Object.keys(DEDUCT), description: 'public=0.5㎡以下は引かない / all=全部引く / none=引かない' },
      spare: { type: 'number', description: 'クロスの割増 %' },
      materialId: { type: 'string', enum: MATERIALS.map((m) => m.id) },
      mode: { type: 'string', enum: ['zaiko', 'temauke'], description: '材工共 / 手間請け' },
    } }),
  fn('get_takeoff', '拾い出し表(部屋・部位・計算式・設計数量)を見る。面積を答えるときは必ずこれを使う。'),
  fn('get_order', '発注数量(品番ごとのクロスのm数と巻数、床材、巾木)を見る。'),
  fn('get_quote', '見積(行ごとの数量×単価、合計、単価の入っていない行)を見る。金額を答えるときは必ずこれを使う。'),
  fn('run_checks', '天井高の入れ忘れ・桁の誤り・品番未定などのチェックを走らせる。拾い終わったら最後に使う。'),
];

/** 道具を実行して、AI に返す小さなデータを作る。st は書きかえる */
export function executeTool(st, name, args = {}) {
  const roomsBrief = () => st.rooms.map((r) => ({ id: r.id, name: r.name, wMm: r.wMm, dMm: r.dMm, chMm: r.chMm, count: r.count, confidence: r.confidence }));
  switch (name) {
    case 'get_state':
      return { site: st.site, rooms: st.rooms, settings: { deduct: st.settings.deduct, spare: st.settings.spare, materialId: st.settings.materialId, mode: st.settings.mode } };
    case 'upsert_rooms': {
      const list = Array.isArray(args.rooms) ? args.rooms.slice(0, 40) : [];
      if (!list.length) throw new Error('rooms が空です');
      const done = [];
      for (const x of list) {
        const at = st.rooms.findIndex((r) => (x.id && r.id === x.id) || (!x.id && x.name && r.name === x.name));
        const merged = at >= 0 ? { ...st.rooms[at], ...x, id: st.rooms[at].id } : x;
        const room = cleanRoom(merged, new Set(st.rooms.map((r) => r.id)));
        if (at >= 0) st.rooms[at] = room; else st.rooms.push(room);
        done.push({ id: room.id, name: room.name, action: at >= 0 ? '直した' : '足した' });
      }
      const rows = takeoff(st).rows;
      return { done, quantities: done.map((d) => ({ name: d.name, rows: rows.filter((r) => r.room === d.name).map((r) => `${r.part} ${r.qty}${r.unit}${r.warn ? `(${r.warn})` : ''}`) })) };
    }
    case 'remove_rooms': {
      const ids = new Set((args.ids || []).map(String));
      const before = st.rooms.length;
      st.rooms = st.rooms.filter((r) => !ids.has(r.id));
      return { removed: before - st.rooms.length, rooms: roomsBrief() };
    }
    case 'set_site':
      if (typeof args.name === 'string' && args.name.trim()) st.site.name = args.name.trim().slice(0, 30);
      if (typeof args.reform === 'boolean') st.site.reform = args.reform;
      return { site: st.site };
    case 'set_settings': {
      const s = st.settings;
      if (DEDUCT[args.deduct]) s.deduct = args.deduct;
      if (typeof args.spare === 'number' && args.spare >= 0 && args.spare <= 30) s.spare = args.spare;
      if (MATERIALS.some((m) => m.id === args.materialId)) s.materialId = args.materialId;
      if (args.mode === 'zaiko' || args.mode === 'temauke') s.mode = args.mode;
      return { deduct: s.deduct, spare: s.spare, materialId: s.materialId, mode: s.mode };
    }
    case 'get_takeoff': {
      const { rows } = takeoff(st);
      return { rule: DEDUCT[st.settings.deduct], rows: rows.map((r) => ({ room: r.room, part: r.part, spec: r.spec, formula: r.f, qty: r.qty, unit: r.unit, note: [r.note, r.warn].filter(Boolean).join(' ') })) };
    }
    case 'get_order': {
      const o = order(st);
      return { material: o.mat.name, items: o.list.map((g) => ({ item: g.label, takeoff: r2(g.raw), spare: g.sp, order: g.qty, unit: g.unit, rolls: g.rolls ?? null })), notes: o.warn };
    }
    case 'get_quote': {
      const q = quote(st);
      return { mode: st.settings.mode === 'temauke' ? '手間請け' : '材工共',
        lines: q.lines.map((l) => ({ name: l.name, qty: r2(l.qty), unit: l.unit, price: l.price, amount: l.amount == null ? null : Math.round(l.amount) })),
        subtotal: Math.round(q.sub), tax: Math.round(q.tax || 0), total: Math.round(q.total), missingPrices: q.lines.filter((l) => l.amount == null).map((l) => l.name) };
    }
    case 'run_checks':
      return { checks: checks(st).map((c) => `${c.ng ? '要確認' : c.ok ? 'OK' : 'メモ'}: ${c.t}`) };
    default:
      throw new Error(`知らない道具です: ${name}`);
  }
}

/** 画面に出す、道具を使ったことの短い説明 */
export function describeStep(name, args, result) {
  switch (name) {
    case 'get_state': return '今の拾い出しを確認';
    case 'upsert_rooms': return `部屋を${(result && result.done || []).map((d) => `${d.action === '直した' ? '直す' : '足す'}: ${d.name}`).join('、') || '更新'}`;
    case 'remove_rooms': return `部屋を消す(${result ? result.removed : 0}件)`;
    case 'set_site': return `現場を設定: ${[args.name, args.reform === true ? '張替え' : args.reform === false ? '新築' : ''].filter(Boolean).join('・')}`;
    case 'set_settings': return '設定を変更';
    case 'get_takeoff': return '拾い出し表を確認';
    case 'get_order': return '発注数量を確認';
    case 'get_quote': return '見積を確認';
    case 'run_checks': return 'チェックを実行';
    default: return name;
  }
}

export function systemPrompt(st) {
  return `あなたは内装屋の図面計算(数量拾い・積算)を手伝うエージェントです。職人や工務店の人と日本語で話し、道具(ツール)を使って拾い出しを作ります。

仕事の進め方
1. 図面の写真や寸法を受け取ったら、部屋ごとに読み取り、upsert_rooms で入れる(複数の部屋はまとめて1回で)。
2. 面積・m数・巻数・金額を答えるときは、必ず get_takeoff / get_order / get_quote の結果を使う。自分で掛け算や足し算をしない。
3. 拾い終わったら run_checks を走らせ、要確認があれば伝える。
4. 最後に、何をしたかと、確かめてほしいことを短く返事する。

内装の拾い方
- 部屋ごとに拾う。壁は周長×天井高から開口を引く(引き方は設定に従う)。天井と床は床面積。巾木は周長から扉の幅だけ引く(窓は引かない)。廻り縁は周長。
- 図面: 平面図=内法寸法・建具の位置・帖数、展開図=天井高・腰壁、天井伏図=下がり天井・折上天井、仕上表=部屋ごとの仕上と品番、建具表=扉・窓の大きさ。
- 寸法は mm。3.64m→3640、1尺=303。帖数しかなければ areaM2=帖×1.62。長方形でない部屋は perimeterMm と areaM2。
- 平面図の寸法が通り芯らしいときは note に「芯々寸法」。読めない数字は作らず 0 にして confidence "low"。天井高が分からなければ 2400 と置いて confidence "medium" にし、返事で伝える。
- 量産クロスは grade "mass"、1000番台は "high"。飾り棚は extras の niche、間接照明は cove。

返事
- です・ます調で、短く分かりやすく。箇条書きは「- 」。絵文字は使わない。
- 足りない寸法は1つずつ聞く。内装・建築と関係ない頼みは短くお断りする。

いまの現場: ${JSON.stringify(st.site)}
いまの部屋: ${JSON.stringify(st.rooms.map((r) => ({ id: r.id, name: r.name, wMm: r.wMm, dMm: r.dMm, chMm: r.chMm, count: r.count })))}
開口の引き方: ${DEDUCT[st.settings.deduct]}`;
}

export class AgentError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}

async function call(p, key, body, { signal, fetchImpl }) {
  let res;
  try {
    res = await fetchImpl(`${p.base}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...(p.headers || {}) },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw new AgentError('cancelled', '止めました');
    throw new AgentError('network', '通信できませんでした。電波か、この端末のネットの設定を確かめてください。');
  }
  let data = null;
  try { data = await res.json(); } catch { /* 下で扱う */ }
  if (!res.ok) {
    const msg = String((data && (data.error && (data.error.message || data.error))) || res.statusText || '').slice(0, 200);
    if (res.status === 401 || res.status === 403) throw new AgentError('auth', 'API キーが違うか、使えない状態です。設定で確かめてください。', res.status);
    if (res.status === 429) throw new AgentError('limit', '無料枠の回数の上限に当たりました。少し置くか、別のモデルか別の会社に切りかえてください。', res.status);
    if (res.status === 404) throw new AgentError('model', 'このモデルは見つかりません。設定でモデルを選びなおしてください。', res.status);
    if (/image|vision|multimodal/i.test(msg)) throw new AgentError('vision', 'このモデルは画像を読めません。画像を読めるモデルに切りかえるか、寸法を打ってください。', res.status);
    if (/tool|function/i.test(msg)) throw new AgentError('tools', 'このモデルは道具(ツール)を使えません。別のモデルを選んでください。', res.status);
    throw new AgentError('api', `AI からエラーが返りました(${res.status}): ${msg}`, res.status);
  }
  const m = data && data.choices && data.choices[0] && data.choices[0].message;
  if (!m) throw new AgentError('api', 'AI の返事が空でした。もう一度送ってください。');
  return m;
}

/**
 * エージェントを1回ぶん動かす。
 * history: [{role:'user'|'assistant', content}] 新しい発言は最後に。画像は content を配列にして image_url で渡す
 * onStep({name, args, result, label}) は道具を1つ使うたびに呼ぶ
 * 返り値: { text, steps }
 */
export async function runAgent({ provider, key, model, history, st, onStep, signal, fetchImpl = fetch, maxRounds = 8 }) {
  const p = PROVIDERS[provider];
  if (!p) throw new AgentError('setup', 'AI の会社が選ばれていません。');
  if (!key) throw new AgentError('setup', 'API キーが入っていません。');
  if (!model) throw new AgentError('setup', 'モデルが選ばれていません。');
  const convo = [...history];
  const steps = [];
  for (let round = 0; round < maxRounds; round++) {
    const last = round === maxRounds - 1;
    const m = await call(p, key, {
      model, temperature: 0.2,
      messages: [{ role: 'system', content: systemPrompt(st) }, ...convo],
      ...(last ? {} : { tools: TOOLS, tool_choice: 'auto' }),
    }, { signal, fetchImpl });
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls.filter((c) => c && c.function) : [];
    if (!calls.length || last) return { text: String(m.content || '').trim() || '(返事がありませんでした)', steps };
    convo.push({ role: 'assistant', content: m.content || '', tool_calls: calls });
    for (const c of calls) {
      if (signal && signal.aborted) throw new AgentError('cancelled', '止めました');
      const name = c.function.name;
      let args = {}, result;
      try { args = c.function.arguments ? JSON.parse(c.function.arguments) : {}; } catch { args = null; }
      try {
        if (args === null) throw new Error('引数が JSON として読めません');
        result = executeTool(st, name, args);
      } catch (e) { result = { error: String(e.message || e) }; }
      const step = { name, args: args || {}, result, label: result && result.error ? `うまくいかなかった: ${describeStep(name, args || {}, null)}` : describeStep(name, args || {}, result) };
      steps.push(step);
      if (onStep) onStep(step);
      convo.push({ role: 'tool', tool_call_id: c.id || `call_${round}_${steps.length}`, content: JSON.stringify(result).slice(0, 12000) });
    }
  }
  return { text: '(道具を使う回数の上限に達しました)', steps };
}

/** キーで使えるモデルの一覧を読む(端末から直接、その会社にだけ問い合わせる) */
export async function listModels(provider, key, { fetchImpl = fetch, signal } = {}) {
  const p = PROVIDERS[provider];
  let res;
  try { res = await fetchImpl(`${p.base}/models`, { headers: { Authorization: `Bearer ${key}`, ...(p.headers || {}) }, signal }); }
  catch { throw new AgentError('network', '通信できませんでした。'); }
  if (res.status === 401 || res.status === 403) throw new AgentError('auth', 'API キーが違うようです。');
  if (!res.ok) throw new AgentError('api', `モデルの一覧が読めませんでした(${res.status})。`);
  const data = await res.json();
  const ids = (data.data || data.models || []).map((m) => String(m.id || m.name || '').replace(/^models\//, '')).filter(Boolean);
  return [...new Set(ids.filter(p.pick))].sort();
}

export { snapshot };
