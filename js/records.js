// ブログ担当の実績：読み込み・集計・表の表示・自動割り当て（閲覧者用と編集者用の両方で使う）
import { addDays, pad, parseYmd, ymd } from './dates.js';
import { BLOG_FROM, YEAR_START } from './config.js';

/** その日が入る1年の区切りを、始まりの年で返す（9月始まりなら、2027年1月は 2026） */
export function countingYear(date) {
  const d = typeof date === 'string' ? parseYmd(date) : date;
  return d.getMonth() + 1 >= YEAR_START ? d.getFullYear() : d.getFullYear() - 1;
}

const cache = new Map(); // 読み込んだ範囲 → { data, error }

export function clearRecords() { cache.clear(); }

function fetchRecords(store, from, to) {
  const start = from + '-' + pad(YEAR_START) + '-01';
  return store.loadBlogRecords(start < BLOG_FROM ? BLOG_FROM : start, ymd(new Date(to + 1, YEAR_START - 1, 0)));
}

/** 表示中の内容を残したまま、読み込み済みの記録を最新にする */
export function refreshRecords(store) {
  return Promise.all([...cache].filter(([, item]) => item.data).map(async ([key, item]) => {
    item.data = await fetchRecords(store, ...key.split('-').map(Number));
  }));
}

/**
 * from年からto年までの区切りの担当の記録を返す。まだ読み込んでいなければ読み込みを始め、終わったら onReady を呼ぶ。
 * BLOG_FROM より前の担当は、数に入れない。
 * 返り値は { data: { names, former, entries: [{ id, rev, date, place, name }] } }、{ error: true }、{}（読み込み中）のどれか。
 * names は現役、former は引退した部員の名前（どちらも名簿の順）。
 */
export function getRecords(store, from, to, onReady) {
  const key = from + '-' + to;
  if (!cache.has(key)) {
    const item = {};
    cache.set(key, item);
    fetchRecords(store, from, to)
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

/**
 * その日の担当のブログの状態。posts は記事がある日の Map。
 * 'done'（提出済み）/ 'missing'（未提出）/ 'later'（まだ提出の期限前）/ ''（判定しない・できない）
 * 期限は練習の翌日いっぱい。1/7 の担当は、1/8 の 23:59 までに記事がなければ、1/9 から未提出になる。
 */
export function postState(date, posts) {
  const today = ymd(new Date());
  if (!posts || date < BLOG_FROM) return '';
  if (posts.has(date) && date <= today) return 'done';
  return ymd(addDays(parseYmd(date), 1)) < today ? 'missing' : 'later';
}

/**
 * 担当実績の表に出す行を返す。[{ name, former, months: [12か月分の { done, missing, later }], total }]
 * range は 'active'（現役）/ 'all'（全員）/ 'former'（引退）、person は絞り込み（'' はすべて）、
 * status は ''（すべて）/ 'done'（提出済み）/ 'missing'（未提出）で、選んだときは当てはまる担当がある人だけを返す。
 * order は ''（名簿順）/ 'desc'（多い順）/ 'asc'（少ない順）。同じ回数の人は名簿順に並べる。
 */
export function recordRows({ names, former, entries }, posts, { range, person, status, order }) {
  // 名簿にない名前は「全部員」のときだけ、一番下に加える
  const others = [...new Set(entries.map(e => e.name))].filter(n => !names.includes(n) && !former.includes(n));
  const people = range === 'active' ? names : range === 'former' ? former : [...names, ...former, ...others];
  const rows = people.filter(n => !person || n === person).map(name => {
    const months = Array.from({ length: 12 }, () => ({ done: 0, missing: 0, later: 0 }));
    let total = 0;
    entries.filter(e => e.name === name).forEach(e => {
      const s = postState(e.date, posts);
      if (!s || (status && s !== status)) return;
      months[(Number(e.date.slice(5, 7)) - YEAR_START + 12) % 12][s]++;
      total++;
    });
    return { name, former: !names.includes(name), months, total };
  }).filter(r => !status || r.total);
  if (order) rows.sort((a, b) => (order === 'desc' ? b.total - a.total : a.total - b.total));
  return rows;
}

// 表の絞り込みと並び順。画面を開くたびに、全部員・名簿順に戻す
const shown = {};
export function resetRecordView() { Object.assign(shown, { range: 'all', person: '', status: '', order: '' }); }
resetRecordView();

/** 担当実績の表（部員 × 月）。今の1年分を表示する。posts は記事がある日の Map（null は読み込み前、false は失敗） */
export function renderRecords(box, { store, make, refresh, posts, loadPosts, retry }) {
  const now = new Date();
  const year = countingYear(now);
  const item = getRecords(store, year, year, refresh);
  if (posts === null) loadPosts();
  if (showWaiting(box, make, posts ? item : { error: posts === false || item.error }, retry)) return;
  const area = make('div');
  box.appendChild(area);

  const draw = () => {
    area.innerHTML = '';
    area.appendChild(recordControls(make, item.data, key => {
      draw();
      const el = area.querySelector('[data-key="' + key + '"]');
      if (el) el.focus({ preventScroll: true });
    }));

    const end = new Date(year + 1, YEAR_START - 1, 0);
    const head = make('div', 'record-head');
    head.appendChild(make('h2', '', year + '年' + YEAR_START + '月〜' + end.getFullYear() + '年' + (end.getMonth() + 1) + '月'));
    area.appendChild(head);

    const rows = recordRows(item.data, posts, shown);
    area.appendChild(rows.length ? recordTable(make, rows, (now.getMonth() + 1 - YEAR_START + 12) % 12)
      : make('p', 'detail-empty', '当てはまる部員はいません。'));
  };
  draw();
}

/** 範囲の切り替えと、担当者・状態・並び順のプルダウン。変わったら onChange(変えた項目) を呼ぶ。 */
function recordControls(make, data, onChange) {
  const box = make('div', 'record-controls');
  const seg = make('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', '表示する部員');
  [['all', '全部員'], ['active', '現役部員'], ['former', '引退部員']].forEach(([value, text]) => {
    const b = make('button', 'seg-btn' + (shown.range === value ? ' active' : ''), text);
    b.type = 'button';
    b.dataset.key = 'range-' + value;
    b.setAttribute('aria-pressed', String(shown.range === value));
    b.addEventListener('click', () => { shown.range = value; onChange(b.dataset.key); });
    seg.appendChild(b);
  });
  box.appendChild(seg);

  const people = recordRows(data, null, { range: shown.range }).map(r => r.name);
  const row = make('div', 'record-filters');
  [
    ['person', '担当者', [['', 'すべて']].concat(people.map(n => [n, n]))],
    ['status', '状態', [['', 'すべて'], ['done', '提出済み'], ['missing', '未提出']]],
    ['order', '並び順', [['', '名簿順'], ['desc', '多い順'], ['asc', '少ない順']]]
  ].forEach(([key, text, options]) => {
    if (!options.some(o => o[0] === shown[key])) shown[key] = ''; // 範囲を変えて、選んでいた人がいなくなったとき
    const label = make('label');
    label.appendChild(make('span', '', text));
    const select = make('select', 'select' + (key !== 'order' && shown[key] ? ' is-on' : ''));
    select.dataset.key = key;
    options.forEach(([value, name]) => {
      const o = make('option', '', name);
      o.value = value;
      select.appendChild(o);
    });
    select.value = shown[key];
    select.addEventListener('change', () => { shown[key] = select.value; onChange(key); });
    label.appendChild(select);
    row.appendChild(label);
  });
  box.appendChild(row);
  return box;
}

// 1つのマスに並べる順。黒・赤・灰色の数字で表示する
const STATES = [['done', '提出済み'], ['missing', '未提出'], ['later', '期限前']];

function recordTable(make, rows, current) {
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
  rows.forEach(r => {
    const row = make('tr', r.former ? 'is-former' : '');
    cell(row, 'th', r.name).scope = 'row';
    r.months.forEach((n, i) => {
      const td = cell(row, 'td', '', i === current ? 'is-now' : '');
      STATES.filter(([key]) => n[key]).forEach(([key, text]) => {
        const num = make('span', 'is-' + key, String(n[key]));
        num.title = text;
        td.appendChild(num);
      });
    });
    cell(row, 'td', String(r.total), 'total');
    body.appendChild(row);
  });
  table.appendChild(body);
  return table;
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
