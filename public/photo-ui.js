/**
 * 「撮るだけ」の画面。
 *
 * 写真を撮る → 寸法を読む → クロスの m 数が出る。使う人に登録や設定は求めない。
 *
 * 数字は端末の中の OCR で読む。写真はどこにも送らない。圏外でも動く。
 * 数量は必ず takeoff.js が計算する。
 */
import { MATERIALS } from './engine.js';
import { cuts, order, settings0, takeoff } from './takeoff.js';
import { cleanCode, cm, cmToMm, codeKey, makeRoom, missing, repeatText, roomFromNumbers, shareText, uniqueName } from './reading.js';
import { toMm } from './ocr-parse.js';
import { parseLabel } from './label-parse.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

/* ===== 保存(この端末の中だけ) ===== */
const KEY = 'kurosu-photo.v1';
const KEEP = 20;
let store = { jobs: [], settings: { materialId: 'w920', spare: 5 }, codes: [] };   // codes: 前に入れた品番と柄の寸法。新しい順
try {
  const s = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (s && Array.isArray(s.jobs)) store = { ...store, ...s, settings: { ...store.settings, ...s.settings }, codes: Array.isArray(s.codes) ? s.codes : [] };
} catch { /* 読めなくても、まっさらで動く */ }
// 前の版で貼った API キーが残っていれば、キーだけ消しておく
try {
  const old = JSON.parse(localStorage.getItem('kurosu-agent.v1') || 'null');
  if (old && old.ai) { delete old.ai; localStorage.setItem('kurosu-agent.v1', JSON.stringify(old)); }
} catch { /* 読めない端末では、何も残っていない */ }
function save() {
  store.jobs = store.jobs.sort((a, b) => b.ts - a.ts).slice(0, KEEP);
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {
    store.jobs.forEach((j, i) => { if (i) j.pic = ''; });   // いっぱいなら、古い写真から手放す
    try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* 保存できなくても、いまの計算は続けられる */ }
  }
}

/* ===== 画面の行き来。Android の「戻る」で前の画面に戻る ===== */
let screenNow = 'home';
let job = null;          // { id, ts, rooms, pic, pattern }
let fullPic = '';        // 今回撮った写真(大きいまま。保存はしない)
let failText = '';
let openDialog = null;

function show(name) {
  screenNow = name;
  for (const s of ['home', 'read', 'result']) $(`s-${s}`).hidden = s !== name;
  $('back').hidden = name !== 'result';
  window.scrollTo(0, 0);
  if (name === 'home') renderHome();
  if (name === 'result') renderResult();
}
function go(name) {
  if (name === 'result' && !(history.state && history.state.s === 'result')) history.pushState({ s: 'result' }, '');
  show(name);
}
function goHome() { if (history.state && history.state.s) history.back(); else show('home'); }
function openDlg(d) { openDialog = d; history.pushState({ ...(history.state || {}), dlg: 1 }, ''); d.showModal(); }
function closeDlg() { if (openDialog) history.back(); }
document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('cancel', (e) => { e.preventDefault(); closeDlg(); });
  // Android では、戻るの操作でブラウザがじかに閉じることがある。積んだ履歴を戻しておく
  d.addEventListener('close', () => { if (openDialog === d) history.back(); });
});
let afterClose = null;
window.addEventListener('popstate', () => {
  if (openDialog) {
    const d = openDialog; openDialog = null; d.close();
    const f = afterClose; afterClose = null; if (f) f();
    return;
  }
  if (screenNow === 'read') {
    stopReading();
    if (job) history.pushState({ s: 'result' }, '');   // 2枚目を読んでいたときは、1枚目の結果に戻る
    show(job ? 'result' : 'home'); return;
  }
  job = null; failText = ''; show('home');
});
$('back').onclick = goHome;

/* ===== 最初の画面 ===== */
const stateOf = (rooms, pattern) => ({ site: { name: '', reform: false }, rooms, settings: { ...settings0(), ...store.settings, pattern } });
/** groups は、柄ものが先頭。天井に別のクロスを張るときだけ 2 つになる */
function total(rooms, pattern) {
  const ok = rooms.filter((r) => !missing(r).length);
  const groups = order(stateOf(ok, pattern)).list.filter((g) => g.conv === 'cloth')
    .map((g, i) => ({ name: pattern && !i ? pattern.code : '天井の無地', pattern: !!pattern && !i, m: g.qty, rolls: g.rolls }));
  return { groups, m: groups.reduce((a, g) => a + g.m, 0), rolls: groups.reduce((a, g) => a + g.rolls, 0) };
}
function renderHome() {
  $('title').textContent = 'クロス計算';
  $('install').hidden = !installEvent;
  const ul = $('past'); ul.replaceChildren();
  const jobs = store.jobs.filter((j) => j.rooms.length);
  $('pastBox').hidden = !jobs.length;
  for (const j of jobs) {
    const b = el('button'); b.type = 'button';
    const n = el('span', 'n', j.rooms.map((r) => r.name).join('、'));
    n.append(el('small', null, new Date(j.ts).toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' })));
    b.append(n, el('span', 'q', `${total(j.rooms, j.pattern).groups.map((g) => g.m).join(' + ') || 0} m`));
    b.onclick = () => { job = j; fullPic = ''; failText = ''; go('result'); };
    const li = el('li'); li.append(b); ul.append(li);
  }
}

/* ===== 写真を読む ===== */
let reading = null;      // AbortController
function stopReading() { if (reading) { reading.abort(); reading = null; } }

/** 大きな写真を縮めて JPEG にする。スマホの回転の情報もここで反映される */
async function shrink(file, max, quality) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    return { dataUrl: c.toDataURL('image/jpeg', quality), width: c.width, height: c.height };
  } finally { URL.revokeObjectURL(url); }
}

/** 端末の中で読む。部屋を1つに決められなければ rooms は空 */
async function readOnDevice(file, signal) {
  const pic = await shrink(file, 2400, 0.92);
  const { readNumbers } = await import('./ocr.js');
  const nums = await readNumbers([pic], (_, p) => { if (!signal.aborted) $('readBar').value = Math.max(0.03, p || 0); });
  const room = roomFromNumbers(nums);
  return { rooms: room ? [room] : [], tooMany: !room && nums.some((n) => n.mm > 8000) };
}

async function readPhoto(file) {
  const redo = retake; retake = false;
  stopReading();
  const ctl = new AbortController(); reading = ctl;
  const { signal } = ctl;
  let view;
  try { view = await shrink(file, 1600, 0.8); } catch { reading = null; fail('この写真は開けませんでした。'); return; }
  $('readPic').src = view.dataUrl;
  $('readBar').removeAttribute('value'); $('readMsg').textContent = '寸法を読んでいます';
  $('title').textContent = 'クロス計算';
  if (!(history.state && history.state.s)) history.pushState({ s: 'result' }, '');
  show('read'); $('back').hidden = true;

  let out;
  try { out = await readOnDevice(file, signal); } catch { out = { rooms: [] }; }
  if (signal.aborted) return;
  reading = null;

  if (!out.rooms.length) {
    fail(out.tooMany ? '部屋がいくつも写っています。1部屋ずつ、近づけて撮ってください。' : '寸法の数字が読めませんでした。明るいところで、近づけて撮ってください。');
    return;
  }
  if (!job) { job = { id: Date.now().toString(36), ts: Date.now(), rooms: [], pic: '' }; store.jobs.push(job); }
  // 撮りなおしたときは、読めてから、前の写真のぶんと入れかえる(読めなければ前の結果が残る)
  if (redo) job.rooms = job.rooms.filter((r) => r.shot !== job.shot);
  job.shot = (job.shot || 0) + 1;
  const taken = new Set(job.rooms.map((r) => r.name));
  for (const r of out.rooms) { r.shot = job.shot; r.name = uniqueName(r.name, taken); taken.add(r.name); job.rooms.push(r); }
  fullPic = view.dataUrl; failText = '';
  try { job.pic = (await shrink(file, 900, 0.6)).dataUrl; } catch { /* 写真なしでも結果は出せる */ }
  save(); show('result');
}
function fail(text) { failText = text; if (!(history.state && history.state.s)) history.pushState({ s: 'result' }, ''); show('result'); }

let retake = false;
function pick(input) { input.value = ''; input.click(); }
for (const id of ['camera', 'file']) $(id).addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readPhoto(f); });
$('shoot').onclick = () => { job = null; retake = false; pick($('camera')); };
$('album').onclick = () => { job = null; retake = false; pick($('file')); };
$('typeIn').onclick = () => { job = null; editRoom(null); };
$('cancel').onclick = () => { stopReading(); if (job) show('result'); else goHome(); };
$('failShoot').onclick = () => { retake = false; pick($('camera')); };
$('failType').onclick = () => editRoom(null);
$('more').onclick = () => { retake = false; pick($('camera')); };
$('again').onclick = () => { retake = true; pick($('camera')); };
$('addRoom').onclick = () => editRoom(null);

/* ===== 結果 ===== */
const mm = (n) => (n ? n.toLocaleString('ja-JP') : '—');
function roomNums(r) {
  if (r.wallOnly) return [['幅', r.perimeterMm, 'fW'], ['高さ', r.chMm, 'fH']];
  return [['幅', r.wMm, 'fW'], ['奥行', r.dMm, 'fD'], ['天井高', r.chMm, 'fH']];
}
function renderResult() {
  $('title').textContent = '計算の結果';
  $('fail').hidden = !failText; $('failMsg').textContent = failText;
  const rooms = job ? job.rooms : [];
  $('done').hidden = !rooms.length;
  if (!rooms.length) return;

  const lacks = rooms.filter((r) => missing(r).length);
  const pt = job.pattern; const t = total(rooms, pt); const main = t.groups[0] || { m: 0, rolls: 0 }; const mat = MATERIALS.find((m) => m.id === store.settings.materialId) || MATERIALS[0];
  const none = lacks.length === rooms.length;
  $('hero').classList.toggle('lack', none);
  $('hero').querySelector('.big span').hidden = none;
  $('meters').textContent = none ? '寸法が足りません' : String(main.m);
  $('what').textContent = pt ? `柄 ${pt.code}` : 'いるクロス';
  $('rolls').hidden = none;
  $('rolls').textContent = `${mat.rollLenMm / 1000}m巻なら ${main.rolls}本${lacks.length ? `(${lacks.map((r) => r.name).join('、')}は入っていません)` : ''}`;
  const more = t.groups[1];
  $('other').hidden = none || !more;
  if (more) $('other').textContent = `ほかに天井の無地 ${more.m}m(${more.rolls}本)`;
  renderPattern(rooms.filter((r) => !missing(r).length), pt, main.m);
  $('mat').textContent = `${mat.name.split(' /')[0]}・予備${store.settings.spare}%込み`;

  const read = rooms.some((r) => !r.typed);
  $('check').hidden = !read;
  $('check').textContent = '図面と同じ数字か、見てください';
  $('photo').hidden = !(fullPic || job.pic);
  if (fullPic || job.pic) $('pic').src = fullPic || job.pic;

  const ul = $('rooms'); ul.replaceChildren();
  const st = stateOf(rooms, pt); const rows = takeoff(st).rows;
  let at = 0;
  for (const r of rooms) {
    const lack = missing(r);
    const b = el('button'); b.type = 'button';
    const top = el('div', 'top'); top.append(el('span', 'name', r.count > 1 ? `${r.name} ×${r.count}` : r.name), el('span', 'edit', '直す'));
    const nums = el('div', 'nums');
    for (const [k, v, field] of roomNums(r)) {
      const d = el('div', lack.includes(k) ? 'bad' : null); d.dataset.field = field;
      d.append(el('small', null, k), el('b', null, typeof v === 'number' ? mm(v) : v)); nums.append(d);
    }
    b.append(top, nums);
    if (lack.length) b.append(el('p', 'warn', `${lack.join('と')}を入れてください`));
    if (r.chAssumed && !lack.includes('天井高')) b.append(el('p', 'warn', '天井高は書いてなかったので、2,400にしました'));
    // takeoff の行は部屋の順に並ぶ(壁は必ず1行、天井は張るときだけ)
    const wallRow = rows[at++]; const ceilRow = rows[at] && rows[at].part === '天井' ? rows[at++] : null;
    if (!lack.length) b.append(el('p', 'area', `壁 ${wallRow.qty}㎡${ceilRow ? `  天井 ${ceilRow.qty}㎡` : ''}`));
    if (!lack.length && pt) { const c = cuts(st, r); b.append(el('p', 'area', `壁は ${(c.cutMm / 1000).toFixed(2)}m を ${c.drops}枚`)); }
    b.onclick = (e) => { const d = e.target.closest('[data-field]'); editRoom(r, d && d.dataset.field); };   // 押した数字の欄が開く
    const li = el('li'); li.append(b); ul.append(li);
  }
  $('share').disabled = none;
}

/* ===== 部屋を直す・足す ===== */
let editing = null;
for (let i = 1; i <= 30; i++) { const o = el('option', null, String(i)); o.value = String(i); $('fN').append(o); }
const kindNow = () => $('roomForm').elements.kind.value;
function syncKind() {
  const wall = kindNow() === 'wall';
  document.querySelectorAll('.roomOnly').forEach((n) => { n.hidden = wall; });
  $('fHLabel').textContent = wall ? '高さ' : '天井高';
}
$('roomForm').querySelectorAll('[name=kind]').forEach((n) => { n.onchange = syncKind; });
function editRoom(r, field) {
  editing = r;
  $('roomDlgTitle').textContent = r ? '寸法を直す' : '寸法を入れる';
  $('roomForm').elements.kind.value = r && r.wallOnly ? 'wall' : 'room'; syncKind();
  $('fName').value = r ? r.name : uniqueName('部屋', new Set(job ? job.rooms.map((x) => x.name) : []));
  $('fW').value = r ? ((r.wallOnly ? r.perimeterMm : r.wMm) || '') : '';
  $('fD').value = r ? (r.dMm || '') : '';
  $('fH').value = r ? (r.chMm || '') : '2400';
  $('fN').value = String(Math.min(30, (r && r.count) || 1));
  $('fC').checked = r ? r.ceiling.on !== false || r.wallOnly : true;
  $('roomDel').hidden = !r; $('roomErr').hidden = true;
  for (const id of ['fW', 'fD', 'fH']) $(id).classList.remove('bad');
  // 数字を押したときは、その1つだけを大きく出す。写真と見くらべながら直せる
  const one = !!(r && field);
  $('roomDlg').classList.toggle('one', one);
  document.querySelectorAll('.f').forEach((n) => n.classList.toggle('target', n.htmlFor === field));
  $('dlgPic').hidden = !one || !(fullPic || (job && job.pic));
  if (!$('dlgPic').hidden) $('dlgPic').src = fullPic || job.pic;
  if (one) $('roomDlgTitle').textContent = `${r.name}の${{ fW: '幅', fD: '奥行', fH: $('fHLabel').textContent }[field]}`;
  openDlg($('roomDlg'));
  const lack = r ? missing(r) : ['幅'];
  const first = (one && field) || (lack.includes('幅') ? 'fW' : lack.includes('奥行') ? 'fD' : lack.length ? 'fH' : null);
  if (first) $(first).focus(); else $('roomDlg').focus();
}
// 数字の欄は、開いたら全部選んでおく。消さずにそのまま打てる
for (const id of ['fW', 'fD', 'fH']) {
  let fresh = false;
  $(id).addEventListener('focus', (e) => { fresh = true; e.target.select(); });
  $(id).addEventListener('click', (e) => { if (fresh) e.target.select(); fresh = false; });   // 押した場所にカーソルが移って、選んだのが外れるため
}
// キーボードの「次へ」は次の欄へ。最後の欄で決定
$('roomForm').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input[type=text]')) return;
  if (e.target.id === 'fName' || $('roomDlg').classList.contains('one')) return;
  const list = ['fW', 'fD', 'fH'].filter((id) => !$(id).closest('.f').hidden);
  const next = list[list.indexOf(e.target.id) + 1];
  if (next) { e.preventDefault(); $(next).focus(); }
});
/** 全角・カンマ・「3.64」(m)を mm にする */
const readField = (id) => toMm($(id).value.normalize('NFKC')) || 0;
$('roomForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const wall = kindNow() === 'wall';
  const v = { w: readField('fW'), d: wall ? 0 : readField('fD'), h: readField('fH') };
  const bad = [];
  if (v.w < 300) bad.push(['fW', '幅']);
  if (!wall && v.d < 300) bad.push(['fD', '奥行']);
  if (v.h < 1500 || v.h > 8000) bad.push(['fH', wall ? '高さ' : '天井高']);
  for (const id of ['fW', 'fD', 'fH']) $(id).classList.toggle('bad', bad.some(([x]) => x === id));
  if (bad.length) {
    // 1つだけ直しているときに、ほかの数字が足りないなら、全部の欄を出して続きを入れてもらう
    if ($('roomDlg').classList.contains('one') && !bad.some(([x]) => $(x).closest('.f').classList.contains('target'))) {
      $('roomDlg').classList.remove('one'); $('dlgPic').hidden = true; $('roomDlgTitle').textContent = '残りの寸法';
    }
    const empty = bad.every(([x]) => !$(x).value.trim());
    $('roomErr').textContent = `${bad.map(([, t]) => t).join('と')}${empty ? 'を入れてください' : 'の数字を確かめてください(単位は mm)'}`;
    $('roomErr').hidden = false; $(bad[0][0]).focus(); return;
  }
  const next = makeRoom({
    wallOnly: wall, name: $('fName').value.trim() || (wall ? '壁' : '部屋'), wMm: v.w, dMm: v.d, chMm: v.h,
    count: Number($('fN').value), ceiling: $('fC').checked,
  });
  next.typed = true; if (editing && editing.shot) next.shot = editing.shot;
  const target = editing;
  afterClose = () => {
    if (!job) { job = { id: Date.now().toString(36), ts: Date.now(), rooms: [], pic: '' }; store.jobs.push(job); fullPic = ''; }
    const i = target ? job.rooms.indexOf(target) : -1;
    if (i >= 0) job.rooms[i] = next; else job.rooms.push(next);
    failText = ''; save();
    if (screenNow === 'result') renderResult(); else go('result');
  };
  closeDlg();
});
$('roomCancel').onclick = closeDlg;
$('roomDel').onclick = () => {
  const target = editing;
  afterClose = () => {
    $('delText').textContent = `「${target.name}」を消しますか`;
    $('delYes').onclick = () => {
      afterClose = () => {
        job.rooms = job.rooms.filter((r) => r !== target);
        if (!job.rooms.length) { store.jobs = store.jobs.filter((j) => j !== job); save(); goHome(); return; }
        save(); renderResult();
      };
      closeDlg();
    };
    openDlg($('delDlg'));
  };
  closeDlg();
};
$('delNo').onclick = closeDlg;

/* ===== 材料 ===== */
for (const m of MATERIALS) {
  const lb = el('label'); const i = el('input'); i.type = 'radio'; i.name = 'mat'; i.value = m.id;
  i.onchange = () => { store.settings.materialId = m.id; save(); renderResult(); };
  lb.append(i, el('span', null, m.name.replace(' / ', '・'))); $('matList').append(lb);
}
for (const v of [0, 3, 5, 7, 10, 15, 20]) { const o = el('option', null, String(v)); o.value = String(v); $('spare').append(o); }
$('spare').onchange = () => { store.settings.spare = Number($('spare').value); save(); renderResult(); };
$('mat').onclick = () => {
  document.querySelectorAll('[name=mat]').forEach((n) => { n.checked = n.value === store.settings.materialId; });
  $('spare').value = String(store.settings.spare);
  openDlg($('matDlg'));
};
$('matOk').onclick = closeDlg;

/* ===== 柄ものの品番 =====
 * メーカーのサイトは中身の転載を断っているので、寸法の表は持たない。見本帳か公式ページの数字を1度だけ入れてもらい、
 * 次からは品番だけで出す。覚えるのはこの端末の中だけ */
const KEEP_CODES = 200;
const SITES = {
  lkS: (c) => `https://www.sangetsu.co.jp/product/detail/${encodeURIComponent(c)}/`,
  lkC: (c) => `https://sincol-group.jp/products/search/detail/${encodeURIComponent(c)}`,
};
/** 結果の下に出す、柄合わせの説明。無地で張ったときとの差は、同じ部屋で計算しなおして出す */
function renderPattern(rooms, p, m) {
  $('pat').textContent = p ? `柄リピート ${repeatText(p)}` : '柄ものは品番を入れる';
  const note = $('patNote'); note.hidden = !p || !rooms.length;
  if (note.hidden) return;
  const flat = total(rooms, { ...p, tateMm: 0, yokoMm: 0, step: false }).groups[0].m;
  const c = cuts(stateOf(rooms, p), rooms[0]);
  note.textContent = [m > flat ? `柄合わせで ${m - flat}m 多くなっています。` : '柄合わせで増える分はありません。',
    c.narrow ? `ヨコの柄が幅に合わないので、1枚で ${cm(c.widthMm)}cm ずつ進みます。` : ''].join('');
}
const findCode = (s) => { const k = codeKey(s); return k ? store.codes.find((x) => codeKey(x.code) === k) : null; };
let filled = '';   // 覚えていた寸法を入れた品番。品番を打ちなおしたら、入れた寸法は消す
function syncCode() {
  const code = cleanCode($('pC').value); const known = findCode(code);
  if (known && filled !== known.code) {
    $('pV').value = known.tateMm ? cm(known.tateMm) : ''; $('pH').value = known.yokoMm ? cm(known.yokoMm) : ''; $('pS').checked = !!known.step;
    filled = known.code;
  } else if (!known && filled) { $('pV').value = ''; $('pH').value = ''; $('pS').checked = false; filled = ''; }
  const link = !known && /^[A-Z0-9-]{4,}$/.test(code) && /\d/.test(code);
  $('patSay').textContent = labelSay || (known ? '前に入れた寸法が入っています。' : `見本帳の「リピート」を入れてください。${link ? 'メーカーのページでも見られます。' : ''}`);
  $('patLinks').hidden = !link || !!($('pV').value && $('pH').value && labelSay);
  if (link) for (const id of Object.keys(SITES)) $(id).href = SITES[id](code);
}
$('pC').addEventListener('input', () => { labelSay = ''; syncCode(); });
$('patForm').addEventListener('input', (e) => { $('patErr').hidden = true; e.target.classList.remove('bad'); });
/* 見本帳のラベルを撮って、品番とリピートを入れる。読むのは端末の中。決めるのは人(決定を押すまで計算には使わない) */
let labelSay = ''; let labelRun = 0;
$('patShoot').onclick = () => pick($('labelCam'));
$('labelCam').addEventListener('change', async (e) => {
  const file = e.target.files[0]; if (!file) return;
  const run = ++labelRun; const gone = () => run !== labelRun || openDialog !== $('patDlg');
  labelSay = ''; $('patErr').hidden = true; $('patRead').hidden = false; $('patShoot').disabled = true; $('patOk').disabled = true;
  let got = null;
  try {
    const pic = await shrink(file, 2000, 0.9); if (gone()) return;
    $('patPic').src = pic.dataUrl; $('patPic').hidden = false;
    const { readLabelTexts } = await import('./ocr.js');
    got = parseLabel(await readLabelTexts(pic));
  } catch { /* 開けない写真・圏外で一式が無いときは、下で手で入れてもらう */ }
  if (gone()) return;
  labelIdle();
  const hit = got && (got.code || got.tateMm || got.yokoMm);
  if (hit) {
    if (got.code) $('pC').value = got.code;
    for (const id of ['pV', 'pH']) $(id).value = '';
    $('pS').checked = false; filled = ''; syncCode();   // 前に入れた品番なら、覚えている寸法が先に入る
    if (got.tateMm) $('pV').value = cm(got.tateMm);
    if (got.yokoMm) $('pH').value = cm(got.yokoMm);
    if (got.step) $('pS').checked = true;
  }
  const lack = [['pC', '品番'], ['pV', 'タテ'], ['pH', 'ヨコ']].filter(([id]) => !$(id).value);
  labelSay = !hit ? '読めませんでした。近づけて撮るか、数字を入れてください。'
    : lack.length ? `${lack.map(([, t]) => t).join('と')}が読めませんでした。入れてください。` : '見本帳と同じか、見てください。';
  syncCode();
  $('patDlg').scrollTop = 0;
});
function labelIdle() { $('patRead').hidden = true; $('patShoot').disabled = false; $('patOk').disabled = false; }
function setPattern(p) {
  afterClose = () => { job.pattern = p; save(); renderResult(); window.scrollTo(0, 0); };
  closeDlg();
}
$('pat').onclick = () => {
  const p = job.pattern; const ul = $('patList'); ul.replaceChildren();
  for (const x of store.codes.slice(0, 5)) {
    const b = el('button'); b.type = 'button'; b.append(el('b', null, x.code), el('span', null, repeatText(x)));
    b.onclick = () => { remember(x); setPattern({ ...x, ceiling: !!(p && p.ceiling) }); };
    const li = el('li'); li.append(b); ul.append(li);
  }
  labelSay = ''; labelRun++; labelIdle(); $('patPic').hidden = true;
  $('patOld').hidden = !!p || !store.codes.length;
  $('patOff').hidden = !p; $('patErr').hidden = true;
  for (const id of ['pC', 'pV', 'pH']) { $(id).value = ''; $(id).classList.remove('bad'); }
  $('pS').checked = false; $('pT').checked = !!(p && p.ceiling); filled = '';
  if (p) {
    $('pC').value = p.code; $('pV').value = p.tateMm ? cm(p.tateMm) : ''; $('pH').value = p.yokoMm ? cm(p.yokoMm) : ''; $('pS').checked = p.step;
    filled = (findCode(p.code) || {}).code || '';
  }
  syncCode(); openDlg($('patDlg'));
  $('patDlg').focus();
};
function remember(x) {
  store.codes = [{ code: x.code, tateMm: x.tateMm, yokoMm: x.yokoMm, step: x.step }, ...store.codes.filter((c) => codeKey(c.code) !== codeKey(x.code))].slice(0, KEEP_CODES);
}
$('patForm').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const next = { pC: 'pV', pV: 'pH' }[e.target.id];
  if (next && !(e.target.id === 'pC' && filled)) { e.preventDefault(); $(next).focus(); }
});
$('patForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const x = { code: cleanCode($('pC').value), tateMm: cmToMm($('pV').value), yokoMm: cmToMm($('pH').value), step: $('pS').checked };
  const bad = [];
  if (!x.code) bad.push(['pC', '品番を入れてください']);
  if (Number.isNaN(x.tateMm) || Number.isNaN(x.yokoMm)) bad.push([Number.isNaN(x.tateMm) ? 'pV' : 'pH', '数字を確かめてください(単位は cm)']);
  else if (!x.tateMm) bad.push(['pV', 'タテの数字を入れてください']);
  for (const id of ['pC', 'pV', 'pH']) $(id).classList.toggle('bad', bad.some(([b]) => b === id));
  $('patErr').hidden = !bad.length;
  if (bad.length) { $('patErr').textContent = bad[0][1]; $(bad[0][0]).focus(); return; }
  remember(x);
  setPattern({ ...x, ceiling: $('pT').checked });
});
$('patCancel').onclick = closeDlg;
$('patOff').onclick = () => setPattern(undefined);

/* ===== 写真を大きく ===== */
$('zoom').onclick = $('zoom2').onclick = () => { $('bigPic').src = fullPic || job.pic; setZoom(false); openDlg($('picDlg')); };
function setZoom(on) { document.querySelector('.picscroll').classList.toggle('x2', on); $('picBig').textContent = on ? '全体を見る' : 'もっと大きく'; }
$('picBig').onclick = () => setZoom(!document.querySelector('.picscroll').classList.contains('x2'));
$('picClose').onclick = closeDlg;

/* ===== 結果を送る(LINE などを選ぶ画面を出す。無い端末ではコピー) ===== */
$('share').onclick = async () => {
  const mat = MATERIALS.find((m) => m.id === store.settings.materialId) || MATERIALS[0];
  const text = shareText(job.rooms, total(job.rooms, job.pattern), mat, store.settings.spare, job.pattern);
  const say = (t) => { $('share').textContent = t; setTimeout(() => { $('share').textContent = '結果を送る'; }, 2000); };
  if (navigator.share) { try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text); say('コピーしました'); } catch { say('送れませんでした'); }
};

/* ===== ホーム画面に追加 ===== */
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('install').hidden = false; });
window.addEventListener('appinstalled', () => { installEvent = null; $('install').hidden = true; });
$('install').onclick = async () => {
  const e = installEvent; installEvent = null; $('install').hidden = true;
  if (e) { try { await e.prompt(); } catch { /* 出せなかったときは何もしない */ } }
};

/* ===== 起動 ===== */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* 無くても動く */ });
}
if (history.state) history.replaceState(null, '');   // 読みなおしたときは最初の画面から
show('home');

/** 圏外でも読めるように、端末の中で読む一式(約 8MB)を先に入れておく。携帯の回線では勝手に落とさない */
const net = navigator.connection;
if (!(net && (net.saveData || net.type === 'cellular'))) {
  setTimeout(() => { navigator.serviceWorker?.ready.then(() => import('./ocr.js')).then((m) => m.warm()).catch(() => {}); }, 4000);
}
