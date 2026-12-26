/** 1部屋の平面図から、幅・奥行・天井高を当てられるかを測る(端末の中の読み取りだけ)。 node bench/plans.mjs */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from './playwright.mjs';
import { drawPlan } from '../e2e/drawings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)); const root = path.join(here, '..', 'public');
const server = http.createServer((q, s) => { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); const f = p === '/' ? path.join(here, 'plans.html') : path.join(root, p);
  if (!fs.existsSync(f)) { s.writeHead(404).end(); return; } s.writeHead(200, { 'content-type': /js$/.test(f) ? 'text/javascript' : /html$|^\/$/.test(f) ? 'text/html' : 'application/octet-stream' }).end(fs.readFileSync(f)); });
await new Promise((ok) => { server.listen(0, ok); });
const CASES = [
  { w: '3,640', d: '2,730', ch: 'CH=2,400' }, { w: '3640', d: '2730', ch: 'CH2400', font: 40 }, { w: '4,550', d: '3,640', ch: '', font: 60 },
  { w: '2,730', d: '1,820', ch: 'CH=2,500', font: 34, photo: 'far' }, { w: '5,460', d: '3,640', ch: 'CH=2,450', font: 46, tilt: 3 }, { w: '1,365', d: '910', ch: 'CH=2,300', font: 52 },
  { w: '3,510', d: '2,600', ch: 'CH=2,400', font: 70 }, { w: '3,640', d: '2,730', ch: 'CH=2,400', font: 30, parts: true }, { w: '6,370', d: '4,095', ch: '天井高 2,400', font: 44, parts: true }, { w: '3,185', d: '2,275', ch: 'CH=2,400', photo: false },
];
const SETS = process.env.SETS ? JSON.parse(process.env.SETS) : [{}];
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
const pages = await Promise.all(SETS.map(async () => { const p = await browser.newPage(); await p.goto(`http://localhost:${server.address().port}/`); await p.waitForFunction(() => window.ready); return p; }));
const mm = (t) => Number(String(t).replace(/\D/g, '')) || 0;
const pics = []; for (const c of CASES) pics.push(await drawPlan(pages[0], c));
await Promise.all(SETS.map(async (o, i) => {
  const lines = []; let good = 0; let part = 0; let wrong = 0; let ms = 0;
  for (const [j, c] of CASES.entries()) {
    const r = await pages[i].evaluate(([u, op]) => window.read(u, 2400, 1800, op), [`data:image/jpeg;base64,${pics[j].buffer.toString('base64')}`, o]);
    const want = [mm(c.w), mm(c.d), mm(c.ch) || 2400]; const got = r.got || [0, 0, 0]; ms += r.ms;
    const ok = want.every((v, x) => v === got[x]); const lie = got.some((v, x) => v && v !== want[x]);
    if (ok) good++; else if (lie) wrong++; else part++;
    if (!ok) lines.push(`   ${want.join('×')} → ${got.join('×')}  [${r.nums.join(' ')}]`);
  }
  console.log(`${JSON.stringify(o)}  全部合う ${good}/${CASES.length}  足りない ${part}  まちがい ${wrong}  平均 ${(ms / CASES.length / 1000).toFixed(1)}秒\n${lines.join('\n')}`);
}));
await browser.close(); server.close();
