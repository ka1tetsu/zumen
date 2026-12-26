import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, cmToMm, codeKey, makeRoom, missing, repeatText, roomFromNumbers, shareText, uniqueName } from '../public/reading.js';
import { order, settings0, takeoff } from '../public/takeoff.js';
import { MATERIALS } from '../public/engine.js';

const st = (rooms) => ({ site: {}, rooms, settings: settings0() });
const n = (mm, o = {}) => ({ mm, isHeight: false, rotated: false, ...o });

test('部屋の数量が、これまでと同じになる', () => {
  const rooms = [makeRoom({ name: '洋室', wMm: 3640, dMm: 2730, chMm: 2400 })];
  const t = takeoff(st(rooms)).rows;
  assert.deepEqual(t.map((r) => [r.part, r.qty]), [['壁', 30.58], ['天井', 9.94]]);
  assert.equal(order(st(rooms)).list[0].qty, 56);
});

test('展開図の1面は、壁だけを計算して天井を足さない', () => {
  const r = makeRoom({ name: 'A面', wallOnly: true, wMm: 3640, chMm: 2400 });
  assert.deepEqual(missing(r), []);
  assert.deepEqual(takeoff(st([r])).rows.map((x) => [x.part, x.qty]), [['壁', 8.74]]);
});

test('天井高が書いてなければ 2400 と置き、置いたことを残す', () => {
  const r = makeRoom({ name: '洋室', wMm: 3640, dMm: 2730, chMm: 0 });
  assert.equal(r.chMm, 2400); assert.equal(r.chAssumed, true);
  assert.equal(makeRoom({ wMm: 1000, dMm: 1000, chMm: 2500 }).chAssumed, false);
});

test('壁だけのとき、高さが無ければ勝手に置かない', () => {
  assert.deepEqual(missing(makeRoom({ wallOnly: true, wMm: 3640 })), ['高さ']);
});

test('足りない寸法が分かる。桁のおかしい数字は使わない', () => {
  assert.deepEqual(missing(makeRoom({ wMm: 3640 })), ['奥行']);
  assert.deepEqual(missing(makeRoom({ wMm: 3640, dMm: 27300000 })), ['奥行']);
  assert.equal(makeRoom({ wMm: 3640, dMm: 2730, chMm: 240 }).chAssumed, true);
});

test('OCR の数字: 外側のいちばん大きい寸法を幅と奥行にする', () => {
  const r = roomFromNumbers([n(910), n(1820), n(3640), n(2730, { rotated: true }), n(1200, { rotated: true }), n(2400, { isHeight: true })]);
  assert.deepEqual([r.wMm, r.dMm, r.chMm, r.wallOnly], [3640, 2730, 2400, false]);
});

test('OCR の数字: 縦の最大が天井高と同じなら壁1面', () => {
  const r = roomFromNumbers([n(3640), n(2400, { rotated: true }), n(2400, { isHeight: true })]);
  assert.deepEqual([r.wallOnly, r.perimeterMm, r.chMm], [true, 3640, 2400]);
  assert.equal(roomFromNumbers([n(3640), n(2500, { rotated: true })]).wallOnly, true);
  assert.equal(roomFromNumbers([n(3640), n(2730, { rotated: true })]).wallOnly, false);
});

test('OCR の数字: 家全体の図面や、寸法の無い写真は決めつけない', () => {
  assert.equal(roomFromNumbers([n(10920), n(7280, { rotated: true })]), null);
  assert.equal(roomFromNumbers([]), null);
  assert.equal(roomFromNumbers([n(150)]), null);
});

test('OCR の数字: 片方しか読めなければ、足りないと言う', () => {
  assert.deepEqual(missing(roomFromNumbers([n(3640)])), ['奥行']);
});

test('同じ名前の部屋には番号を付ける', () => {
  assert.equal(uniqueName('洋室', new Set()), '洋室');
  assert.equal(uniqueName('洋室', new Set(['洋室', '洋室2'])), '洋室3');
  assert.equal(uniqueName('洋室1', new Set(['洋室1'])), '洋室2');
});

test('送る文に、数量と寸法と条件が入る', () => {
  const t = shareText([makeRoom({ name: '洋室', wMm: 3640, dMm: 2730, chMm: 2400 })], { m: 56, rolls: 2 }, MATERIALS[0], 5);
  assert.equal(t, 'クロス 56m(50m巻 2本)\n洋室 3640×2730 天井高2400\n国産 幅92cm・予備5%込み・窓とドアは引いていません');
});

test('品番: 全角・小文字・空き・横棒をそろえ、横棒の有る無しは同じ品番とみなす', () => {
  assert.equal(cleanCode(' ｒｅ５５６１３ '), 'RE55613'); assert.equal(cleanCode('lw－85'), 'LW-85');
  assert.equal(codeKey('RE-55613'), codeKey('re 55613'));
});
test('柄の寸法: cm で読む。mm のまま打った大きすぎる数字は受け付けない', () => {
  assert.equal(cmToMm('64.0'), 640); assert.equal(cmToMm('３２．１cm'), 321); assert.equal(cmToMm(''), 0);
  assert.ok(Number.isNaN(cmToMm('640'))); assert.ok(Number.isNaN(cmToMm('たて')));
  assert.equal(repeatText({ tateMm: 321, yokoMm: 925, step: true }), 'タテ32.1cm ヨコ92.5cm ステップ');
});
