import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const versions = JSON.parse(fs.readFileSync(new URL('../public/vendor/tesseract/VERSIONS.json', import.meta.url), 'utf8'));

test('OCR 一式のキャッシュ名に、同梱しているバージョンが入っている', () => {
  // vendor/ はキャッシュ優先なので、中身を入れ替えたのに名前を変え忘れると、
  // スマホには古い一式が残り続ける。npm run vendor のあとはここが落ちる。
  const m = sw.match(/const VENDOR_CACHE = '([^']+)'/);
  assert.ok(m, 'VENDOR_CACHE が見つからない');
  assert.ok(m[1].endsWith(versions['tesseract.js']),
    `VENDOR_CACHE (${m[1]}) を tesseract.js ${versions['tesseract.js']} に合わせてください`);
});

test('最初に入れておく画面のファイルが、ぜんぶ実在する', () => {
  // 1つでも欠けていると addAll が失敗して、Service Worker ごと入らない
  const list = sw.match(/const SHELL = \[([^\]]+)\]/)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  for (const f of list) {
    if (f === './') continue;
    assert.ok(fs.existsSync(new URL(`../public/${f}`, import.meta.url)), `public/${f} がない`);
  }
});

test('画面まわりはネット優先、OCR 一式だけキャッシュ優先', () => {
  assert.match(sw, /rel\.startsWith\('vendor\/'\) \? cacheFirst\(e\.request\) : networkFirst\(e\.request\)/);
});

test('どちらの画面も Service Worker を登録する(圏外で開ける・更新が届く)', () => {
  // 前に、メイン画面だけ登録が抜けて、圏外で開けなくなっていた
  for (const f of ['photo-ui.js', 'app.js']) {
    const js = fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    assert.match(js, /serviceWorker\.register\('sw\.js'\)/, `${f} が sw.js を登録していない`);
  }
});

test('画面のスクリプトが、ブラウザの大事な名前を上書きしていない', () => {
  // function history(...) を作ったせいで window.history が隠れ、Android の「戻る」が効かなくなっていた
  const names = ['history', 'location', 'navigator', 'document', 'window', 'fetch', 'localStorage', 'screen', 'performance'];
  for (const f of ['photo-ui.js', 'reading.js', 'app.js', 'takeoff.js', 'ocr.js']) {
    const js = fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8');
    for (const n of names) {
      assert.doesNotMatch(js, new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?(?:async\\s+)?(?:function\\s+${n}\\s*\\(|(?:const|let|var)\\s+${n}\\s*=)`), `${f} が ${n} を上書きしている`);
    }
  }
});

test('写真も数字も外に送らない(画面のどこにも、よそへの通信と API キーが無い)', () => {
  const dir = new URL('../public/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => /\.(js|html)$/.test(x))) {
    const s = fs.readFileSync(new URL(f, dir), 'utf8').replace(/http:\/\/www\.w3\.org\/\S+/g, '')
      // 品番をメーカーの公式ページで見るためのリンク。押した人のブラウザで開くだけで、アプリからは読みにいかない
      .replace(/https:\/\/(www\.sangetsu\.co\.jp|sincol-group\.jp)\/product/g, '');
    assert.doesNotMatch(s, /https?:\/\//, `${f} によその住所がある`);
    assert.doesNotMatch(s, /method:\s*['"]POST|Authorization|XMLHttpRequest|sendBeacon|WebSocket/, `${f} が何かを送ろうとしている`);
    assert.doesNotMatch(s, /\bAI\b/, `${f} に AI の文言が残っている`);
  }
});
