/**
 * 写真から読んだ数字や、手で入れた数字を、計算に使える「部屋」の形にそろえる。
 *
 * 画面にも通信にも触らない純粋な関数だけ。数量の計算は takeoff.js に任せる。
 */
import { cleanRoom, num } from './takeoff.js';

/** 天井高が図面に無いときに置く値 */
export const DEFAULT_CH = 2400;

const inRange = (v, lo, hi) => (v >= lo && v <= hi ? v : 0);

/** 部屋1つぶん。壁だけ(展開図の1面)は、幅を「周長」として持ち、天井を付けない */
export function makeRoom(x = {}) {
  const wall = x.wallOnly === true;
  const w = inRange(num(x.wMm), 100, 30000);
  const d = inRange(num(x.dMm), 100, 30000);
  const ch = inRange(num(x.chMm), 1500, 8000);
  const room = cleanRoom({
    name: String(x.name || '').trim() || (wall ? '壁' : '部屋'),
    wMm: wall ? 0 : w,
    dMm: wall ? 0 : d,
    perimeterMm: wall ? w : 0,
    chMm: ch || (wall ? 0 : DEFAULT_CH),
    count: x.count,
    wall: { grade: 'mass' },
    ceiling: { on: !wall && x.ceiling !== false, grade: 'mass' },
  }, new Set());
  room.wallOnly = wall;
  room.chAssumed = !wall && !ch;   // 図面から読めたのではなく、2400 と置いた
  return room;
}

/** 計算に足りないものの名前。空なら計算できる */
export function missing(r) {
  const out = [];
  if (r.wallOnly) {
    if (!r.perimeterMm) out.push('幅');
    if (!r.chMm) out.push('高さ');
    return out;
  }
  if (!r.wMm) out.push('幅');
  if (!r.dMm) out.push('奥行');
  if (!r.chMm) out.push('天井高');
  return out;
}

/**
 * OCR で拾った数字から、部屋か壁を1つ推し量る。
 *
 * ・図面では、いちばん外側の寸法がいちばん大きい → 横書きの最大を幅、縦書きの最大を奥行とみなす
 * ・縦の最大が天井高と同じなら、平面図ではなく展開図(壁1面)
 * ・8m を超えるものは家全体の平面図とみなし、部屋を1つに決められないので null
 *
 * numbers: [{ mm, isHeight, rotated }]
 */
export function roomFromNumbers(numbers) {
  const list = numbers || [];
  const chNum = list.find((n) => n.isHeight && n.mm >= 1800 && n.mm <= 6000);
  const ch = chNum ? chNum.mm : 0;
  const max = (f) => Math.max(0, ...list.filter((n) => !n.isHeight && f(n) && n.mm >= 600).map((n) => n.mm));
  const w = max((n) => !n.rotated);
  const d = max((n) => n.rotated);
  if (!w && !d) return null;
  if (w > 8000 || d > 8000) return null;
  // 天井高が書いてなくても、2400・2500 のように切りのよい縦寸法だけなら展開図とみる(部屋の奥行は 2730 など半端になる)
  const wall = w > 0 && d > 0 && (ch ? d === ch : d >= 2200 && d <= 3000 && d % 100 === 0);
  if (wall) return makeRoom({ wallOnly: true, name: '壁', wMm: w, chMm: d });
  return makeRoom({ name: '部屋', wMm: w, dMm: d, chMm: ch });
}

/** 同じ名前の部屋が並んだら番号を付ける(部屋、部屋2、部屋3 …) */
export function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  const base = name.replace(/\d+$/, '') || name;
  for (let i = 2; ; i++) if (!taken.has(`${base}${i}`)) return `${base}${i}`;
}

/** 品番の書き方をそろえる(全角・小文字・空き・いろいろな横棒) */
export const cleanCode = (s) => String(s || '').normalize('NFKC').toUpperCase().replace(/[\u2010-\u2015\u2212\u30fc]/g, '-').replace(/\s+/g, '').slice(0, 20);
/** 品番を覚えるときの鍵。「RE-55613」と「RE55613」は同じものとみなす */
export const codeKey = (s) => cleanCode(s).replace(/-/g, '');
/** 見本帳の「64.0」(cm)を mm にする。読めない・ありえない数字は NaN、空は 0 */
export function cmToMm(s) {
  const t = String(s || '').normalize('NFKC').replace(/cm/i, '').trim();
  if (!t) return 0;
  const n = /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  return n <= 400 ? Math.round(n * 10) : NaN;
}
export const cm = (mm) => String(Math.round(mm) / 10);
/** 「タテ64cm ヨコ92cm ステップ」 */
export const repeatText = (p) => [p.tateMm ? `タテ${cm(p.tateMm)}cm` : '', p.yokoMm ? `ヨコ${cm(p.yokoMm)}cm` : '', p.step ? 'ステップ' : ''].filter(Boolean).join(' ');

/** LINE などに送る文 */
export function shareText(rooms, t, mat, spare, pattern) {
  const lines = rooms.filter((r) => !missing(r).length).map((r) => {
    const size = r.wallOnly ? `幅${r.perimeterMm} 高さ${r.chMm}` : `${r.wMm}×${r.dMm} 天井高${r.chMm}${r.ceiling.on === false ? ' 天井なし' : ''}`;
    return `${r.name} ${size}${r.count > 1 ? ` ×${r.count}` : ''}`;
  });
  const need = pattern
    ? t.groups.map((g) => `${g.name} ${g.m}m(${mat.rollLenMm / 1000}m巻 ${g.rolls}本)${g.pattern ? ` 柄リピート ${repeatText(pattern)}` : ''}`)
    : [`クロス ${t.m}m(${mat.rollLenMm / 1000}m巻 ${t.rolls}本)`];
  return [...need, ...lines, `${mat.name.split(' /')[0]}・予備${spare}%込み・窓とドアは引いていません`].join('\n');
}
