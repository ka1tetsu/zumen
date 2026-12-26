/** 見本帳のラベルの写真から、品番と柄リピートを当てられるかを測る(端末の中の読み取りだけ)。 node bench/labels.mjs */
import { fileURLToPath } from 'node:url';
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
import { chromium } from './playwright.mjs';
import { LABELS, drawLabel } from '../e2e/labels.mjs';
const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.join(here, '..');
const server = http.createServer((q, s) => { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  const f = p === '/' ? '' : [path.join(root, 'public', p), path.join(root, p)].find((x) => fs.existsSync(x)); if (p !== '/' && !f) { s.writeHead(404).end(); return; }
  s.writeHead(200, { 'content-type': /js$/.test(p) ? 'text/javascript' : p === '/' ? 'text/html' : 'application/octet-stream' }).end(f ? fs.readFileSync(f) : `<!doctype html><meta charset=utf-8><script type=module>
import { readLabelTexts } from "./ocr.js"; import { parseLabel } from "./label-parse.js";
window.read = async (dataUrl) => { const t = performance.now(); const texts = await readLabelTexts({ dataUrl }); return { got: parseLabel(texts), texts, ms: performance.now() - t }; }; window.ready = true;</script>`); });
await new Promise((ok) => { server.listen(0, ok); }); const url = `http://localhost:${server.address().port}`;
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const page = await browser.newPage(); await page.goto(url);
await page.waitForFunction(() => window.ready);
let good = 0; let blank = 0; let wrong = 0;
for (const l of LABELS) {
  const pic = (await drawLabel(page, l)).buffer.toString('base64');
  const { got, texts, ms } = await page.evaluate((p) => window.read(`data:image/jpeg;base64,${p}`), pic);
  const g = [got.code, got.tateMm, got.yokoMm, got.step]; const bad = l.want.some((v, i) => g[i] && g[i] !== v);
  if (String(g) === String(l.want)) good++; else if (bad) wrong++; else blank++;
  console.log(`${String(g) === String(l.want) ? 'OK' : bad ? 'NG まちがい' : 'NG 空き'} ${l.want} → ${g} ${Math.round(ms)}ms${String(g) === String(l.want) ? '' : ` ${JSON.stringify(texts)}`}`);
}
console.log(`ラベル 全部合う ${good}/${LABELS.length}  空きがある ${blank}  まちがい ${wrong}`);
await browser.close(); server.close();
