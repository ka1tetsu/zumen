/**
 * スマホの画面で、撮る → 結果 → 直す → 戻る を通して試す(npm run e2e)。
 *
 * 図面は作った絵だが、読み取り(OCR)は本物を動かす。
 * 画面の写真を e2e/shots/ に残すので、直したら目で見て確かめること。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawBlank, drawPlan } from './drawings.mjs';
import { LABELS, drawLabel } from './labels.mjs';

const { chromium, devices } = await import('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.join(here, '..', 'public'); const shots = path.join(here, 'shots');
fs.rmSync(shots, { recursive: true, force: true }); fs.mkdirSync(shots);

const LOG = !!process.env.SHOTS_LOG;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = path.join(site, p === '/' ? 'index.html' : p);
  if (!f.startsWith(site) || !fs.existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f));
});
await new Promise((ok) => { server.listen(0, ok); });
const url = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});

const results = [];
async function scene(name, fn, opts = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], locale: 'ja-JP', timezoneId: 'Asia/Tokyo', ...opts });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  // 写真も数字も、どこにも送っていないこと
  ctx.on('request', (r) => { if (r.method() !== 'GET' || !/^(blob:|data:|http:\/\/localhost)/.test(r.url())) errors.push(`外への通信 ${r.method()} ${r.url().slice(0, 80)}`); });
  let taps = 0;
  const k = {
    ctx, page,
    tap: async (sel) => { taps++; await page.locator(sel).tap(); },
    taps: () => taps,
    shoot: async (sel, file) => { taps++; const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator(sel).tap()]); await c.setFiles(file); },
    shot: (n) => page.screenshot({ path: path.join(shots, `${n}.${LOG ? 'jpg' : 'png'}`), ...(LOG ? { type: 'jpeg', quality: 55, scale: 'css' } : {}) }),
    nums: () => page.locator('.nums b').allInnerTexts(),
    meters: () => page.locator('#meters').innerText(),
    result: () => page.locator('#s-result').waitFor({ timeout: 50000 }),
    fits: async (where) => {   // 横にはみ出していないか、押すところが小さすぎないか
      const bad = await page.evaluate(() => {
        const out = []; if (document.documentElement.scrollWidth > innerWidth) out.push(`横にはみ出し ${document.documentElement.scrollWidth}>${innerWidth}`);
        for (const b of document.querySelectorAll('button, select, input[type=text]')) { const r = b.getBoundingClientRect(); if (r.width && (r.height < 47.5 || r.width < 47.5)) out.push(`小さい ${b.id || b.textContent} ${Math.round(r.width)}x${Math.round(r.height)}`); if (r.width && b.scrollWidth > b.clientWidth + 1) out.push(`文字があふれる ${b.id || b.textContent}`); }
        return out; });
      assert.deepEqual(bad, [], where);
    },
  };
  const t = Date.now();
  try { await page.goto(url); await fn(k); assert.deepEqual(errors, []); results.push([true, name, Date.now() - t]); }
  catch (e) { results.push([false, name, Date.now() - t, e.message]); await page.screenshot({ path: path.join(shots, `失敗_${results.length}.jpg`), type: 'jpeg', quality: 55, scale: 'css' }).catch(() => {}); }
  await ctx.close();
}

await scene('撮るだけで、いるメートル数まで出る(押すのは1回)', async (k) => {
  await k.fits('最初'); await k.shot('01_最初');
  await k.shoot('#shoot', await drawPlan(k.page));
  await k.page.locator('#s-read').waitFor(); await k.shot('02_読んでいる');
  await k.result();
  assert.deepEqual(await k.nums(), ['3,640', '2,730', '2,400']);
  assert.equal(await k.meters(), '56'); assert.match(await k.page.locator('#rolls').innerText(), /2本/);
  assert.equal(k.taps(), 1);
  await k.fits('結果'); await k.shot('03_結果');
});

await scene('AI の画面・キーの設定・送る文が、どこにも無い', async (k) => {
  for (const u of ['', 'classic.html']) {
    await k.page.goto(url + u); const t = await k.page.locator('html').innerHTML();
    assert.doesNotMatch(t, /\bAI\b|API|キー(?!ボード)|送り、|chat\.html/, u || '最初の画面');
  }
  for (const u of ['chat.html', 'agent-ui.js', 'config.js', 'api/read']) assert.equal((await k.ctx.request.get(url + u)).status(), 404, u);
});

await scene('前の版で貼ったキーは消える', async (k) => {
  await k.page.evaluate(() => localStorage.setItem('kurosu-agent.v1', JSON.stringify({ sites: [1], ai: { keys: { gemini: 'x' } } })));
  await k.page.reload(); await k.page.locator('#shoot').waitFor();
  assert.deepEqual(await k.page.evaluate(() => JSON.parse(localStorage.getItem('kurosu-agent.v1'))), { sites: [1] });
});

await scene('読み違いを、その数字を押して直せる', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page, { d: '2,130', ch: '' })); await k.result();
  assert.match(await k.page.locator('.rooms .warn').innerText(), /2,400にしました/);
  const before = await k.meters(); await k.shot('04_天井高が無い');
  await k.tap('.nums [data-field=fD]');
  assert.equal(await k.page.evaluate(() => document.activeElement.id), 'fD');
  // キーボードが出て画面が縮んだときも、決定が見えている
  const full = k.page.viewportSize(); await k.page.setViewportSize({ width: full.width, height: 520 });
  await k.fits('直す'); await k.shot('05_直す');
  const ok = await k.page.locator('#roomOk').boundingBox(); assert.ok(ok.y + ok.height <= 520, '決定が隠れている');
  await k.page.setViewportSize(full);
  await k.page.waitForTimeout(50); await k.page.keyboard.type('２，７３０');
  await k.tap('#roomOk');
  await k.page.locator('#roomDlg').waitFor({ state: 'hidden' });
  assert.equal(await k.meters(), '56'); assert.notEqual(before, '56');
});

await scene('数字で入れる。次へで進み、足りないと止まる', async (k) => {
  await k.tap('#typeIn');
  const full = k.page.viewportSize(); await k.page.setViewportSize({ width: full.width, height: 480 }); await k.page.waitForTimeout(50);
  const okb = await k.page.locator('#roomOk').boundingBox(); assert.ok(okb.y + okb.height <= 480, '決定が隠れている'); await k.shot('05b_数字で入れる'); await k.page.setViewportSize(full);
  await k.tap('#roomOk'); await k.page.locator('#roomErr').waitFor(); await k.shot('06_足りない');
  await k.page.locator('#fW').focus(); await k.page.keyboard.type('3.64'); await k.page.keyboard.press('Enter');
  assert.equal(await k.page.evaluate(() => document.activeElement.id), 'fD');
  await k.page.keyboard.type('2730'); await k.page.keyboard.press('Enter');
  assert.equal(await k.page.evaluate(() => document.activeElement.id), 'fH');
  await k.page.keyboard.press('Enter'); await k.result();
  assert.equal(await k.meters(), '56'); await k.shot('07_数字で入れた結果');
});

await scene('片方しか読めなくても、続けて入れられる', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page, { w: '' })); await k.result(); await k.shot('07b_足りない');
  assert.deepEqual(await k.nums(), ['—', '2,730', '2,400']);
  await k.tap('[data-field=fW]'); await k.page.keyboard.type('3640'); await k.page.keyboard.press('Enter');
  await k.page.locator('#roomDlg').waitFor({ state: 'hidden' }); assert.equal(await k.meters(), '56');
});

await scene('圏外でも、開いて撮って結果が出る。手入力もできる', async (k) => {
  await k.page.evaluate(() => navigator.serviceWorker.ready);
  await k.page.evaluate(async () => { const m = await import('./ocr.js'); await m.warm(); });
  await k.page.reload(); await k.page.waitForTimeout(500);
  await k.ctx.setOffline(true); await k.page.reload();
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result();
  assert.equal(await k.meters(), '56');
  await k.tap('#addRoom'); await k.page.locator('#fW').fill('1820'); await k.page.locator('#fD').fill('910'); await k.tap('#roomOk');
  await k.page.locator('.rooms li').nth(1).waitFor(); assert.notEqual(await k.meters(), '56');
  await k.tap('#pat'); await k.shoot('#patShoot', await drawLabel(k.page, LABELS[0]));
  await k.page.waitForFunction(() => document.getElementById('pV').value === '64', null, { timeout: 40000 });
});

await scene('寸法の無い写真でも行き止まりにならない', async (k) => {
  await k.shoot('#shoot', await drawBlank(k.page)); await k.result();
  await k.page.locator('#fail').waitFor(); await k.fits('失敗'); await k.shot('09_読めない');
  await k.shoot('#failShoot', await drawPlan(k.page));
  await k.page.locator('#hero').waitFor(); assert.equal(await k.page.locator('#fail').isVisible(), false); assert.equal(await k.meters(), '56');
});

await scene('家全体の図面は、1部屋ずつ撮るように言う', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page, { w: '10,920', d: '7,280', name: '1階' })); await k.result();
  assert.match(await k.page.locator('#failMsg').innerText(), /1部屋ずつ/);
});

await scene('2枚目で部屋が足され、撮りなおすと入れかわる', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result();
  await k.shoot('#more', await drawPlan(k.page, { w: '2,730', d: '1,820' }));
  await k.page.locator('.rooms li').nth(1).waitFor(); await k.shot('10_2部屋');
  assert.deepEqual(await k.page.locator('.rooms .name').allInnerTexts(), ['部屋', '部屋2']);
  await k.shoot('#again', await drawPlan(k.page, { w: '4,550', d: '3,640' }));
  await k.page.waitForFunction(() => document.querySelectorAll('.rooms li')[1]?.textContent.includes('4,550'));
  assert.equal(await k.page.locator('.rooms li').count(), 2);
});

await scene('スマホの「戻る」で1つ前に戻り、アプリが閉じない', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result();
  await k.tap('.rooms .edit'); await k.shot('11b_部屋を直す'); await k.page.goBack(); await k.page.locator('#roomDlg').waitFor({ state: 'hidden' });
  assert.ok(await k.page.locator('#s-result').isVisible());
  await k.tap('#zoom'); await k.shot('11_写真を大きく'); await k.page.goBack(); await k.page.locator('#picDlg').waitFor({ state: 'hidden' });
  await k.tap('#mat'); await k.fits('種類'); await k.shot('12_クロスの種類'); await k.page.locator('[name=mat][value=w1060]').tap(); await k.tap('#matOk');
  await k.page.locator('#matDlg').waitFor({ state: 'hidden' }); assert.notEqual(await k.meters(), '56');
  await k.page.goBack(); await k.page.locator('#s-home').waitFor(); await k.shot('13_前の計算');
  await k.tap('.past button'); await k.result();
  await k.shoot('#more', await drawPlan(k.page)); await k.page.locator('#s-read').waitFor(); await k.page.goBack(); await k.result();
  assert.equal(await k.page.locator('.rooms li').count(), 1);
  await k.page.goBack(); await k.page.locator('#s-home').waitFor();
});

await scene('消すと確認が出て、最後の1部屋なら最初の画面に戻る', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result();
  await k.tap('.rooms .edit'); await k.tap('#roomDel'); await k.page.locator('#delDlg').waitFor(); await k.shot('14_消す'); await k.tap('#delYes');
  await k.page.locator('#s-home').waitFor(); assert.equal(await k.page.locator('#pastBox').isVisible(), false);
});

await scene('飾り棚・間接照明の画面に行って、戻れる', async (k) => {
  await k.tap('.other a'); await k.page.locator('#s-home .huge').first().waitFor(); await k.shot('19_飾り棚の画面');
  await k.page.goBack(); await k.page.locator('#shoot').waitFor();
});

await scene('柄もの: 品番と柄の寸法を1度入れると、次からは品番を押すだけで出る', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result(); await k.shot('20_柄の入口');
  await k.tap('#pat'); await k.page.waitForTimeout(100); await k.shot('21_品番が空');
  assert.equal(await k.page.locator('#patLinks').isVisible(), false);
  await k.tap('#patOk'); assert.match(await k.page.locator('#patErr').innerText(), /品番/);
  await k.page.locator('#pC').fill('ｔｅｓｔ－００１'); await k.page.locator('#patLinks').waitFor();
  assert.equal(await k.page.locator('#lkS').getAttribute('href'), 'https://www.sangetsu.co.jp/product/detail/TEST-001/');
  await k.page.locator('#pC').focus(); await k.page.keyboard.press('Enter'); assert.equal(await k.page.evaluate(() => document.activeElement.id), 'pV');
  await k.page.keyboard.type('640'); await k.page.keyboard.press('Enter'); await k.page.keyboard.type('92'); await k.page.keyboard.press('Enter');
  assert.match(await k.page.locator('#patErr').innerText(), /cm/);
  await k.page.locator('#pV').fill('64.0'); await k.fits('品番'); await k.shot('22_品番を入れた');
  assert.equal(await k.page.locator('#patErr').isVisible(), false);
  const full = k.page.viewportSize(); await k.page.setViewportSize({ width: full.width, height: 480 });
  const ok = await k.page.locator('#patOk').boundingBox(); assert.ok(ok.y + ok.height <= 480, '決定が隠れている'); await k.page.setViewportSize(full);
  await k.tap('#patOk'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' });
  // 手計算: 12.74m ÷ 0.9 → 15枚 × 2.56m = 38.4m、予備5%で 41m。無地なら 15 × 2.5 → 40m。天井は 16m
  assert.equal(await k.meters(), '41'); assert.match(await k.page.locator('#other').innerText(), /16m/);
  assert.match(await k.page.locator('#patNote').innerText(), /1m 多く/); assert.match(await k.page.locator('.rooms').innerText(), /2\.56m を 15枚/);
  assert.match(await k.page.locator('#pat').innerText(), /タテ64cm ヨコ92cm/);
  await k.fits('柄の結果'); await k.shot('23_柄の結果');
  // 直す: ステップと天井
  await k.tap('#pat'); assert.equal(await k.page.locator('#pV').inputValue(), '64'); await k.page.locator('#pS').check(); await k.page.locator('#pH').fill('53'); await k.tap('#patOk');
  await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); assert.match(await k.page.locator('#patNote').innerText(), /53cm/); await k.shot('24_ヨコが合わない柄');
  await k.page.goBack(); await k.page.locator('#s-home').waitFor(); await k.shot('25_前の計算_柄');
  // 次の現場: 最初は無地。品番を押すだけで柄の計算になる
  await k.page.reload(); await k.shoot('#shoot', await drawPlan(k.page)); await k.result(); assert.equal(await k.meters(), '56');
  await k.tap('#pat'); await k.page.waitForTimeout(100); await k.fits('前に使った品番'); await k.shot('26_前に使った品番');
  await k.tap('#patList button'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); assert.match(await k.page.locator('#what').innerText(), /TEST-001/);
  await k.tap('#pat'); await k.tap('#patOff'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); assert.equal(await k.meters(), '56');
  // 打っても、覚えた寸法が入る。別の品番に打ちかえたら、前の寸法は残らない
  await k.tap('#pat'); await k.page.locator('#pC').fill('test001'); assert.equal(await k.page.locator('#pH').inputValue(), '53');
  await k.page.locator('#pC').fill('test002'); assert.equal(await k.page.locator('#pH').inputValue(), '');
  await k.page.goBack(); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); assert.ok(await k.page.locator('#s-result').isVisible());
});

await scene('見本帳を撮ると、品番と柄の寸法が入る(図面から数えて4回)', async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result();
  await k.tap('#pat'); await k.page.waitForTimeout(100); await k.fits('品番'); await k.shot('28_見本帳を撮る');
  await k.shoot('#patShoot', await drawLabel(k.page, LABELS[0])); await k.page.locator('#patRead').waitFor(); await k.shot('29_見本帳を読んでいる');
  await k.page.waitForFunction(() => document.getElementById('patSay').textContent.includes('見本帳と同じか'), null, { timeout: 40000 });
  assert.deepEqual([await k.page.locator('#pC').inputValue(), await k.page.locator('#pV').inputValue(), await k.page.locator('#pH').inputValue()], ['TX10245', '64', '92']);
  await k.fits('見本帳を読んだ'); await k.shot('30_見本帳を読んだ');
  await k.tap('#patOk'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); assert.equal(await k.meters(), '41'); assert.equal(k.taps(), 4);
  // 寸法の書いてないラベルと、何も写っていない写真では、数字を作らずに、入れてもらう
  await k.tap('#pat'); await k.tap('#patOff'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); await k.tap('#pat');
  await k.shoot('#patShoot', await drawLabel(k.page, LABELS[7])); await k.page.waitForFunction(() => /タテとヨコが読めません/.test(document.getElementById('patSay').textContent), null, { timeout: 40000 });
  assert.equal(await k.page.locator('#pV').inputValue(), ''); await k.shot('31_一部だけ読めた');
  await k.shoot('#patShoot', await drawBlank(k.page)); await k.page.waitForFunction(() => /^読めませんでした/.test(document.getElementById('patSay').textContent), null, { timeout: 40000 });
  // 読んでいる途中で戻っても、あとから勝手に入らない
  await k.shoot('#patShoot', await drawLabel(k.page, LABELS[0])); await k.page.goBack(); await k.page.locator('#patDlg').waitFor({ state: 'hidden' });
  await k.tap('#pat'); await k.page.waitForTimeout(3000); assert.equal(await k.page.locator('#pC').inputValue(), ''); assert.ok(await k.page.locator('#patOk').isEnabled());
});

const longRoom = async (k) => {
  await k.shoot('#shoot', await drawPlan(k.page)); await k.result(); await k.tap('.rooms .edit');
  await k.page.locator('#fName').fill('ウォークインクローゼット兼書斎スペース'); await k.page.locator('#fW').fill('13640'); await k.page.locator('#fD').fill('12730'); await k.page.locator('#fN').selectOption('12');
  await k.tap('#roomOk'); await k.page.locator('#roomDlg').waitFor({ state: 'hidden' }); await k.fits('結果');
};
await scene('小さい画面で長い名前・大きい数字でも崩れない', async (k) => {
  await k.fits('最初'); await k.shot('15_小さい画面の最初'); await longRoom(k);
  await k.page.screenshot({ path: path.join(shots, '16_小さい画面の結果.jpg'), type: 'jpeg', quality: 55, scale: 'css', fullPage: true });
}, { viewport: { width: 320, height: 568 } });

await scene('文字を大きくした端末・暗い画面でも読める', async (k) => {
  await k.page.addStyleTag({ content: 'html{font-size:150%}' });
  await k.fits('最初'); await k.shot('17_大きい文字の最初'); await longRoom(k);
  await k.tap('#pat'); await k.page.locator('#pC').fill('TEST-12345'); await k.page.locator('#pV').fill('32.1'); await k.page.locator('#pH').fill('92.5'); await k.page.locator('#pS').check();
  await k.fits('大きい文字の品番'); await k.shot('27_大きい文字の品番'); await k.tap('#patOk'); await k.page.locator('#patDlg').waitFor({ state: 'hidden' }); await k.fits('大きい文字の柄の結果');
  await k.page.screenshot({ path: path.join(shots, '18_大きい文字の結果.jpg'), type: 'jpeg', quality: 55, scale: 'css', fullPage: true });
}, { colorScheme: 'dark' });

await browser.close(); server.close();
if (process.env.SHOTS_LOG) for (const f of fs.readdirSync(shots).sort()) { console.log(`@@${f}`); for (const m of fs.readFileSync(path.join(shots, f)).toString('base64').match(/.{1,4000}/g)) console.log(`@${m}`); }
for (const [ok, name, ms, msg] of results) console.log(`${ok ? 'OK ' : 'NG '} ${name} (${(ms / 1000).toFixed(1)}秒)${msg ? `\n     ${msg.split('\n').slice(0, 14).join('\n     ')}` : ''}`);
if (results.some(([ok]) => !ok)) process.exitCode = 1;
