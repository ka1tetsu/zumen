/** 通し試験で「撮った写真」として使う図面を作る。どれも架空の部屋 */
export async function drawPlan(page, { w = '3,640', d = '2,730', ch = 'CH=2,400', name = '洋室', photo = true, font = 52, tilt = 0.7, parts = false } = {}) {
  const b64 = await page.evaluate(({ w, d, ch, name, photo, font, tilt, parts }) => {
    const W = 2400, H = 1800; const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = photo ? '#efe9da' : '#fff'; x.fillRect(0, 0, W, H);
    if (photo) { x.translate(W / 2, H / 2); x.rotate((tilt * Math.PI) / 180); if (photo === 'far') x.scale(0.65, 0.65); x.translate(-W / 2, -H / 2); x.filter = 'blur(0.7px)'; }
    x.strokeStyle = x.fillStyle = '#2b2b2b';
    x.lineWidth = 16; x.strokeRect(620, 380, 1300, 975);
    x.fillStyle = photo ? '#efe9da' : '#fff'; x.fillRect(1000, 368, 520, 24); x.fillRect(760, 1343, 230, 24); x.fillStyle = '#2b2b2b';
    x.lineWidth = 3; x.strokeRect(1000, 370, 520, 20); x.beginPath(); x.arc(760, 1355, 230, -Math.PI / 2, 0); x.stroke();
    const line = (a, b, e, f) => { x.beginPath(); x.moveTo(a, b); x.lineTo(e, f); x.stroke(); };
    line(620, 1500, 1920, 1500); line(620, 1400, 620, 1520); line(1920, 1400, 1920, 1520);
    line(480, 380, 480, 1355); line(460, 380, 600, 380); line(460, 1355, 600, 1355);
    x.font = `${font}px sans-serif`; x.textAlign = 'center';
    x.fillText(w, 1270, 1482);
    x.save(); x.translate(462, 868); x.rotate(-Math.PI / 2); x.fillText(d, 0, 0); x.restore();
    if (parts) {   // 内訳の寸法(窓の両わきと窓)を、外側の寸法より内側に並べる
      line(620, 1420, 1920, 1420); x.fillText('910', 800, 1408); x.fillText('1,820', 1270, 1408); x.fillText('910', 1740, 1408);
    }
    x.fillText(name, 1270, 840); if (ch) x.fillText(ch, 1270, 930);
    x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none';
    if (photo) { const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, 'rgba(0,0,0,.28)'); g.addColorStop(.6, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H); }
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  }, { w, d, ch, name, photo, font, tilt, parts });
  return { name: 'zumen.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
export async function drawBlank(page) {
  const b64 = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 1200; c.height = 900; const x = c.getContext('2d'); x.fillStyle = '#ddd'; x.fillRect(0, 0, 1200, 900); return c.toDataURL('image/jpeg').split(',')[1]; });
  return { name: 'blank.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
