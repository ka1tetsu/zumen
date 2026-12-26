import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLabel } from '../public/label-parse.js';

const p = (...t) => { const r = parseLabel(t); return [r.code, r.tateMm, r.yokoMm, r.step]; };

test('見本帳: 字のあいだに空きが入っても、品番とタテ・ヨコを拾う', () => {
  assert.deepEqual(p('TX10245\n巾 92cmxX 50m 巻\nリピ ー ト タテ 64cm ヨ 所 92cm'), ['TX10245', 640, 920, false]);
  assert.deepEqual(p('有効 巾 92cm\nTX-3081\nリピ ー ト タテ 53.0cm ヨコ 46.0cm\nステ ッ プ 柄 合せ'), ['TX-3081', 530, 460, true]);
  assert.deepEqual(p('品番 RQ7781\nリピ ー ト (cm) タテ 76 ヨコ 92'), ['RQ7781', 760, 920, false]);
});
test('見本帳: 巾や巻きの長さを、柄の寸法と取りちがえない', () => {
  assert.deepEqual(p('TX10247\n巾92cm×50m巻\n防火 1-4 F☆☆☆☆'), ['TX10247', 0, 0, false]);
});
test('見本帳: 2回の読みが食いちがった数字は、空にして人に入れてもらう', () => {
  assert.deepEqual(p('TX10245\nタテ64cm ヨコ92cm', 'X10245\nタテ84cm ヨコ92cm'), ['TX10245', 0, 920, false]);
  assert.deepEqual(p('タテ564.2cm ヨコ92cm'), ['', 0, 920, false]);
});
