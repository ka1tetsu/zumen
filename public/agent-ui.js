/**
 * AI 相談の画面。無料で使える AI の API(Gemini / Groq / OpenRouter)をエージェントとして動かす。
 *
 * API キーはこの端末のブラウザ(localStorage)にだけ保存し、選んだ会社の API にだけ送る。
 * リポジトリにもサーバーにも置かない(このアプリは公開されているので、置くと誰でも使えてしまう)。
 */
import { MATERIALS } from './engine.js';
import { DEDUCT, MANUAL, PRICE0, checks, cleanRoom, localReply, order, quote, r2, settings0, snapshot, takeoff, yen } from './takeoff.js';
import { PROVIDERS, listModels, runAgent } from './agent-core.js';

/* ===== 保存 ===== */
const KEY = 'kurosu-agent.v1';
const $ = (id) => document.getElementById(id);
const newSite = () => ({ id: Math.random().toString(36).slice(2, 9), updated: Date.now(), site: { name: '', reform: false }, rooms: [], messages: [], checks: {} });
let store = { sites: [], cur: '', settings: settings0(), ai: { provider: 'gemini', keys: {}, models: {}, lists: {} } };
try {
  const s = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (s && Array.isArray(s.sites)) {
    store = { ...store, ...s, settings: { ...settings0(), ...s.settings, price: { ...PRICE0, ...(s.settings || {}).price } }, ai: { ...store.ai, ...s.ai } };
  }
} catch { /* 保存が読めなくても、まっさらで動く */ }
let st = store.sites.find((x) => x.id === store.cur) || store.sites[0];
if (!st) { st = newSite(); store.sites.push(st); }
store.cur = st.id;
const bind = () => { st.settings = store.settings; };
bind();
store.sites = store.sites.filter((x) => x === st || x.messages.length || x.rooms.length);
function save() {
  st.updated = Date.now();
  const strip = (x) => { const { settings, ...rest } = x; return { ...rest, messages: rest.messages.slice(-80) }; };
  const data = () => JSON.stringify({ ...store, sites: store.sites.map(strip) });
  try { localStorage.setItem(KEY, data()); } catch {
    try { store.sites.forEach((x) => x.messages.forEach((m) => { delete m.thumbs; })); localStorage.setItem(KEY, data()); } catch { /* 容量オーバー */ }
  }
}

let pending = [], busy = null, live = null, tab = 'takeoff', lastImages = [], stickBottom = true, tick = null;
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const svg = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const ai = () => store.ai;
const aiReady = () => !!(ai().keys[ai().provider] && ai().models[ai().provider]);
const snapState = () => JSON.parse(JSON.stringify({ site: st.site, rooms: st.rooms }));

/* ===== 文章(箇条書き・太字・コードだけの小さな Markdown) ===== */
function inline(parent, text) {
  for (const p of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)) {
    if (!p) continue;
    if (p.startsWith('**') && p.endsWith('**')) parent.append(el('strong', null, p.slice(2, -2)));
    else if (p.startsWith('`') && p.endsWith('`')) parent.append(el('code', null, p.slice(1, -1)));
    else parent.append(document.createTextNode(p));
  }
}
function md(text) {
  const box = el('div', 'md');
  for (const block of String(text).trim().split(/\n{2,}/)) {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*([-・*]|\d+[.)])\s+/.test(l))) {
      const list = el(/^\s*\d/.test(lines[0]) ? 'ol' : 'ul');
      for (const l of lines) { const li = el('li'); inline(li, l.replace(/^\s*([-・*]|\d+[.)])\s+/, '')); list.append(li); }
      box.append(list);
    } else { const p = el('p'); lines.forEach((l, i) => { if (i) p.append(el('br')); inline(p, l.replace(/^#+\s*/, '')); }); box.append(p); }
  }
  return box;
}

/* ===== 会話の描画 ===== */
const IC = {
  doc: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  redo: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6"/><path d="M4 4v4.6h4.6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
};
function actBtn(icon, label, fn) { const b = el('button'); b.type = 'button'; b.append(svg(IC[icon]), el('span', null, label)); b.onclick = fn; return b; }
function docCard(s) {
  const b = el('button', 'doc'); b.type = 'button';
  const ic = el('div', 'ic'); ic.append(svg(IC.doc));
  const tt = el('div', 'tt'); tt.append(el('b', null, `拾い出し表 · ${s.rooms}部屋`), el('span', null, `クロス ${s.clothM}m(${s.rolls}本) · 壁 ${s.wall}㎡ · 天井 ${s.ceil}㎡${s.ng ? ` · 確認 ${s.ng}件` : ''}`));
  b.append(ic, tt, el('span', 'op', '開く'));
  b.onclick = () => openPanel('takeoff');
  return b;
}
function stepsEl(steps, open) {
  const d = el('details', 'steps'); d.open = !!open;
  d.append(el('summary', null, `作業 ${steps.length}件`));
  const ol = el('ol'); steps.forEach((s) => ol.append(el('li', s.bad ? 'bad' : null, s.label))); d.append(ol);
  return d;
}
function thinkLabel() {
  const s = live ? Math.floor((Date.now() - live.start) / 1000) : 0;
  const what = live && live.steps.length ? '作業しています' : live && live.images ? '図面を読んでいます' : '考えています';
  return `${what}${s >= 3 ? ` · ${s}秒` : ''}`;
}
function setupCard() {
  const c = el('div', 'setup');
  c.append(el('b', null, 'AI を使うには、無料の API キーを1つ入れてください'));
  const ol = el('ol');
  ol.append(el('li', null, 'Google Gemini・Groq・OpenRouter のどれかで、無料の API キーを作る'),
    el('li', null, '「単価・設定」の AI の欄に貼る(この端末だけに保存します)'), el('li', null, 'モデルを選ぶ'));
  const go = el('button', 'go2', 'AI の設定を開く'); go.type = 'button'; go.onclick = () => openPanel('settings');
  const sg = el('div', 'sugs');
  for (const [t, f] of [['例を見る', runExample], ['帖数でざっと出す', () => fill('洋室 6帖 天井高2400 張替え')], ...(installEvent ? [['ホーム画面に追加', install]] : [])]) { const x = el('button', null, t); x.type = 'button'; x.onclick = f; sg.append(x); }
  c.append(ol, go, el('div', 'fine', 'AI を入れなくても「洋室 3640 2730 2400」「トイレ 2帖」のように打てば、ページだけで拾います。'), sg);
  return c;
}
function render() {
  const th = $('thread'); th.replaceChildren();
  const empty = !st.messages.length && !busy;
  th.classList.toggle('hello', empty);
  // AI 未設定のときは案内が長いので、真ん中寄せにせず上から並べる
  $('main').classList.toggle('fresh', empty && aiReady());
  const fs = $('freshSugs'); fs.replaceChildren();
  if (empty) {
    th.append(el('h2', null, st.site.name ? `${st.site.name}、どこから拾いますか` : 'どの現場を拾いますか'));
    if (!aiReady()) th.append(setupCard());
    const sugs = [['図面の写真を送る', () => $('pic').click()], ['例を見る', runExample], ['帖数でざっと出す', () => fill('洋室 6帖 天井高2400 張替え')], ['単価を設定する', () => openPanel('settings')]];
    if (installEvent) sugs.push(['ホーム画面に追加', install]);
    for (const [t, f] of aiReady() ? sugs : sugs.slice(1)) { const b = el('button', null, t); b.type = 'button'; b.onclick = f; fs.append(b); }
  }
  const lastA = st.messages.map((m) => m.role).lastIndexOf('assistant');
  const lastU = st.messages.map((m) => m.role).lastIndexOf('user');
  st.messages.forEach((m, i) => {
    if (m.role === 'user') {
      const u = el('div', 'u');
      if (m.thumbs && m.thumbs.length) { const pics = el('div', 'pics'); m.thumbs.forEach((t) => { const im = el('img'); im.src = t; im.alt = '添えた図面'; pics.append(im); }); u.append(pics); }
      if (m.text) { const t = el('div', 'txt'); if (m.example) t.append(el('span', 'ex', '例'), el('br')); t.append(document.createTextNode(m.text)); u.append(t); }
      if (i === lastU && !busy && !m.example) { const a = el('div', 'acts'); a.append(actBtn('edit', '編集', editLast)); u.append(a); }
      th.append(u);
      return;
    }
    const a = el('div', 'a');
    if (m.example) a.append(el('span', 'ex', '例'));
    if (m.steps && m.steps.length) a.append(stepsEl(m.steps));
    if (m.error) a.append(el('div', 'err', m.text)); else a.append(md(m.text));
    if (m.stopped) a.append(el('div', 'stopped', '途中で止めました。途中の変更は戻しました'));
    if (m.card) a.append(docCard(m.card));
    if (i === lastA && !busy && m.sugs && m.sugs.length) {
      const sg = el('div', 'sugs');
      m.sugs.slice(0, 4).forEach((t) => { const b = el('button', null, t); b.type = 'button'; b.onclick = () => (t === 'AI の設定を開く' ? openPanel('settings') : send(t)); sg.append(b); });
      a.append(sg);
    }
    if (!m.error) {
      const acts = el('div', 'acts');
      acts.append(actBtn('copy', 'コピー', async (e) => { const s = e.currentTarget.lastChild; try { await navigator.clipboard.writeText(m.text); s.textContent = 'コピーしました'; } catch { s.textContent = 'できませんでした'; } setTimeout(() => { s.textContent = 'コピー'; }, 1800); }));
      if (i === lastA && !busy && m.before && aiReady()) acts.append(actBtn('redo', 'やり直す', regenerate));
      a.append(acts);
    }
    th.append(a);
  });
  if (busy) {
    const a = el('div', 'a');
    const t = el('div', 'think'); t.append(el('i'), el('span', 'thinkLabel', thinkLabel())); a.append(t);
    if (live.steps.length) { const l = el('div', 'live'); live.steps.forEach((s) => l.append(el('div', null, s.label))); a.append(l); }
    th.append(a);
  }
  $('title').textContent = st.site.name || ((st.messages.find((m) => m.role === 'user') || {}).text || '').slice(0, 24) || '新しい現場';
  $('docsBtn').hidden = !st.rooms.length;
  $('delSite').hidden = !st.messages.length && !st.rooms.length;
  $('addBtn').hidden = !aiReady();
  $('fine').textContent = aiReady() ? `${PROVIDERS[ai().provider].name} · ${ai().models[ai().provider]} で動いています。数量と金額はページが計算します。` : 'AI は未設定です。寸法を打てば、ページだけで拾います。';
  renderSites();
  if (empty) requestAnimationFrame(() => { $('scroll').scrollTop = 0; });
  else if (stickBottom) requestAnimationFrame(() => { $('scroll').scrollTop = $('scroll').scrollHeight; });
}
function renderSites() {
  const nav = $('sites'); nav.replaceChildren();
  for (const x of [...store.sites].sort((a, b) => b.updated - a.updated)) {
    const b = el('button', 'site', x.site.name || ((x.messages.find((m) => m.role === 'user') || {}).text || '').slice(0, 30) || '新しい現場'); b.type = 'button';
    b.setAttribute('aria-current', String(x.id === st.id));
    b.onclick = () => { if (busy) return; st = x; store.cur = x.id; bind(); save(); closeDrawer(); render(); if (!$('panel').hidden) renderPanel(); };
    nav.append(b);
  }
}
$('scroll').addEventListener('scroll', () => { const s = $('scroll'); stickBottom = s.scrollHeight - s.scrollTop - s.clientHeight < 80; });

/* ===== 送る ===== */
function chatHistory(userText, images) {
  const past = st.messages.slice(0, -1).filter((m) => !m.local && !m.error && m.text).slice(-16).map((m) => ({
    role: m.role === 'user' ? 'user' : 'assistant',
    content: m.role === 'user' && m.thumbs && m.thumbs.length ? `${m.text}\n(図面の写真を添えた)` : m.text,
  }));
  const now = images.length ? [{ type: 'text', text: userText }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] : userText;
  return [...past, { role: 'user', content: now }];
}
async function send(text, reuseImages) {
  text = String(text || '').trim();
  if (busy) return;
  if (!text && !pending.length && !(reuseImages && reuseImages.length)) return;
  const images = reuseImages || (await Promise.all(pending.map((p) => shrink(p.file, 1600, 0.85)))).filter(Boolean);
  const thumbs = reuseImages ? [] : (await Promise.all(pending.map((p) => shrink(p.file, 360, 0.7)))).filter(Boolean);
  pending.forEach((p) => URL.revokeObjectURL(p.url)); pending = []; renderTray();
  const body = text || '図面です。拾ってください。';
  st.messages.push({ role: 'user', ts: Date.now(), text: body, thumbs: thumbs.length ? thumbs : undefined });
  $('msg').value = ''; grow(); stickBottom = true;
  const before = snapState();

  if (!aiReady()) {
    const r = localReply(st, body);
    if (Array.isArray(r.rooms)) st.rooms = r.rooms.map((x) => cleanRoom(x, new Set(st.rooms.map((y) => y.id))));
    st.messages.push({ role: 'assistant', ts: Date.now(), local: true, text: r.reply, card: r.showSummary && st.rooms.length ? snapshot(st) : undefined,
      sugs: st.messages.some((m) => m.sugs && m.sugs.includes('AI の設定を開く')) ? [] : ['AI の設定を開く'] });
    save(); render(); syncSend(); return;
  }

  lastImages = images;
  busy = new AbortController(); live = { steps: [], images: images.length > 0, start: Date.now() }; syncSend(); render();
  tick = setInterval(() => { const l = document.querySelector('.thinkLabel'); if (l) l.textContent = thinkLabel(); }, 1000);
  try {
    const out = await runAgent({
      provider: ai().provider, key: ai().keys[ai().provider], model: ai().models[ai().provider],
      history: chatHistory(body, images), st, signal: busy.signal,
      onStep: (s) => { live.steps.push({ label: s.label, bad: !!(s.result && s.result.error) }); render(); },
    });
    const changed = out.steps.some((s) => ['upsert_rooms', 'remove_rooms', 'set_settings', 'set_site'].includes(s.name));
    st.messages.push({ role: 'assistant', ts: Date.now(), text: out.text, before,
      steps: out.steps.map((s) => ({ label: s.label, bad: !!(s.result && s.result.error) })),
      card: changed && st.rooms.length ? snapshot(st) : undefined });
  } catch (e) {
    st.site = before.site; st.rooms = before.rooms;   // 道具が途中まで書きかえていても、送る前に戻す
    if (e && e.kind === 'cancelled') st.messages.push({ role: 'assistant', ts: Date.now(), text: live.steps.length ? `${live.steps.length}件の作業のあとで止めました。` : '止めました。', stopped: true, local: true });
    else st.messages.push({ role: 'assistant', ts: Date.now(), error: true, local: true, text: (e && e.message) || '返事が受け取れませんでした。',
      sugs: e && ['auth', 'model', 'setup', 'limit', 'vision', 'tools'].includes(e.kind) ? ['AI の設定を開く'] : [] });
  } finally {
    clearInterval(tick); busy = null; live = null; save(); render(); syncSend(); if (!$('panel').hidden) renderPanel();
  }
}
function rewindTo(i) {
  const after = st.messages.slice(i).find((m) => m.role === 'assistant' && m.before);
  if (after) { st.site = after.before.site; st.rooms = after.before.rooms; }
  const m = st.messages[i]; st.messages = st.messages.slice(0, i); return m;
}
function regenerate() {
  const i = st.messages.map((m) => m.role).lastIndexOf('user'); if (i < 0) return;
  const m = rewindTo(i); save(); send(m.text, m.thumbs && lastImages.length ? lastImages : []);
}
function editLast() {
  const i = st.messages.map((m) => m.role).lastIndexOf('user'); if (i < 0) return;
  const m = rewindTo(i); save(); render(); fill(m.text);
}
function fill(t) { $('msg').value = t; grow(); syncSend(); $('msg').focus(); }
function shrink(file, max, q) {
  return new Promise((res) => {
    const img = new Image(), u = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = () => { URL.revokeObjectURL(u); res(''); };
    img.src = u;
  });
}

/* 例: AI を呼ばずに流れを見せる */
function runExample() {
  const t = Date.now(), R = (o) => cleanRoom({ confidence: 'high', ceiling: { on: true, code: 'SP2801' }, wall: { code: 'SP2801' }, baseboard: true, ...o }, new Set());
  st.site = { name: '例 2LDK 張替え', reform: true };
  st.rooms = [
    R({ name: 'LDK', wMm: 5460, dMm: 4550, chMm: 2400, doors: [{ wMm: 800, hMm: 2000, count: 2 }], windows: [{ wMm: 1690, hMm: 2030 }], floor: { type: 'none' }, extras: [{ kind: 'niche', name: '飾り棚', wMm: 450, hMm: 1200, dMm: 150 }] }),
    R({ name: '洋室', wMm: 3640, dMm: 2730, chMm: 2400, count: 2, doors: [{ wMm: 800, hMm: 2000 }], windows: [{ wMm: 1600, hMm: 1100 }], floor: { type: 'none' } }),
    R({ name: 'トイレ', wMm: 910, dMm: 1365, chMm: 2300, doors: [{ wMm: 700, hMm: 2000 }], windows: [{ wMm: 600, hMm: 500 }], floor: { type: 'cf', code: 'HM-11050' } }),
  ];
  st.messages.push(
    { role: 'user', example: true, local: true, ts: t, text: '2LDKの張替えです。LDKと洋室2つ、トイレ。クロスは全部SP2801、トイレの床はCFでお願いします。' },
    { role: 'assistant', example: true, local: true, ts: t + 1, text: 'LDK、洋室2室、トイレの4部屋を拾いました。\n\n- LDKの飾り棚は幅450・高さ1200・奥行150で入れています\n- トイレの小窓(600×500)は0.5㎡以下なので、壁から引いていません\n\n拾い出し表で計算式を確かめられます。',
      steps: [{ label: '現場を設定: 例 2LDK 張替え・張替え' }, { label: '部屋を足す: LDK、足す: 洋室、足す: トイレ' }, { label: '拾い出し表を確認' }, { label: 'チェックを実行' }],
      card: snapshot(st) },
  );
  save(); render();
}

/* ===== 書類パネル ===== */
const TABS = [['takeoff', '拾い出し表'], ['order', '発注'], ['quote', '見積'], ['check', 'チェック'], ['settings', '設定']];
function openPanel(k) { tab = k; $('panel').hidden = false; overlayOpened(); closeDrawer(); renderPanel(); }
function closePanel() { $('panel').hidden = true; overlayClosed(); }

/*
 * Android の「戻る」: 書類パネル・現場一覧・確認を開いているときは、それを閉じるだけにする。
 * 何か開いたら履歴を1つ積み、戻るで全部閉じる。画面のボタンで閉じたときは、積んだ履歴を自分で戻しておく。
 */
let overlayEntry = false, ignorePop = false;
const anyOverlay = () => !$('panel').hidden || $('app').classList.contains('drawer') || !$('confirm').hidden;
function overlayOpened() { if (!overlayEntry) { overlayEntry = true; history.pushState({ overlay: 1 }, ''); } }
function overlayClosed() { if (overlayEntry && !anyOverlay()) { overlayEntry = false; ignorePop = true; history.back(); } }
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop = false; return; }
  if (!overlayEntry) return;
  overlayEntry = false;
  $('panel').hidden = true; $('app').classList.remove('drawer'); $('confirm').hidden = true;
});
function rowsList(items) { const ul = el('ul', 'rows'); items.forEach((it) => ul.append(it)); return ul; }
function rowEl(t, sub, q, unit, f, bad) {
  const li = el('li'); const a = el('div', 't', t); if (sub) a.append(' ', el('small', null, sub));
  const b = el('div', 'q', q); if (unit) b.append(el('small', null, ` ${unit}`));
  li.append(a, b); if (f) li.append(el('div', 'f', f)); if (bad) li.append(el('div', 'bad', bad)); return li;
}
function copyBtn(label, text) {
  const b = el('button', 'copy', label); b.type = 'button';
  b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'コピーしました'; } catch { b.textContent = 'コピーできませんでした'; } setTimeout(() => { b.textContent = label; }, 2000); };
  return b;
}
function renderPanel() {
  const tabs = $('tabs'); tabs.replaceChildren();
  for (const [k, t] of TABS) { const b = el('button', null, t); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(k === tab)); b.onclick = () => { tab = k; renderPanel(); }; tabs.append(b); }
  $('ptitle').textContent = tab === 'settings' ? 'AI・単価・設定' : (st.site.name || '拾い出し');
  const pb = $('pb'); pb.replaceChildren(); pb.scrollTop = 0;
  if (tab !== 'settings' && !st.rooms.length) { pb.append(el('div', 'empty', 'まだ部屋がありません。会話で図面や寸法を送ってください。')); return; }
  if (tab === 'takeoff') {
    const { rows } = takeoff(st); const by = new Map();
    rows.forEach((r) => { if (!by.has(r.room)) by.set(r.room, []); by.get(r.room).push(r); });
    for (const [room, rs] of by) { pb.append(el('h3', null, room)); pb.append(rowsList(rs.map((r) => rowEl(r.part, r.spec, r.qty ? r.qty.toFixed(2) : '—', r.unit, [r.f, r.note].filter(Boolean).join('  ・'), r.warn || (r.low ? '図面から読み切れていません' : ''))))); }
    pb.append(el('p', 'pnote', `設計数量(図面寸法どおり・割増なし)。開口は${DEDUCT[st.settings.deduct]}。`));
    pb.append(copyBtn('表をコピー(Excelに貼れます)', ['部屋\t部位\t材料・仕様\t計算式\t数量\t単位\t備考', ...rows.map((r) => [r.room, r.part, r.spec, r.f, r.qty, r.unit, [r.note, r.warn].filter(Boolean).join(' ')].join('\t'))].join('\n')));
  }
  if (tab === 'order') {
    const o = order(st);
    pb.append(rowsList(o.list.map((g) => rowEl(g.label, '', g.unit === '㎡' ? g.qty.toFixed(2) : String(g.qty), g.unit,
      `拾い ${r2(g.raw)}${g.unit}${g.sp ? ` ×割増${g.sp}%` : ''}${g.rolls ? `  ・${o.mat.rollLenMm / 1000}m巻なら${g.rolls}本` : ''}${g.conv === 'cf' ? '  ・張る向きは少なく済むほう' : ''}`))));
    pb.append(el('p', 'pnote', `クロスは${o.mat.name}。巾割りで丈ごとに拾い、1m単位に切り上げています(切り売りの単位)。窓・ドアは通しで拾います。`));
    if (o.warn.length) pb.append(el('p', 'pnote', o.warn.join('。')));
    pb.append(copyBtn('発注をコピー', o.list.map((g) => `${g.label}\t${g.qty}${g.unit}${g.rolls ? `(${g.rolls}本)` : ''}`).join('\n')));
  }
  if (tab === 'quote') {
    const q = quote(st), tm = st.settings.mode === 'temauke';
    pb.append(el('p', 'pnote', tm ? '手間請けの計算です(材料は支給の前提)。' : '材工共の見積です。数量は拾い出し表の設計数量を使います。'));
    pb.append(rowsList(q.lines.map((l) => rowEl(l.name, l.unit === '式' ? '' : `${l.qty.toFixed(2)}${l.unit} × ${l.price == null ? '—' : `${l.price.toLocaleString()}円`}`, l.amount == null ? '単価未入力' : yen(l.amount), '', '', ''))));
    const sum = (k, v) => { const d = el('div', 'sum'); d.append(el('span', null, k), el('b', null, v)); pb.append(d); };
    if (tm) { sum('手間代 合計', yen(q.total)); sum('日数の目安', `${q.days ? Math.ceil(q.days) : 0}日(1日${st.settings.price.perDay}㎡)`); sum('1日あたり', yen(q.perDay)); }
    else {
      sum('小計', yen(q.sub)); sum('消費税 10%', yen(q.tax)); sum('合計', yen(q.total));
      if (q.lines.some((l) => l.amount == null)) pb.append(el('p', 'pnote', '単価の入っていない行は合計に入っていません。「設定」で入れてください。'));
      pb.append(el('p', 'pnote', `㎡単価をm単価にするときは×0.9(幅0.9mぶん)。量産 ${st.settings.price.mass}円/㎡ ≒ ${Math.round(st.settings.price.mass * 0.9)}円/m。`));
    }
    pb.append(copyBtn('見積をコピー', [...q.lines.map((l) => `${l.name}\t${l.qty}\t${l.unit}\t${l.price ?? ''}\t${l.amount == null ? '' : Math.round(l.amount)}`), `合計\t\t\t\t${Math.round(q.total)}`].join('\n')));
  }
  if (tab === 'check') {
    const ul = el('ul', 'checks');
    for (const c of checks(st)) { const li = el('li'); li.append(el('span', `mk${c.ng ? ' ng' : c.ok ? ' ok' : ''}`, c.ng ? '!' : c.ok ? '✓' : 'i'), el('span', null, c.t)); ul.append(li); }
    pb.append(el('h3', null, '自動チェック'), ul);
    const ul2 = el('ul', 'checks');
    MANUAL.forEach((t, i) => { const li = el('li'); const lb = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.id = `mc${i}`; cb.checked = !!st.checks[i]; cb.onchange = () => { st.checks[i] = cb.checked; save(); }; lb.append(cb, el('span', null, t)); li.append(lb); ul2.append(li); });
    pb.append(el('h3', null, '図面を見て確かめること'), ul2);
  }
  if (tab === 'settings') { renderAi(pb); renderSettings(pb); }
}

function renderAi(pb) {
  const a = ai(), p = PROVIDERS[a.provider];
  pb.append(el('h3', null, 'AI(無料の API)'));
  const seg = el('div', 'seg');
  for (const [id, v] of Object.entries(PROVIDERS)) {
    const lb = el('label'); const i = el('input'); i.type = 'radio'; i.name = 'prov'; i.id = `prov-${id}`; i.checked = a.provider === id;
    i.onchange = () => { a.provider = id; save(); render(); renderPanel(); };
    lb.append(i, document.createTextNode(`${v.short}${a.keys[id] ? ' ・キーあり' : ''}`)); seg.append(lb);
  }
  pb.append(seg);
  const how = el('p', 'pnote'); const link = el('a', null, p.keyHint); link.href = p.keyUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
  how.append(link, document.createTextNode(`。${p.note}`)); pb.append(how);

  const f = el('div', 'form');
  const kl = el('label', 'fld wide'); kl.htmlFor = 'apikey';
  const kt = el('span', null, 'API キー'); kt.append(el('small', null, 'この端末のブラウザにだけ保存し、選んだ会社にだけ送ります'));
  const row = el('div', 'keyrow'); const ki = el('input'); ki.id = 'apikey'; ki.type = 'password'; ki.autocomplete = 'off'; ki.spellcheck = false;
  ki.placeholder = a.keys[a.provider] ? '保存済み(入れなおすときは貼る)' : 'ここに貼る';
  const kb = el('button', null, a.keys[a.provider] ? '消す' : '入れる'); kb.type = 'button';
  const status = el('p', 'pnote');
  kb.onclick = async () => {
    if (a.keys[a.provider] && !ki.value.trim()) { delete a.keys[a.provider]; delete a.models[a.provider]; delete a.lists[a.provider]; save(); render(); renderPanel(); return; }
    const key = ki.value.trim(); if (!key) return;
    status.textContent = 'キーを確かめています…';
    try {
      const list = await listModels(a.provider, key);
      a.keys[a.provider] = key; a.lists[a.provider] = list;
      if (!list.includes(a.models[a.provider])) a.models[a.provider] = list[0] || '';
      save(); render(); renderPanel();
    } catch (e) { status.textContent = e.message || 'キーを確かめられませんでした。'; }
  };
  ki.addEventListener('input', () => { kb.textContent = ki.value.trim() || !a.keys[a.provider] ? '入れる' : '消す'; });
  row.append(ki, kb); kl.append(kt, row); f.append(kl);

  if (a.keys[a.provider]) {
    const ml = el('label', 'fld wide'); ml.htmlFor = 'model';
    const mt = el('span', null, 'モデル'); mt.append(el('small', null, '道具(ツール)を使えるモデルを選んでください。図面の写真を読むには、画像を読めるモデルが必要です'));
    const mrow = el('div', 'keyrow'); const sel = el('select'); sel.id = 'model';
    const list = a.lists[a.provider] || [];
    if (!list.length) { const o = el('option', null, '一覧を読んでください'); o.value = ''; sel.append(o); }
    for (const id of list) { const o = el('option', null, id); o.value = id; o.selected = id === a.models[a.provider]; sel.append(o); }
    sel.onchange = () => { a.models[a.provider] = sel.value; save(); render(); };
    const rb = el('button', null, '一覧を読む'); rb.type = 'button';
    rb.onclick = async () => { status.textContent = '読んでいます…'; try { a.lists[a.provider] = await listModels(a.provider, a.keys[a.provider]); save(); renderPanel(); } catch (e) { status.textContent = e.message; } };
    mrow.append(sel, rb); ml.append(mt, mrow); f.append(ml);
    if (aiReady()) status.append(el('span', 'ok', '使えます。'), document.createTextNode(' 会話を送ると、この会社の API に直接送ります。'));
  }
  pb.append(f, status);
  pb.append(el('p', 'pnote', '無料枠には1日・1分あたりの回数の上限があります。お客さんの名前や住所は、なるべく送らないでください。'));
}

function renderSettings(pb) {
  const s = st.settings, p = s.price;
  const seg = (name, opts, cur, on) => { const d = el('div', 'seg'); for (const [v, t] of opts) { const lb = el('label'); const i = el('input'); i.type = 'radio'; i.name = name; i.id = `${name}-${v}`; i.checked = cur === v; i.onchange = () => { on(v); save(); }; lb.append(i, document.createTextNode(t)); d.append(lb); } return d; };
  const fld = (id, label, sub, val, on) => { const d = el('label', 'fld'); d.htmlFor = id; const a = el('span', null, label); if (sub) a.append(el('small', null, sub)); const i = el('input'); i.id = id; i.type = 'number'; i.inputMode = 'decimal'; i.value = val == null ? '' : val; i.placeholder = '未入力'; i.onchange = () => { on(i.value === '' ? null : Math.max(0, Number(i.value))); save(); }; d.append(a, i); return d; };
  pb.append(el('h3', null, '窓・ドアの引き方(拾い出し表)'), seg('deduct', Object.entries(DEDUCT), s.deduct, (v) => { s.deduct = v; }));
  pb.append(el('h3', null, 'この現場の工事'), seg('reform', [['new', '新築'], ['reform', '張替え(撤去あり)']], st.site.reform ? 'reform' : 'new', (v) => { st.site.reform = v === 'reform'; }));
  const f1 = el('div', 'form');
  const ms = el('label', 'fld'); ms.htmlFor = 'mat'; ms.append(el('span', null, 'クロスの材料')); const sel = el('select'); sel.id = 'mat';
  for (const m of MATERIALS) { const o = el('option', null, m.name); o.value = m.id; o.selected = m.id === s.materialId; sel.append(o); }
  sel.onchange = () => { s.materialId = sel.value; save(); }; ms.append(sel);
  f1.append(ms, fld('spare', 'クロスの割増 %', '発注のところで1回だけ', s.spare, (v) => { s.spare = v ?? 0; }), fld('spareO', '床材・巾木の割増 %', '', s.spareOther, (v) => { s.spareOther = v ?? 0; }), fld('rep', '柄のリピート mm', '無地は0', s.repeatMm, (v) => { s.repeatMm = v ?? 0; }));
  pb.append(el('h3', null, '発注'), f1);
  pb.append(el('h3', null, '見積の形'), seg('mode', [['zaiko', '材工共(お客さん・元請け向け)'], ['temauke', '手間請け(材料支給)']], s.mode, (v) => { s.mode = v; }));
  const f2 = el('div', 'form');
  f2.append(fld('pm', 'クロス 量産 円/㎡', '材工共の目安 800〜1,200', p.mass, (v) => { p.mass = v; }), fld('ph', 'クロス 1000番 円/㎡', '目安 1,000〜1,600', p.high, (v) => { p.high = v; }),
    fld('pcf', 'クッションフロア 円/㎡', '目安 2,000〜4,000', p.cf, (v) => { p.cf = v; }), fld('pt', 'フロアタイル 円/㎡', '', p.tile, (v) => { p.tile = v; }), fld('pc', 'タイルカーペット 円/㎡', '', p.carpet, (v) => { p.carpet = v; }),
    fld('phb', '巾木 円/m', '', p.haba, (v) => { p.haba = v; }), fld('pmw', '廻り縁 円/m', '', p.mawari, (v) => { p.mawari = v; }), fld('prm', '既存撤去・処分 円/㎡', '張替えのとき', p.remove, (v) => { p.remove = v; }),
    fld('pba', '下地調整(パテ) 円/㎡', '', p.base, (v) => { p.base = v; }), fld('pyo', '養生・清掃 円(一式)', '', p.yojo, (v) => { p.yojo = v; }), fld('pmi', '諸経費 %', '', p.misc, (v) => { p.misc = v; }));
  pb.append(el('h3', null, '単価(材工共)'), f2);
  const f3 = el('div', 'form');
  f3.append(fld('tm', '手間 量産 円/㎡', '目安 350〜450', p.tmMass, (v) => { p.tmMass = v; }), fld('th', '手間 1000番 円/㎡', '目安 400〜550', p.tmHigh, (v) => { p.tmHigh = v; }), fld('pd', '1日に張れる量 ㎡', '下地・間取りで大きく変わる', p.perDay, (v) => { p.perDay = v; }));
  pb.append(el('h3', null, '単価(手間請け)'), f3);
  pb.append(el('p', 'pnote', '単価と設定はすべての現場で共通です。目安は2026年の公開記事の幅なので、自分の単価に置きかえてください。'));
}

/* ===== 入力まわり ===== */
function renderTray() {
  const tray = $('tray'); tray.replaceChildren();
  pending.forEach((p, i) => { const f = el('figure'); const img = el('img'); img.src = p.url; img.alt = '添える写真'; const x = el('button', null, '×'); x.type = 'button'; x.setAttribute('aria-label', 'この写真を外す'); x.onclick = () => { URL.revokeObjectURL(p.url); pending.splice(i, 1); renderTray(); syncSend(); }; f.append(img, x); tray.append(f); });
}
function syncSend() {
  const g = $('go'), on = !!busy;
  g.classList.toggle('stop', on); g.setAttribute('aria-label', on ? '止める' : '送る');
  g.replaceChildren(svg(on ? '<rect x="7" y="7" width="10" height="10" rx="2"/>' : '<path d="M12 19V5M6 11l6-6 6 6"/>'));
  g.disabled = !on && !$('msg').value.trim() && !pending.length;
}
function grow() { const t = $('msg'); t.style.height = 'auto'; t.style.height = `${Math.min(200, t.scrollHeight)}px`; }
$('msg').addEventListener('input', () => { grow(); syncSend(); });
$('msg').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); send($('msg').value); } });
$('form').addEventListener('submit', (e) => { e.preventDefault(); if (busy) busy.abort(); else send($('msg').value); });
$('pic').addEventListener('change', (e) => { for (const f of [...e.target.files]) if (f.type.startsWith('image/') && pending.length < 4) pending.push({ file: f, url: URL.createObjectURL(f) }); e.target.value = ''; renderTray(); syncSend(); $('msg').focus(); });
$('docsBtn').onclick = () => openPanel('takeoff');
$('closePanel').onclick = closePanel;
document.querySelectorAll('[data-doc]').forEach((b) => { b.onclick = () => openPanel(b.dataset.doc); });
const wide = () => matchMedia('(min-width:900px)').matches;
function closeDrawer() { if (!$('app').classList.contains('drawer')) return; $('app').classList.remove('drawer'); overlayClosed(); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('panel').hidden) closePanel(); else closeDrawer(); } });
$('showSide').onclick = () => { if (wide()) $('app').classList.toggle('hideSide'); else { $('app').classList.add('drawer'); overlayOpened(); } };
$('hideSide').onclick = () => { if (wide()) $('app').classList.add('hideSide'); else closeDrawer(); };
$('scrim').onclick = closeDrawer;
$('newSite').onclick = () => {
  if (busy) return;
  if (!st.messages.length && !st.rooms.length) { closeDrawer(); $('msg').focus(); return; }
  st = newSite(); store.sites.push(st); store.cur = st.id; bind(); save(); $('panel').hidden = true; closeDrawer(); overlayClosed(); render();
};
$('delSite').onclick = () => { if (busy) return; $('confirmText').textContent = `「${$('title').textContent}」の会話と拾い出しを消しますか。`; $('confirm').hidden = false; overlayOpened(); };
$('cancelC').onclick = () => { $('confirm').hidden = true; overlayClosed(); };
$('okC').onclick = () => {
  store.sites = store.sites.filter((x) => x !== st);
  st = [...store.sites].sort((a, b) => b.updated - a.updated)[0] || newSite();
  if (!store.sites.includes(st)) store.sites.push(st);
  store.cur = st.id; bind(); save(); $('confirm').hidden = true; $('panel').hidden = true; overlayClosed(); render();
};

/* 声で入力(Android の Chrome などで使える端末だけ) */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const mic = $('mic'); mic.hidden = false; let rec = null, base = '';
  mic.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = 'ja-JP'; rec.interimResults = true; base = $('msg').value;
    rec.onresult = (e) => { let t = ''; for (const r of e.results) t += r[0].transcript; $('msg').value = base + t; grow(); syncSend(); };
    rec.onend = () => { rec = null; mic.classList.remove('on'); mic.setAttribute('aria-label', '声で入力'); };
    rec.onerror = () => { if (rec) rec.stop(); };
    mic.classList.add('on'); mic.setAttribute('aria-label', '声の入力を止める'); rec.start();
  };
}

/* ===== ホーム画面に追加(Android の Chrome などが、入れられると知らせたときだけ出す) ===== */
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('installBtn').hidden = false; render(); });
window.addEventListener('appinstalled', () => { installEvent = null; $('installBtn').hidden = true; render(); });
async function install() {
  if (!installEvent) return;
  const e = installEvent; installEvent = null;
  try { await e.prompt(); await e.userChoice; } catch { /* 出せなかったときは何もしない */ }
  $('installBtn').hidden = true; render();
}
$('installBtn').onclick = () => { closeDrawer(); install(); };

/* ===== 起動 ===== */
// 圏外でも開けるように、更新が届くように(sw.js の中身は画面ネット優先・OCR 一式キャッシュ優先)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* 無くても動く */ });
}
if (wide() && !store.sites.some((x) => x !== st)) $('app').classList.add('hideSide');
render(); syncSend();
