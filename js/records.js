// ブログ担当の実績：読み込み・集計・表の表示・自動割り当て（閲覧者用と編集者用の両方で使う）
import { pad, parseYmd, ymd } from './dates.js';
import { BLOG_FROM, YEAR_START } from './config.js';

/** その日が入る1年の区切りを、始まりの年で返す（9月始まりなら、2027年1月は 2026） */
export function countingYear(date) {
  const d = typeof date === 'string' ? parseYmd(date) : date;
  return d.getMonth() + 1 >= YEAR_START ? d.getFullYear() : d.getFullYear() - 1;
}

const cache = new Map(); // 読み込んだ範囲 → { data, error }

export function clearRecords() { cache.clear(); }

/**
 * from年からto年までの区切りの担当の記録を返す。まだ読み込んでいなければ読み込みを始め、終わったら onReady を呼ぶ。
 * BLOG_FROM より前の担当は、数に入れない。
 * 返り値は { data: { names, former, entries: [{ id, date, name }] } }、{ error: true }、{}（読み込み中）のどれか。
 * names は現役、former は引退した部員の名前（どちらも名簿の順）。
 */
export function getRecords(store, from, to, onReady) {
  const key = from + '-' + to;
  if (!cache.has(key)) {
    const item = {};
    cache.set(key, item);
    const start = from + '-' + pad(YEAR_START) + '-01';
    store.loadBlogRecords(start < BLOG_FROM ? BLOG_FROM : start, ymd(new Date(to + 1, YEAR_START - 1, 0)))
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

/** 左右の矢印ではさんだ見出し。labels は [左, 右] の読み上げ用の名前 */
export function arrowHeading(make, text, labels, onStep) {
  const head = make('div', 'record-head');
  const arrow = (mark, step, label) => {
    const b = make('button', 'nav-btn', mark);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => onStep(step));
    head.appendChild(b);
  };
  arrow('‹', -1, labels[0]);
  head.appendChild(make('h2', '', text));
  arrow('›', 1, labels[1]);
  return head;
}

/** 担当実績の表（部員 × 月）。今の1年分を表示する */
export function renderRecords(box, { store, make, refresh }) {
  const now = new Date();
  const year = countingYear(now);
  const end = new Date(year + 1, YEAR_START - 1, 0);
  const title = year + '年' + YEAR_START + '月〜' + end.getFullYear() + '年' + (end.getMonth() + 1) + '月';
  const head = make('div', 'record-head');
  head.appendChild(make('h2', '', title));
  box.appendChild(head);

  const item = getRecords(store, year, year, refresh);
  if (showWaiting(box, make, item, refresh)) return;
  const { names, former, entries } = item.data;

  // 現役 → 引退の順に、担当が0回の人も並べる。名簿にない名前は、担当があるときだけ一番下に加える
  const counts = new Map(names.concat(former).map(n => [n, Array(12).fill(0)]));
  entries.forEach(e => {
    if (!counts.has(e.name)) counts.set(e.name, Array(12).fill(0));
    counts.get(e.name)[(Number(e.date.slice(5, 7)) - YEAR_START + 12) % 12]++;
  });
  if (!counts.size) {
    box.appendChild(make('p', 'detail-empty', 'この1年の担当の記録はありません。'));
    return;
  }

  const current = (now.getMonth() + 1 - YEAR_START + 12) % 12;
  const table = make('table', 'records');
  const cell = (row, tag, text, className) => { const c = make(tag, className || '', text); row.appendChild(c); return c; };
  const months = make('tr');
  cell(months, 'th', '').scope = 'col';
  for (let i = 0; i < 12; i++) {
    const month = (i + YEAR_START - 1) % 12 + 1;
    const th = cell(months, 'th', String(month), i === current ? 'is-now' : '');
    th.scope = 'col';
    th.setAttribute('aria-label', month + '月');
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
}

/**
 * 担当回数の少ない人から順に割り当てる。
 * 比べる順番は、その月の回数 → その1年の回数 → 最後に担当した日の古さ → 名簿の順。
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
          own.filter(e => countingYear(e.date) === countingYear(date)).length,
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
