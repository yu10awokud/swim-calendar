// ブログの記事タイトルから、どの日の練習についての記事かを読み取る
import { pad, parseYmd } from './dates.js';

/**
 * タイトルに書かれた日付を 'yyyy-MM-dd' の配列で返す。posted は記事の投稿日（yyyy-MM-dd）。
 * 「12月8日」「12/8」「12.8」のほか、全角の数字や、「2026/12/8」「26/12/8」のように年が付いた書き方にも対応する。
 * 書かれた年が投稿日から大きく離れているときは、年の打ち間違いとみなして月と日だけを使う。
 */
export function titleDates(title, posted) {
  const thisYear = parseYmd(posted).getFullYear();
  const text = title.replace(/<!\[CDATA\[|\]\]>/g, '').normalize('NFKC').replace(/(^|\D)(\d{2})(?=[/.-]\d{1,2}[/.-]\d{1,2}(?!\d))/g,
    (all, before, yy) => before + (Math.abs(2000 + Number(yy) - thisYear) <= 1 ? '20' + yy : yy));
  const found = [];
  const pattern = /(?:^|\D)(?:(\d{4})\s*[年/.-]\s*)?(\d{1,2})\s*[月/.-]\s*(\d{1,2})(?!\d)/g;
  for (const [, year, month, day] of text.matchAll(pattern)) {
    const written = year ? make(Number(year), month, day) : '';
    const far = !written || Math.abs(parseYmd(written) - parseYmd(posted)) > 200 * 86400000;
    const date = far ? nearest(month, day, posted) : written;
    if (date && !found.includes(date)) found.push(date);
  }
  return found;
}

function make(year, month, day) {
  const d = new Date(year, month - 1, day);
  return d.getMonth() === month - 1 && d.getDate() === Number(day) ? year + '-' + pad(month) + '-' + pad(day) : '';
}

/** 年が書かれていないときは、投稿日に一番近い年とみなす（1月に投稿した「12/26」は前の年） */
function nearest(month, day, posted) {
  const base = parseYmd(posted);
  return [-1, 0, 1].map(n => make(base.getFullYear() + n, month, day)).filter(Boolean)
    .sort((a, b) => Math.abs(parseYmd(a) - base) - Math.abs(parseYmd(b) - base))[0] || '';
}

/**
 * その練習日の記事だと、システムが最初に判定した時刻（'2027-01-08T21:14'）。分からなければ空。
 * log は GAS が記録した [[タイトル, 見つけた時刻], ...]。タイトルの日付があとから直されたときは、直したのを見つけた時刻になる。
 */
export function judgedAt(log, posted, date) {
  let at = '';
  for (const [title, time] of (log || []).slice().reverse()) {
    if (!titleDates(title, posted).includes(date)) break;
    at = time;
  }
  return at;
}
