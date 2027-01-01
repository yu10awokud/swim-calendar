// 日付の計算。日付は 'yyyy-MM-dd' の文字列で扱う。
export function pad(n) { return String(n).padStart(2, '0'); }
export function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
export function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }

/** その月のカレンダー（6週＝42日）の最初と最後の日 */
export function gridRange(year, month) {
  const first = new Date(year, month - 1, 1);
  const start = addDays(first, -first.getDay());
  return { start: ymd(start), end: ymd(addDays(start, 41)) };
}

/**
 * 単発の予定を、どの月のカレンダーに表示するか（例: ['2027-01', '2027-02']）。
 * 必要な月の予定だけを読み込むための目印として、予定と一緒に保存する。
 */
export function viewMonths(startDate, endDate) {
  if (startDate === endDate) return [startDate.slice(0, 7)];
  const s = parseYmd(startDate), e = parseYmd(endDate);
  const months = [];
  for (let d = new Date(s.getFullYear(), s.getMonth() - 1, 1);
       d <= new Date(e.getFullYear(), e.getMonth() + 1, 1);
       d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    const g = gridRange(d.getFullYear(), d.getMonth() + 1);
    if (startDate <= g.end && endDate >= g.start) months.push(ymd(d).slice(0, 7));
  }
  return months;
}
