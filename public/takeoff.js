/**
 * 部屋ごとの拾い出し(設計数量)・発注(所要数量)・見積・チェック。
 *
 * 内装の拾い方に合わせている:
 * ・壁は周長×天井高から開口を引く。引き方は「公共建築数量積算基準(1か所0.5㎡以下は引かない)」「全部引く」「引かない」から選ぶ
 * ・天井と床は床面積。巾木は周長から扉の幅だけ引く(窓は引かない)。廻り縁は周長
 * ・見積は設計数量、発注は割増と定尺を入れた数量。割増は発注のところで1回だけ掛ける
 *
 * どの関数も「現場」の状態 st を受け取るだけで、画面には触らない(テストと、AI のツールから呼ぶため)。
 * st = { site: {name, reform}, rooms: [...], settings: {...} }
 */
import { DEFAULTS, MATERIALS, calcCeiling, calcCove, calcNiche, calcWall, effectiveWidth, findMaterial } from './engine.js';

export const PRICE0 = { mass: 1000, high: 1300, cf: 3000, tile: null, carpet: null, haba: null, mawari: null, remove: null, base: null, yojo: null, misc: null, tmMass: 400, tmHigh: 475, perDay: 50 };
export const settings0 = () => ({ materialId: 'w920', repeatMm: 0, spare: 5, spareOther: 5, deduct: 'public', mode: 'zaiko', price: { ...PRICE0 } });
export const FLOOR = { none: 'なし', cf: 'クッションフロア', tile: 'フロアタイル', carpet: 'タイルカーペット', other: 'その他' };
export const DEDUCT = { public: '1か所0.5㎡以下は引かない(公共建築数量積算基準)', all: '窓・ドアはすべて引く', none: '引かない' };

export const num = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && n < 200000 ? n : 0; };
export const r2 = (x) => Math.round(x * 100) / 100;
const fm = (mm) => (mm / 1000).toFixed(2);
export const yen = (n) => `${Math.round(n).toLocaleString('ja-JP')}円`;

export function geom(r) {
  const area = r.areaM2 > 0 ? r.areaM2 : (r.wMm && r.dMm ? (r.wMm * r.dMm) / 1e6 : 0);
  let P = r.perimeterMm || (r.wMm && r.dMm ? 2 * (r.wMm + r.dMm) : 0);
  let est = false;
  if (!P && area) { P = Math.round(4.04 * Math.sqrt(area) * 1000); est = true; }  // 縦横 3:4 の長方形とみなす
  return { area, P, est };
}
const opArea = (o) => (o.wMm * o.hMm) / 1e6;
const deducts = (st, o) => st.settings.deduct === 'all' || (st.settings.deduct === 'public' && opArea(o) > 0.5);

export function takeoff(st) {
  const rows = [], notes = [];
  for (const r of st.rooms) {
    const c = r.count || 1, g = geom(r), ch = r.chMm, mult = c > 1 ? ` ×${c}室` : '';
    const ops = [...(r.doors || []).map((o) => ({ ...o, label: '扉' })), ...(r.windows || []).map((o) => ({ ...o, label: '窓' }))];
    const base = r.wMm && r.dMm && !r.perimeterMm ? `(${fm(r.wMm)}+${fm(r.dMm)})×2` : `周長${fm(g.P)}`;
    if (g.P && ch) {
      let f = `${base}×${fm(ch)}`, ded = 0, skipped = 0;
      for (const o of ops) {
        if (!o.wMm || !o.hMm) continue;
        if (deducts(st, o)) { ded += opArea(o) * (o.count || 1); f += ` − ${o.label}${fm(o.wMm)}×${fm(o.hMm)}${(o.count || 1) > 1 ? `×${o.count}` : ''}`; }
        else skipped += o.count || 1;
      }
      rows.push({ room: r.name, part: '壁', spec: specOf(r.wall), cat: 'cloth', grade: (r.wall || {}).grade, qty: r2(((g.P * ch) / 1e6 - ded) * c), unit: '㎡',
        f: f + mult, warn: g.est ? '周長は面積からの概算' : '', note: skipped ? `0.5㎡以下の開口${skipped}か所は引かない` : '', low: r.confidence === 'low' });
    } else rows.push({ room: r.name, part: '壁', spec: specOf(r.wall), cat: 'cloth', qty: 0, unit: '㎡', f: '', warn: ch ? '部屋の寸法が足りません' : '天井高が足りません' });
    const af = r.wMm && r.dMm && !r.areaM2 ? `${fm(r.wMm)}×${fm(r.dMm)}` : `面積${r2(g.area)}`;
    if (r.ceiling && r.ceiling.on !== false && g.area) rows.push({ room: r.name, part: '天井', spec: specOf(r.ceiling), cat: 'cloth', grade: r.ceiling.grade, qty: r2(g.area * c), unit: '㎡', f: af + mult });
    if (r.floor && r.floor.type && r.floor.type !== 'none' && g.area) rows.push({ room: r.name, part: '床', spec: `${FLOOR[r.floor.type] || '床'}${r.floor.code ? ` ${r.floor.code}` : ''}`, cat: r.floor.type, qty: r2(g.area * c), unit: '㎡', f: af + mult });
    if (r.baseboard && g.P) {
      const dw = (r.doors || []).reduce((s, o) => s + (o.wMm || 0) * (o.count || 1), 0);
      rows.push({ room: r.name, part: '巾木', spec: r.baseboardCode || 'ソフト巾木', cat: 'haba', qty: r2(((g.P - dw) / 1000) * c), unit: 'm', f: `周長${fm(g.P)}${dw ? ` − 扉${fm(dw)}` : ''}${mult}`, note: '窓の幅は引かない' });
    }
    if (r.mawari && g.P) rows.push({ room: r.name, part: '廻り縁', spec: r.mawariCode || '廻り縁', cat: 'mawari', qty: r2((g.P / 1000) * c), unit: 'm', f: `周長${fm(g.P)}${mult}` });
    for (const x of r.extras || []) {
      const ctx = cctx(st);
      if (x.kind === 'niche' && x.wMm && x.hMm) {
        const res = calcNiche({ widthMm: x.wMm, heightMm: x.hMm, depthMm: x.dMm, count: x.count || 1 }, ctx);
        rows.push({ room: r.name, part: x.name || '飾り棚', spec: specOf(r.wall), cat: 'cloth', grade: (r.wall || {}).grade, extra: true, qty: r2(res.areaMm2 / 1e6), unit: '㎡', f: `開口${fm(x.wMm)}×${fm(x.hMm)} 奥${fm(x.dMm || 0)} の5面展開`, note: res.notes.find((n) => n.includes('入隅')) || '' });
      }
      if (x.kind === 'cove' && x.lengthMm) {
        rows.push({ room: r.name, part: x.name || '間接照明', spec: specOf(r.ceiling || r.wall), cat: 'cloth', extra: true, qty: r2((x.lengthMm * (x.developMm || 0) * (x.count || 1)) / 1e6), unit: '㎡',
          f: `通り${fm(x.lengthMm)}×展開${fm(x.developMm || 0)}`, warn: x.developMm ? '' : '展開幅が足りません' });
      }
    }
  }
  return { rows, notes };
}
function specOf(f) { if (!f) return 'クロス'; return `クロス${f.code ? ` ${f.code}` : ''}${f.grade === 'high' ? '(1000番)' : f.grade === 'mass' ? '(量産)' : ''}`; }
function cctx(st) {
  const material = findMaterial(st.settings.materialId);
  return { ...DEFAULTS, repeatMm: num(st.settings.repeatMm), material, effWidth: effectiveWidth(material, DEFAULTS.overlapMm) };
}

/* 発注: 割増はここで1回だけ掛ける(拾い出しの数量には掛けない) */
export function order(st) {
  const ctx = cctx(st), groups = new Map(), warn = [];
  const add = (key, label, unit, v, conv) => { const g = groups.get(key) || { label, unit, raw: 0, conv }; g.raw += v; groups.set(key, g); };
  for (const r of st.rooms) {
    const c = r.count || 1, g = geom(r);
    const code = (f) => (f && f.code) || '品番未定';
    if (g.P && r.chMm) add(`c:${code(r.wall)}`, `クロス ${code(r.wall)}`, 'm', calcWall({ widthMm: g.P, heightMm: r.chMm, count: c }, ctx).lengthMm / 1000, 'cloth');
    if (r.ceiling && r.ceiling.on !== false && g.area) {
      const len = r.wMm && r.dMm ? calcCeiling({ widthMm: r.wMm, heightMm: r.dMm, count: c }, ctx).lengthMm
        : Math.ceil((Math.sqrt(g.area) * 1000) / ctx.effWidth) * (Math.sqrt(g.area) * 1000 + ctx.trimMm) * c;
      add(`c:${code(r.ceiling)}`, `クロス ${code(r.ceiling)}`, 'm', len / 1000, 'cloth');
    }
    for (const x of r.extras || []) {
      if (x.kind === 'niche' && x.wMm && x.hMm) add(`c:${code(r.wall)}`, `クロス ${code(r.wall)}`, 'm', calcNiche({ widthMm: x.wMm, heightMm: x.hMm, depthMm: x.dMm, count: x.count || 1 }, ctx).lengthMm / 1000, 'cloth');
      if (x.kind === 'cove' && x.lengthMm && x.developMm) add(`c:${code(r.ceiling || r.wall)}`, `クロス ${code(r.ceiling || r.wall)}`, 'm', calcCove({ lengthMm: x.lengthMm, developMm: x.developMm, count: x.count || 1 }, ctx).lengthMm / 1000, 'cloth');
    }
    if (r.floor && r.floor.type === 'cf' && g.area) {
      let m;
      if (r.wMm && r.dMm) { const a = Math.ceil(r.dMm / 1820) * (r.wMm + 100), b = Math.ceil(r.wMm / 1820) * (r.dMm + 100); m = (Math.min(a, b) * c) / 1000; }
      else { m = (g.area / 1.82) * 1.2 * c; warn.push(`${r.name}のクッションフロアは面積からの概算`); }
      add(`f:${r.floor.code || '品番未定'}`, `クッションフロア ${r.floor.code || '品番未定'}(1820巾)`, 'm', m, 'cf');
    } else if (r.floor && (r.floor.type === 'tile' || r.floor.type === 'carpet') && g.area) {
      add(`t:${r.floor.type}:${r.floor.code || ''}`, `${FLOOR[r.floor.type]} ${r.floor.code || '品番未定'}`, '㎡', g.area * c, 'area');
    }
    if (r.baseboard && g.P) { const dw = (r.doors || []).reduce((s, o) => s + (o.wMm || 0) * (o.count || 1), 0); add(`h:${r.baseboardCode || ''}`, r.baseboardCode || 'ソフト巾木', 'm', ((g.P - dw) / 1000) * c, 'len'); }
    if (r.mawari && g.P) add(`w:${r.mawariCode || ''}`, r.mawariCode || '廻り縁', 'm', (g.P / 1000) * c, 'len');
  }
  const mat = findMaterial(st.settings.materialId);
  return { warn, mat, list: [...groups.values()].map((g) => {
    const sp = g.conv === 'cloth' ? st.settings.spare : g.conv === 'cf' ? 0 : st.settings.spareOther;
    const need = g.raw * (1 + sp / 100);
    const o = { ...g, sp, need, qty: g.unit === '㎡' ? r2(need) : Math.ceil(need) };
    if (g.conv === 'cloth') o.rolls = Math.ceil(o.qty / (mat.rollLenMm / 1000));
    return o;
  }) };
}

export function quote(st) {
  const t = takeoff(st).rows, p = st.settings.price, sum = (f) => r2(t.filter(f).reduce((s, r) => s + r.qty, 0));
  const hi = (r) => r.grade === 'high';
  const lines = [];
  const L = (name, qty, unit, price) => { if (qty > 0) lines.push({ name, qty, unit, price, amount: price == null ? null : qty * price }); };
  const clothAll = sum((r) => r.cat === 'cloth');
  if (st.settings.mode === 'temauke') {
    L('クロス張り手間 量産', sum((r) => r.cat === 'cloth' && !hi(r)), '㎡', p.tmMass);
    L('クロス張り手間 1000番', sum((r) => r.cat === 'cloth' && hi(r)), '㎡', p.tmHigh);
    const total = lines.reduce((s, l) => s + (l.amount || 0), 0), days = p.perDay > 0 ? clothAll / p.perDay : 0;
    return { lines, sub: total, tax: 0, total, days, perDay: days ? total / Math.max(1, Math.ceil(days)) : 0, clothAll };
  }
  if (st.site.reform) L('既存クロス撤去・処分', clothAll, '㎡', p.remove);
  L('下地調整(パテ)', clothAll, '㎡', p.base);
  L('クロス張り 壁 量産', sum((r) => r.cat === 'cloth' && r.part === '壁' && !hi(r)), '㎡', p.mass);
  L('クロス張り 壁 1000番', sum((r) => r.cat === 'cloth' && r.part === '壁' && hi(r)), '㎡', p.high);
  L('クロス張り 天井 量産', sum((r) => r.cat === 'cloth' && r.part === '天井' && !hi(r)), '㎡', p.mass);
  L('クロス張り 天井 1000番', sum((r) => r.cat === 'cloth' && r.part === '天井' && hi(r)), '㎡', p.high);
  L('飾り棚・間接照明', sum((r) => r.extra), '㎡', p.mass);
  L('クッションフロア張り', sum((r) => r.cat === 'cf'), '㎡', p.cf);
  L('フロアタイル張り', sum((r) => r.cat === 'tile'), '㎡', p.tile);
  L('タイルカーペット敷き', sum((r) => r.cat === 'carpet'), '㎡', p.carpet);
  L('巾木', sum((r) => r.cat === 'haba'), 'm', p.haba);
  L('廻り縁', sum((r) => r.cat === 'mawari'), 'm', p.mawari);
  if (p.yojo != null && clothAll) lines.push({ name: '養生・清掃', qty: 1, unit: '式', price: p.yojo, amount: p.yojo });
  const sub0 = lines.reduce((s, l) => s + (l.amount || 0), 0);
  if (p.misc != null && sub0) lines.push({ name: `諸経費 ${p.misc}%`, qty: 1, unit: '式', price: null, amount: (sub0 * p.misc) / 100 });
  const sub = lines.reduce((s, l) => s + (l.amount || 0), 0);
  return { lines, sub, tax: Math.floor(sub * 0.1), total: sub + Math.floor(sub * 0.1), clothAll };
}

export function checks(st) {
  const out = [];
  if (!st.rooms.length) return out;
  for (const r of st.rooms) {
    const g = geom(r);
    if (!r.chMm) out.push({ ng: true, t: `${r.name}: 天井高が入っていません` });
    else if (r.chMm < 1800 || r.chMm > 6000) out.push({ ng: true, t: `${r.name}: 天井高 ${r.chMm}mm は桁を確かめてください` });
    if (!g.area && !g.P) out.push({ ng: true, t: `${r.name}: 部屋の寸法が入っていません` });
    if (g.area > 300) out.push({ ng: true, t: `${r.name}: 床面積 ${r2(g.area)}㎡ は大きすぎます(mmのまま掛けていないか)` });
    if (g.est) out.push({ t: `${r.name}: 周長を面積から推定しています。平面図の寸法があれば入れてください` });
    if (!(r.wall && r.wall.code)) out.push({ t: `${r.name}: 壁のクロス品番が決まっていません(仕上表を確認)` });
    if (r.confidence === 'low') out.push({ ng: true, t: `${r.name}: 図面から読み切れていません${r.note ? `(${r.note})` : ''}` });
    else if (r.note && /芯/.test(r.note)) out.push({ t: `${r.name}: 芯々寸法のままです。内法とは壁厚ぶん違います` });
  }
  out.push({ ok: true, t: `開口の引き方: ${DEDUCT[st.settings.deduct]}` });
  out.push({ ok: true, t: `割増は発注のところで1回だけ掛けています(クロス ${st.settings.spare}%)` });
  return out;
}
export const MANUAL = ['図面は最新の版か(改訂の日付)', '仕上表と図面に食い違いがないか', 'トイレ・廊下・収納・洗面を落としていないか', '下がり天井・折上天井・梁型はないか', '特記仕様書だけに書かれた材料はないか', '天井を含むか・開口の引き方を、相手と合わせたか'];

export function snapshot(st) {
  const t = takeoff(st).rows, o = order(st), q = quote(st), s = (f) => r2(t.filter(f).reduce((a, r) => a + r.qty, 0));
  const cloth = o.list.filter((g) => g.conv === 'cloth');
  return { rooms: st.rooms.reduce((n, r) => n + (r.count || 1), 0), wall: s((r) => r.part === '壁' || r.extra), ceil: s((r) => r.part === '天井'), floor: s((r) => r.part === '床'),
    clothM: cloth.reduce((a, g) => a + g.qty, 0), rolls: cloth.reduce((a, g) => a + g.rolls, 0), material: o.mat.name.split(' /')[0], spare: st.settings.spare,
    total: q.lines.some((l) => l.amount == null) || st.settings.mode === 'temauke' ? 0 : q.total, ng: checks(st).filter((c) => c.ng).length };
}






const ops = (a) => (Array.isArray(a) ? a.slice(0, 20).map((o) => ({ wMm: num(o.wMm), hMm: num(o.hMm), count: Math.min(99, Math.max(1, num(o.count) || 1)) })).filter((o) => o.wMm && o.hMm) : []);
const fin = (f, on) => ({ ...(on ? { on: f && f.on !== false } : {}), code: String((f && f.code) || '').slice(0, 30), grade: f && f.grade === 'high' ? 'high' : 'mass' });
export function cleanRoom(x, prev) {
  return { id: prev.has(String(x.id)) ? String(x.id) : Math.random().toString(36).slice(2, 8), name: String(x.name || '部屋').slice(0, 30),
    wMm: num(x.wMm), dMm: num(x.dMm), perimeterMm: num(x.perimeterMm), areaM2: Math.max(0, Math.min(1000, Number(x.areaM2) || 0)), chMm: num(x.chMm),
    count: Math.min(99, Math.max(1, num(x.count) || 1)), doors: ops(x.doors), windows: ops(x.windows), wall: fin(x.wall), ceiling: fin(x.ceiling, true),
    floor: { type: FLOOR[x.floor && x.floor.type] ? x.floor.type : 'none', code: String((x.floor && x.floor.code) || '').slice(0, 30) },
    baseboard: !!x.baseboard, mawari: !!x.mawari, baseboardCode: String(x.baseboardCode || '').slice(0, 30),
    extras: Array.isArray(x.extras) ? x.extras.slice(0, 10).map((e) => ({ kind: e.kind === 'cove' ? 'cove' : 'niche', name: String(e.name || '').slice(0, 20), wMm: num(e.wMm), hMm: num(e.hMm), dMm: num(e.dMm), lengthMm: num(e.lengthMm), developMm: num(e.developMm), count: Math.max(1, num(e.count) || 1) })) : [],
    confidence: ['high', 'medium', 'low'].includes(x.confidence) ? x.confidence : 'medium', note: String(x.note || '').slice(0, 60) };
}


/* AI が使えないとき: 「洋室 3640 2730 2400」「トイレ 2帖」を手元で読む */
export function localReply(st, text) {
  const t = text.replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 65248));
  const name = (t.match(/^[^\d]*/)[0].replace(/[帖畳、,\s]+$/, '').trim()) || `部屋${st.rooms.length + 1}`;
  const jo = t.match(/([\d.]+)\s*[帖畳]/);
  const ns = (t.replace(/([\d.]+)\s*[帖畳]/, '').match(/\d[\d,]*(\.\d+)?/g) || []).map((s) => parseFloat(s.replace(/,/g, ''))).map((v) => (v < 100 ? Math.round(v * 1000) : Math.round(v)));
  const room = { id: '', name, wMm: 0, dMm: 0, areaM2: 0, chMm: 2400, count: 1, wall: { code: '', grade: 'mass' }, ceiling: { on: true }, floor: { type: 'none' }, confidence: 'medium' };
  if (jo) { room.areaM2 = r2(parseFloat(jo[1]) * 1.62); if (ns[0]) room.chMm = ns[0]; }
  else if (ns.length >= 2) { room.wMm = ns[0]; room.dMm = ns[1]; if (ns[2]) room.chMm = ns[2]; }
  else return { reply: '「洋室 3640 2730 2400」(幅・奥行・天井高)か「トイレ 2帖」のように打ってください。', rooms: st.rooms };
  return { reply: `${name}を拾いました。${ns[2] || (jo && ns[0]) ? '' : '天井高は2400で置いています。'}`, rooms: [...st.rooms, room], showSummary: true };
}


