/** 試験用の見本帳ラベル。品番も寸法も架空。並べ方だけ、よくある書き方をまねる */
export const LABELS = [
  { want: ['TX10245', 640, 920, false], lines: ['TX10245', '巾92cm×50m巻', 'リピート タテ64cm ヨコ92cm'] },
  { want: ['TX-3081', 530, 460, true], lines: ['TX-3081', '有効巾 92cm', 'リピート タテ 53.0cm ヨコ 46.0cm', 'ステップ柄合せ'] },
  { want: ['XB2207', 321, 925, false], lines: ['XB2207  不燃', '92.5cm×50m乱', 'リピート タテ32.1cm ヨコ92.5cm', 'エンボスリピート'] },
  { want: ['QL5519', 642, 920, true], lines: ['QL5519', '巾 92cm  1,000円/m', 'リピート/タテ64.2cm・ヨコ92.0cm(1/2ステップ)'], photo: 'dark' },
  { want: ['TX10246', 900, 925, true], lines: ['TX10246  規格 92.5cm×50m', '柄リピート タテ90cm×ヨコ92.5cm ステップ'], font: 40 },
  { want: ['WZ80331', 640, 463, false], lines: ['WZ80331', 'タテ 64cm', 'ヨコ 46.3cm', '巾 92.5cm'], tilt: 3 },
  { want: ['RQ7781', 760, 920, false], lines: ['品番 RQ7781', 'リピート(cm) タテ76 ヨコ92'], font: 64 },
  { want: ['TX10247', 0, 0, false], lines: ['TX10247', '巾92cm×50m巻', '防火 1-4  F☆☆☆☆'] },
];
export async function drawLabel(page, { lines, font = 52, tilt = 1, photo = true }) {
  const b64 = await page.evaluate(({ lines, font, tilt, photo }) => {
    const W = 1800, H = 1100; const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
    x.fillStyle = '#cfc8b8'; x.fillRect(0, 0, W, H); x.translate(W / 2, H / 2); x.rotate((tilt * Math.PI) / 180); x.translate(-W / 2, -H / 2);
    x.fillStyle = '#f7f5ef'; x.fillRect(140, 160, W - 280, H - 320); x.filter = 'blur(0.8px)'; x.fillStyle = '#2b2b2b'; x.textAlign = 'left';
    lines.forEach((t, i) => { x.font = `${i ? 400 : 700} ${i ? font : font * 1.3}px "Noto Sans CJK JP", sans-serif`; x.fillText(t, 230, 320 + i * font * 1.9); });
    x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'none'; const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, `rgba(0,0,0,${photo === 'dark' ? 0.55 : 0.25})`); g.addColorStop(0.7, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W, H);
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  }, { lines, font, tilt, photo });
  return { name: 'label.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(b64, 'base64') };
}
