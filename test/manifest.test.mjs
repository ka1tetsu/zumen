import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = (f) => new URL(`../public/${f}`, import.meta.url);
const m = JSON.parse(fs.readFileSync(pub('manifest.webmanifest'), 'utf8'));
const pngSize = (f) => { const b = fs.readFileSync(pub(f)); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };

test('Android でアプリとして入れるのに要る項目がそろっている', () => {
  for (const k of ['id', 'name', 'short_name', 'start_url', 'scope', 'display', 'icons']) assert.ok(m[k], `${k} がない`);
  assert.equal(m.display, 'standalone');
});

test('アイコンのファイルが実在し、書いた大きさと一致する', () => {
  for (const ic of m.icons) {
    assert.ok(fs.existsSync(pub(ic.src)), `${ic.src} がない`);
    if (ic.type === 'image/png') assert.equal(pngSize(ic.src), ic.sizes, ic.src);
  }
});

test('Android の切り抜き用(maskable)と、192・512 の PNG がある', () => {
  const png = (p, size) => m.icons.some((ic) => ic.type === 'image/png' && ic.sizes === size && (ic.purpose || 'any').includes(p));
  for (const size of ['192x192', '512x512']) {
    assert.ok(png('any', size), `通常の ${size} がない`);
    assert.ok(png('maskable', size), `maskable の ${size} がない`);
  }
});

test('長押しのショートカット先が実在する', () => {
  for (const s of m.shortcuts || []) {
    assert.ok(fs.existsSync(pub(s.url)), `${s.url} がない`);
    for (const ic of s.icons || []) assert.ok(fs.existsSync(pub(ic.src)));
  }
});

test('どちらの画面も、キーボードが出たら画面を縮めて入力欄を隠さない', () => {
  for (const f of ['index.html', 'classic.html']) {
    assert.match(fs.readFileSync(pub(f), 'utf8'), /interactive-widget=resizes-content/, f);
  }
});
