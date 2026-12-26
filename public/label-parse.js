/**
 * 見本帳のラベルを読んだ文字から、品番と柄リピートを拾う。画面にも写真にも触らない、ただの文字列処理。
 *
 * 読み違いを黙って通さないことを優先する。はっきりしない数字は空のままにして、人に入れてもらう。
 */
const NUM = '(\\d{1,3}(?:\\.\\d{1,2})?)(?![\\d.])';
const TATE = new RegExp(`テ[^\\d\\n]{0,3}${NUM}`);
const YOKO = new RegExp(`[ヨョ][^\\d\\n]{0,3}${NUM}`);
const CODE = /(?<![A-Za-z0-9])[A-Z]{1,4}-?\d{3,6}(?![\d.,])/g;

/** cm → mm。柄リピートとしてありえない値は 0 */
const mm = (m) => { const v = m ? Math.round(Number(m[1]) * 10) : 0; return v >= 10 && v <= 4000 ? v : 0; };

function parseOne(text) {
  const lines = String(text || '').normalize('NFKC').split('\n').map((l) => l.replace(/\s+/g, ''));
  const all = lines.join('\n');
  const codes = all.match(CODE) || [];
  return {
    code: codes.sort((a, b) => b.length - a.length)[0] || '',
    tateMm: mm(TATE.exec(all)), yokoMm: mm(YOKO.exec(all)),
    step: /ステ[ッツ]|テップ|1\/2/.test(all),
  };
}

/** 2回の読みを合わせる。片方だけ読めた数字は使い、食いちがった数字は使わない */
export function parseLabel(texts) {
  const r = texts.map(parseOne);
  const agree = (k) => { const v = [...new Set(r.map((x) => x[k]).filter(Boolean))]; return v.length === 1 ? v[0] : 0; };
  const codes = r.map((x) => x.code).filter(Boolean).sort((a, b) => b.length - a.length);
  // 頭の1字が落ちただけの違い(X10245 と TX10245)なら、長いほうが正しい
  const code = codes.length && codes.every((c) => codes[0].endsWith(c)) ? codes[0] : (r[0].code || '');
  return { code, tateMm: agree('tateMm'), yokoMm: agree('yokoMm'), step: r.some((x) => x.step) };
}
