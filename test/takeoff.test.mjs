import test from 'node:test';
import assert from 'node:assert/strict';
import { checks, cleanRoom, cuts, order, quote, settings0, snapshot, takeoff } from '../public/takeoff.js';

// SITE BOARD「材料の拾い出しのやり方4段階」の例の洋室:
// 内法 3,640×2,730、天井高 2,400、扉 800×2,000、窓 1,600×1,100
const yoshitsu = (over = {}) => cleanRoom({
  name: '洋室', wMm: 3640, dMm: 2730, chMm: 2400,
  doors: [{ wMm: 800, hMm: 2000 }], windows: [{ wMm: 1600, hMm: 1100 }],
  wall: { code: 'SP2801' }, ceiling: { on: true, code: 'SP2801' }, floor: { type: 'cf', code: 'HM-1' },
  baseboard: true, mawari: true, confidence: 'high', ...over,
}, new Set());
const site = (rooms, s = {}) => ({ site: { name: '', reform: false }, rooms, settings: { ...settings0(), ...s } });
const row = (rows, part) => rows.find((r) => r.part === part);

test('壁は 周長×天井高 − 開口。記事の例と同じ 27.22㎡', () => {
  const { rows } = takeoff(site([yoshitsu()]));
  assert.equal(row(rows, '壁').qty, 27.22);
  assert.equal(row(rows, '壁').f, '(3.64+2.73)×2×2.40 − 扉0.80×2.00 − 窓1.60×1.10');
});

test('天井・床は床面積 9.94㎡、巾木は扉の幅だけ引いて 11.94m、廻り縁は周長 12.74m', () => {
  const { rows } = takeoff(site([yoshitsu()]));
  assert.equal(row(rows, '天井').qty, 9.94);
  assert.equal(row(rows, '床').qty, 9.94);
  assert.equal(row(rows, '巾木').qty, 11.94);
  assert.equal(row(rows, '巾木').note, '窓の幅は引かない');
  assert.equal(row(rows, '廻り縁').qty, 12.74);
});

test('公共積算基準: 0.5㎡以下の開口は引かない', () => {
  const r = yoshitsu({ windows: [{ wMm: 1600, hMm: 1100 }, { wMm: 450, hMm: 450 }] });
  const w = row(takeoff(site([r])).rows, '壁');
  assert.equal(w.qty, 27.22, '0.2㎡の点検口ほどの窓は引かない');
  assert.match(w.note, /0.5㎡以下の開口1か所は引かない/);
});

test('引き方を「全部引く」「引かない」に変えられる', () => {
  const r = yoshitsu({ windows: [{ wMm: 1600, hMm: 1100 }, { wMm: 450, hMm: 450 }] });
  assert.equal(row(takeoff(site([r], { deduct: 'all' })).rows, '壁').qty, 27.01, '30.576 − 1.6 − 1.76 − 0.2025');
  assert.equal(row(takeoff(site([r], { deduct: 'none' })).rows, '壁').qty, 30.58, '記事: 控除しないと 30.58㎡');
});

test('同じ間取りの部屋は count 倍', () => {
  const { rows } = takeoff(site([yoshitsu({ count: 2 })]));
  assert.equal(row(rows, '壁').qty, 54.43);
  assert.match(row(rows, '壁').f, /×2室$/);
});

test('帖数だけの部屋は 帖×1.62㎡ で、周長は推定と分かるようにする', () => {
  const r = cleanRoom({ name: 'トイレ', areaM2: 3.24, chMm: 2300 }, new Set());
  const w = row(takeoff(site([r])).rows, '壁');
  assert.ok(w.qty > 0);
  assert.equal(w.warn, '周長は面積からの概算');
});

test('発注: クロスは巾割りで丈ごとに拾い、割増は1回だけ。1m単位に切り上げ', () => {
  const o = order(site([yoshitsu()]));
  const c = o.list.find((g) => g.conv === 'cloth');
  // 壁 周長12,740 ÷ 有効幅900 → 15巾 × 2.5m = 37.5m、天井 短手2,730 ÷ 900 → 4巾 × 3.74m = 14.96m
  assert.equal(r2(c.raw), 52.46);
  assert.equal(c.qty, Math.ceil(52.46 * 1.05));
  assert.equal(c.rolls, 2);
});

test('発注: クッションフロアは1820巾、張る向きは少なく済むほう', () => {
  const cf = order(site([yoshitsu()])).list.find((g) => g.conv === 'cf');
  // 縦に張ると 2巾×(3640+100)=7.48m、横に張ると 2巾×(2730+100)=5.66m → 5.66m
  assert.equal(r2(cf.raw), 5.66);
  assert.equal(cf.qty, 6);
});

test('見積: 単価の入っていない行は合計に入れない', () => {
  const q = quote(site([yoshitsu()]));
  const haba = q.lines.find((l) => l.name === '巾木');
  assert.equal(haba.amount, null);
  assert.equal(q.sub, 27.22 * 1000 + 9.94 * 1000 + 9.94 * 3000);
  assert.equal(q.tax, Math.floor(q.sub * 0.1));
});

test('見積: 手間請けは ㎡×手間単価 と日数', () => {
  const q = quote(site([yoshitsu()], { mode: 'temauke' }));
  assert.equal(q.total, r2(27.22 + 9.94) * 400);
  assert.equal(Math.ceil(q.days), 1);
});

test('チェック: 天井高の桁ちがい、mm のまま掛けた床面積を見つける', () => {
  const bad = cleanRoom({ name: 'X', wMm: 36400, dMm: 27300, chMm: 240 }, new Set());
  const c = checks(site([bad])).filter((x) => x.ng).map((x) => x.t).join('\n');
  assert.match(c, /天井高 240mm は桁/);
  assert.match(c, /大きすぎます/);
});

test('ありえない値を消してから使う', () => {
  const r = cleanRoom({ name: 'a'.repeat(99), wMm: -5, dMm: 1e9, chMm: 'abc', count: 0, floor: { type: '大理石' }, doors: [{ wMm: 800, hMm: 0 }] }, new Set());
  assert.equal(r.name.length, 30);
  assert.equal(r.wMm, 0);
  assert.equal(r.dMm, 0);
  assert.equal(r.chMm, 0);
  assert.equal(r.count, 1);
  assert.equal(r.floor.type, 'none');
  assert.deepEqual(r.doors, [], '高さ0の扉は捨てる');
});

test('拾い出しのまとめ(会話に出すカード)', () => {
  const s = snapshot(site([yoshitsu({ count: 2 })]));
  assert.equal(s.rooms, 2);
  assert.equal(s.wall, 54.43);
});

const r2 = (x) => Math.round(x * 100) / 100;

test('柄もの: 洋室の壁だけ柄合わせ、天井は無地のまま別に出す(手計算と同じ)', () => {
  const room = yoshitsu({ wall: {}, ceiling: { on: true }, floor: null, baseboard: false, mawari: false });
  const need = (pattern) => order(site([room], { pattern })).list.map((g) => [r2(g.raw), g.qty]);
  // 周長12.74m ÷ 0.9 → 15枚。天井は 2.73÷0.9 → 4枚 × 3.74m = 14.96m、予備5%で 16m
  assert.deepEqual(need(undefined), [[52.46, 56]]);
  assert.deepEqual(need({ code: 'A', tateMm: 640, yokoMm: 920 }), [[38.4, 41], [14.96, 16]]);              // 15 × 2.56
  assert.deepEqual(need({ code: 'A', tateMm: 640, yokoMm: 920, step: true }), [[43.2, 46], [14.96, 16]]);  // 15 × 2.88
  assert.deepEqual(need({ code: 'A', tateMm: 640, yokoMm: 530 }), [[64, 68], [14.96, 16]]);                // 12.74÷0.53 → 25 × 2.56
  assert.deepEqual(need({ code: 'A', tateMm: 640, yokoMm: 920, ceiling: true }), [[53.76, 57]]);           // 天井 4 × 3.84 = 15.36
  assert.deepEqual(cuts(site([room], { pattern: { code: 'A', tateMm: 640, yokoMm: 530 } }), room), { drops: 25, cutMm: 2560, widthMm: 530, narrow: true });
});
