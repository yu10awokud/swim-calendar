// ブログ担当の実績：読み込み・集計・表の表示・自動割り当て（閲覧者用と編集者用の両方で使う）
import { parseYmd } from './dates.js';

/** その日が入る年度（4月始まり） */
export function fiscalYear(date) {
  const d = typeof date === 'string' ? parseYmd(date) : date;
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
}

const cache = new Map(); // 読み込んだ範囲 → { data, error }

export function clearRecords() { cache.clear(); }

/**
 * from年度からto年度までの担当の記録を返す。まだ読み込んでいなければ読み込みを始め、終わったら onReady を呼ぶ。
 * 返り値は { data: { names, entries: [{ id, date, name }] } }、{ error: true }、{}（読み込み中）のどれか。
 */
export function getRecords(store, from, to, onReady) {
  const key = from + '-' + to;
  if (!cache.has(key)) {
    const item = {};
    cache.set(key, item);
    store.loadBlogRecords(from + '-04-01', (to + 1) + '-03-31')
      .then(data => { item.data = data; }, err => { console.error(err); item.error = true; })
      .then(onReady);
  }
  return cache.get(key);
}

/** 読み込み中・失敗のときの表示。表示したら true。 */
export function showWaiting(box, make, item, onRetry) {
  if (item.data) return false;
  box.appendChild(make('p', 'detail-empty', item.error ? '担当の記録を読み込めませんでした。' : '読み込み中...'));
  if (item.error) {
    const b = make('button', 'ghost-btn', '再試行');
    b.type = 'button';
    b.addEventListener('click', () => { clearRecords(); onRetry(); });
    box.appendChild(b);
  }
  return true;
}

let shownYear = fiscalYear(new Date());

/** 担当実績の表（部員 × 月） */
export function renderRecords(box, { store, make, refresh }) {
  const head = make('div', 'record-head');
  head.appendChild(make('h2', '', shownYear + '年度の担当回数'));
  [['‹', -1, '前の年度'], ['›', 1, '次の年度']].forEach(([text, step, label]) => {
    const b = make('button', 'nav-btn', text);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => { shownYear += step; refresh(); });
    head.appendChild(b);
  });
  box.appendChild(head);

  const item = getRecords(store, shownYear, shownYear, refresh);
  if (showWaiting(box, make, item, refresh)) return;
  const { names, entries } = item.data;

  // 今の部員を先に並べ、引退した人などは、その年度に担当があるときだけ下に加える
  const counts = new Map(names.map(n => [n, Array(12).fill(0)]));
  entries.forEach(e => {
    if (!counts.has(e.name)) counts.set(e.name, Array(12).fill(0));
    counts.get(e.name)[(Number(e.date.slice(5, 7)) + 8) % 12]++;
  });
  if (!counts.size) {
    box.appendChild(make('p', 'detail-empty', 'この年度の担当の記録はありません。'));
    return;
  }

  const now = new Date();
  const current = fiscalYear(now) === shownYear ? (now.getMonth() + 9) % 12 : -1;
  const table = make('table', 'records');
  const cell = (row, tag, text, className) => { const c = make(tag, className || '', text); row.appendChild(c); return c; };
  const months = make('tr');
  cell(months, 'th', '').scope = 'col';
  for (let i = 0; i < 12; i++) {
    const th = cell(months, 'th', String((i + 3) % 12 + 1), i === current ? 'is-now' : '');
    th.scope = 'col';
    th.setAttribute('aria-label', (i + 3) % 12 + 1 + '月');
  }
  cell(months, 'th', '計').scope = 'col';
  const thead = make('thead');
  thead.appendChild(months);
  table.appendChild(thead);

  const body = make('tbody');
  counts.forEach((list, name) => {
    const row = make('tr', names.includes(name) ? '' : 'is-former');
    cell(row, 'th', name).scope = 'row';
    list.forEach((n, i) => cell(row, 'td', n ? String(n) : '', i === current ? 'is-now' : ''));
    cell(row, 'td', String(list.reduce((a, b) => a + b, 0)), 'total');
    body.appendChild(row);
  });
  table.appendChild(body);
  box.appendChild(table);
  box.appendChild(make('p', 'hint', '数字は月ごとの回数です。これからの担当予定も含みます。'));
}

/**
 * 担当回数の少ない人から順に割り当てる。
 * 比べる順番は、その月の回数 → その年度の回数 → 最後に担当した日の古さ → 名簿の順。
 * （その月の回数を先に比べるのは、入部したばかりの人に同じ月の担当が続かないようにするため）
 */
export function autoAssign(dates, names, entries) {
  const done = entries.slice();
  const result = {};
  if (!names.length) return result;
  dates.slice().sort().forEach(date => {
    const scored = names.map(name => {
      const own = done.filter(e => e.name === name);
      return {
        name,
        score: [
          own.filter(e => e.date.slice(0, 7) === date.slice(0, 7)).length,
          own.filter(e => fiscalYear(e.date) === fiscalYear(date)).length,
          own.reduce((last, e) => (e.date > last ? e.date : last), '')
        ]
      };
    });
    scored.sort((a, b) => {
      const i = a.score.findIndex((v, k) => v !== b.score[k]);
      return i < 0 ? 0 : a.score[i] < b.score[i] ? -1 : 1;
    });
    result[date] = scored[0].name;
    done.push({ date, name: scored[0].name });
  });
  return result;
}
