import { pad, ymd, parseYmd, addDays } from './dates.js';
import { HOLIDAYS } from './holidays.js';
import * as store from './store.js';
import { BLOG_URL, BLOG_WRITE_URL } from './config.js';
import { initEditor, loadMasters, mastersLoaded, renderEditor, fillPoolSelect, blogPage, isOff } from './editor.js';
import { initHistory, renderHistory } from './history.js';
import { initNotices, loadNotices, renderNoticeAdmin } from './notices.js';
import { arrowHeading, clearRecords, countingYear, getRecords, postState, refreshRecords, renderRecords, resetRecordView } from './records.js';

const PRESET_COLORS = ['#4f86ff', '#ff6b6b', '#f6a609', '#38b48b', '#9b6dff', '#8a8a8a'];


const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
                     'July', 'August', 'September', 'October', 'November', 'December'];

const state = {
  year: 0,
  month: 0,
  schedules: [],
  later: [],             // 今月の活動予定が残っていないときだけ読み込む、来月の予定
  holidays: HOLIDAYS,
  view: 'home',          // 'home' / 'blog' / 'edit'
  sub: 'calendar',       // 編集者用の中の画面：'calendar' / 'pool' / 'blog' / 'notice' / 'history' / 'master'
  blogTab: 'list',       // ブログ画面の中の画面：'list'（担当一覧）/ 'records'（担当実績）
  posts: null,           // ブログに記事がある練習日 → 提出日時（手動の訂正を反映したもの）。読み込む前は null、読み込めなかったら false
  autoPosts: new Map(),  // 訂正を反映する前の、ブログから読み取った結果
  fixes: {},             // 手動の訂正。練習日 → 提出日時（未提出にしたときは空）
  fixRev: null,
  selected: '',          // 押して選んだ日。選んでいなければ空で、次の活動予定を表示する
  isEditor: false,       // この端末でパスワードを入力済みか
  editing: null,
  editRev: null          // 編集を始めた時点の予定の版
};

// 画面の形。css の @media と同じ幅で切り替える
const PHONE = matchMedia('(max-width: 560px)');
const PC = matchMedia('(min-width: 960px)');

let notifyTimer = null;

function showLoading(on) {
  clearTimeout(notifyTimer);
  const el = document.getElementById('loading');
  el.textContent = '処理中...';
  el.classList.toggle('show', on);
}

// ===== 読み込み =====

// 最後に表示しようとした月。読み込みに失敗したときは、表示中の月に戻す。
let target = { year: 0, month: 0 };
let loadSeq = 0;

function cacheKey(year, month) { return 'swim-calendar2:' + year + '-' + pad(month); }

function saveCache(year, month, data) {
  try { localStorage.setItem(cacheKey(year, month), JSON.stringify(data)); } catch (e) { /* 保存できなくても表示はできる */ }
}

function readCache(year, month) {
  try { return JSON.parse(localStorage.getItem(cacheKey(year, month))); } catch (e) { return null; }
}

function applyData(year, month, data) {
  state.year = year;
  state.month = month;
  state.schedules = data.schedules;
  state.later = data.later || [];
  render();
}

function showError(text) {
  document.getElementById('errorText').textContent = text;
  document.getElementById('errorBar').classList.toggle('show', !!text);
}

/** 指定した月を読み込んで表示する。成功したら true。quiet なら、読み込み中や失敗の表示を出さない。 */
async function load(year, month, quiet) {
  const seq = ++loadSeq;
  target = { year: year, month: month };
  if (!quiet) showLoading(true);
  try {
    const data = await store.loadMonth(year, month);
    if (isThisMonth(year, month) && !isInMonth(nextActivity(data.schedules), year, month)) {
      const next = new Date(year, month, 1);
      data.later = (await store.loadMonth(next.getFullYear(), next.getMonth() + 1)).schedules;
    }
    if (seq !== loadSeq) return false; // 読み込み中に別の月へ移動した
    applyData(year, month, data);
    saveCache(year, month, data);
    showError('');
    if (state.isEditor && !mastersLoaded()) showMastersError();
    return true;
  } catch (err) {
    if (seq !== loadSeq) return false;
    console.error(err);
    if (quiet) return false;
    const label = year + '年' + month + '月の予定を読み込めませんでした。';
    const cached = readCache(year, month);
    if (cached) {
      applyData(year, month, cached);
      showError(label + '前回読み込んだ内容を表示しています。');
    } else {
      if (!state.year) applyData(year, month, { schedules: [] });
      showError(label + '通信環境を確認して、再試行してください。');
    }
    document.getElementById('retryBtn').onclick = function () { load(year, month); };
    target = { year: state.year, month: state.month };
    return false;
  } finally {
    if (!quiet && seq === loadSeq) showLoading(false);
  }
}

/** 読み込み中・保存中・入力中か */
function isBusy() {
  return writing || !!document.querySelector('.modal-overlay.show, #loading.show');
}

/** 予定に加えて、お知らせ、プールや部員の登録内容も最新にする */
async function reloadAll() {
  loadNotices();
  await reload();
  if (!state.isEditor) return;
  await refreshMasters();
  showView();
}

function reload() {
  clearRecords();
  state.posts = null;
  return load(state.year, state.month);
}

function occursOn(s, dateStr) {
  if (s.type === 'event') {
    return dateStr >= s.startDate && dateStr <= (s.endDate || s.startDate);
  }

  return dateStr === s.startDate;
}

function schedulesOnDate(dateStr) {
  return state.schedules.filter(s => occursOn(s, dateStr));
}

function isInMonth(dateStr, year, month) { return dateStr.startsWith(year + '-' + pad(month)); }

function isThisMonth(year, month) { return isInMonth(ymd(new Date()), year, month); }

function isActivity(s) { return !(s.type === 'practice' && isOff(s.place)); }

/** 今日以降で、オフを除いて最初に予定がある日。なければ空 */
function nextActivity(schedules) {
  const today = ymd(new Date());
  return schedules.filter(s => isActivity(s) && (s.endDate || s.startDate) >= today)
    .map(s => s.startDate < today ? today : s.startDate).sort()[0] || '';
}

function isMultiDay(s) {
  return s.type === 'event' && s.endDate && s.endDate !== s.startDate;
}

function buildMonthCells() {

  const first = new Date(state.year, state.month - 1, 1);
  const gridStart = addDays(first, -first.getDay());
  const gridStartStr = ymd(gridStart);
  const gridEndStr = ymd(addDays(gridStart, 41));

  const mdMap = {};
  state.schedules.forEach(s => {
    if (!isMultiDay(s)) return;
    const st = s.startDate < gridStartStr ? gridStartStr : s.startDate;
    const en = (s.endDate || s.startDate) > gridEndStr ? gridEndStr : (s.endDate || s.startDate);
    if (st > gridEndStr || en < gridStartStr || st > en) return;
    const days = [];
    for (let d = parseYmd(st); ymd(d) <= en; d = addDays(d, 1)) days.push(ymd(d));
    const midStr = days[Math.floor((days.length - 1) / 2)];
    days.forEach(dStr => {
      mdMap[dStr] = { color: s.color, title: dStr === midStr ? (s.title || '') : '', sched: s };
    });
  });

  const cells = [];
  for (let i = 0; i < 42; i++) {
    const d = addDays(gridStart, i);
    const dStr = ymd(d);
    const inMonth = (d.getMonth() + 1) === state.month;
    const holiday = state.holidays[dStr] || '';
    const cell = {
      date: dStr, dayNum: d.getDate(), dow: d.getDay(),
      inMonth: inMonth, holiday: holiday, blocks: [], note: ''
    };

    if (inMonth) {

      const md = mdMap[dStr];
      const practices = schedulesOnDate(dStr).filter(s => s.type === 'practice');
      const events = schedulesOnDate(dStr).filter(s => s.type === 'event' && !isMultiDay(s));
      if (md) cell.blocks.push({ kind: 'md', color: md.color, title: md.title, sched: md.sched });
      practices.forEach(p => cell.blocks.push({ kind: 'practice', color: p.color, s: p }));
      events.forEach(e => cell.blocks.push({ kind: 'event', color: e.color, s: e }));

      cell.note = buildNoteText(holiday, practices);
    } else if (mdMap[dStr]) {

      const md = mdMap[dStr];
      cell.blocks.push({ kind: 'md', color: md.color, title: md.title, sched: md.sched });
    }
    cells.push(cell);
  }
  return cells;
}

function render() {

  document.getElementById('monthNum').textContent = state.month;
  document.getElementById('monthName').textContent = MONTH_NAMES[state.month - 1];
  document.getElementById('yearLabel').textContent = state.year;

  const cal = document.getElementById('calendar');
  cal.innerHTML = '';
  const cells = buildMonthCells();
  if (!cells.some(c => c.inMonth && c.date === state.selected)) state.selected = '';

  for (let w = 0; w < 6; w++) {
    const weekEl = document.createElement('div');
    weekEl.className = 'week';
    const grid = document.createElement('div');
    grid.className = 'week-grid';

    for (let c = 0; c < 7; c++) {
      const cell = cells[w * 7 + c];
      const blocks = cell.blocks;

      const dayEl = document.createElement('div');
      dayEl.className = 'day';
      if (cell.dow === 0) dayEl.classList.add('sun');
      if (cell.dow === 6) dayEl.classList.add('sat');
      if (cell.holiday) dayEl.classList.add('holiday');
      if (!cell.inMonth) dayEl.classList.add('other-month');
      dayEl.dataset.date = cell.date;
      dayEl.tabIndex = 0;
      dayEl.setAttribute('role', 'button');
      const pick = function () { selectDay(cell.date); };
      dayEl.addEventListener('click', pick);
      dayEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); }
      });

      const num = document.createElement('div');
      num.className = 'day-num';
      num.textContent = cell.dayNum;
      dayEl.appendChild(num);

      if (cell.note) {
        const note = document.createElement('div');
        note.className = 'day-note';
        note.textContent = cell.note;
        dayEl.appendChild(note);
      }

      if (blocks.length === 1) {
        dayEl.classList.add('filled');
        dayEl.style.background = hexToRgba(blocks[0].color, 0.16);
        dayEl.appendChild(buildCellBody(blocks[0]));
      } else if (blocks.length > 1) {
        dayEl.classList.add('multi');
        blocks.forEach(b => {
          const sub = document.createElement('div');
          sub.className = 'fill-block';
          sub.style.background = hexToRgba(b.color, 0.16);
          sub.appendChild(buildCellBody(b));
          dayEl.appendChild(sub);
        });
      }
      grid.appendChild(dayEl);
    }
    weekEl.appendChild(grid);
    cal.appendChild(weekEl);
  }
  renderDetail(cells);
  renderBlog(cells);
  if (canEdit()) renderSub();
}

// ===== 次の活動予定・選んだ日の詳細 =====

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

/** 画面に出す日付（例：1/5(火)） */
function dateLabel(dateStr) {
  const d = parseYmd(dateStr);
  return (d.getMonth() + 1) + '/' + d.getDate() + '(' + DOW[d.getDay()] + ')';
}

/** 日付を選ぶ。前後の月の日なら、その月へ移動する。 */
async function selectDay(dateStr) {
  state.selected = dateStr;
  const d = parseYmd(dateStr);
  if (d.getMonth() + 1 !== state.month) await load(d.getFullYear(), d.getMonth() + 1);
  else renderDetail(buildMonthCells());
  // パソコンでは詳細が画面の下に隠れやすいので、見える位置まで動かす
  if (matchMedia('(min-width: 960px)').matches) {
    document.getElementById('detail').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function renderDetail(cells) {
  document.querySelectorAll('.day').forEach(el => {
    el.classList.toggle('selected', el.dataset.date === state.selected);
  });
  const box = document.getElementById('detail');
  box.innerHTML = '';
  let date = state.selected;
  let items;
  if (date) {
    items = cells.find(c => c.date === date).blocks.map(b => b.s || b.sched);
  } else {
    if (!isThisMonth(state.year, state.month)) return;
    // 月をまたぐ予定は、今月と来月の両方に入っている
    const all = [...new Map(state.schedules.concat(state.later).map(s => [s.id, s])).values()];
    date = nextActivity(all);
    if (!date) return;
    items = all.filter(s => isActivity(s) && occursOn(s, date));
    box.appendChild(make('h2', '', '次の活動予定'));
  }

  const head = make('div', 'detail-head');
  head.appendChild(make('h2', '', dateLabel(date)));
  const holiday = state.holidays[date];
  if (holiday) head.appendChild(make('span', 'detail-holiday', holiday));
  box.appendChild(head);

  if (!items.length) box.appendChild(make('p', 'detail-empty', '予定はありません。'));
  items.forEach(s => box.appendChild(buildDetailCard(s)));

  if (canEdit()) {
    const add = make('button', 'ghost-btn detail-add', '＋ この日に予定を追加');
    add.type = 'button';
    add.addEventListener('click', () => openModalForAdd(date));
    box.appendChild(add);
  }
}

function buildDetailCard(s) {
  const card = make('article', 'detail-card');
  const practice = s.type === 'practice';
  const head = make('div', 'detail-title');
  const swatch = make('span', 'swatch');
  swatch.style.background = s.color;
  head.appendChild(swatch);
  head.appendChild(make('h3', '', practice ? (s.place || '練習') : (s.title || '(無題)')));
  card.appendChild(head);

  const rows = [
    ['期間', isMultiDay(s) ? [s.startDate, s.endDate].map(dateLabel).join(' 〜 ') : ''],
    ['場所', practice ? '' : s.place],
    ['時間', s.time],
    ['コース', s.lanes],
    ['集合', s.meeting],
    ['ブログ', blogName(s)],
    ['備考', s.note]
  ];
  const list = make('dl', 'detail-rows');
  rows.forEach(([label, value]) => {
    if (!value) return;
    list.appendChild(make('dt', '', label));
    list.appendChild(make('dd', '', value));
  });
  if (list.children.length) card.appendChild(list);

  if (canEdit()) {
    const edit = make('button', 'ghost-btn detail-edit', '編集');
    edit.type = 'button';
    edit.addEventListener('click', () => openModalForEdit(s));
    head.appendChild(edit);
  }
  return card;
}

function blogName(s) { return (s.blogUser || '').replace(/^Ⓑ\s*/, ''); }

// ===== ブログ画面 =====

/** ブログへのリンクと、担当一覧または担当実績を表示する */
function renderBlog(cells) {
  const box = document.getElementById('blogView');
  box.innerHTML = '';
  // 実績は、この画面を開いたときだけ読み込む
  if (state.blogTab === 'records') {
    renderRecords(box, { store, make, refresh: showView, posts: state.posts, loadPosts, retry: reload });
    return;
  }
  if (BLOG_URL) {
    const link = make('a', 'primary-btn', 'ブログを確認する');
    // 別のページが開くことを示す印。Heroicons の arrow-top-right-on-square を、小さくても見やすいように調整したもの
    // （MIT License, Copyright (c) Tailwind Labs, Inc.）
    link.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V13M7.5 16.5 21 3M15 3h6v6"/></svg>');
    link.href = BLOG_URL;
    link.target = '_blank';
    link.rel = 'noopener';
    box.appendChild(link);
  }
  if (state.view === 'blog') {
    const missing = buildMissing();
    if (missing) box.appendChild(missing);
    fitNames(box.querySelector('.missing-names'));
  }
  box.appendChild(arrowHeading(make, state.month + '月の担当一覧', ['前の月', '次の月'], changeMonth));

  const today = ymd(new Date());
  const table = make('table', 'blog-list');
  const head = table.createTHead().insertRow();
  ['日付', '氏名', '場所', '状態'].forEach(t => { head.appendChild(make('th', '', t)).scope = 'col'; });
  const list = table.createTBody();
  let nextFound = false;
  cells.filter(c => c.inMonth).forEach(c => {
    c.blocks.filter(b => b.kind === 'practice' && b.s.blogUser).forEach(b => {
      const over = c.date < today;
      const post = postState(c.date, state.posts);
      const late = post === 'missing';
      const row = make('tr', over && !late ? 'past' : '');
      row.appendChild(make('td', 'blog-date', dateLabel(c.date)));
      row.appendChild(make('td', 'blog-name', blogName(b.s)));
      row.appendChild(make('td', 'blog-place', b.s.place));
      const status = row.appendChild(make('td'));
      if (late || post === 'done') status.appendChild(make('span', late ? 'blog-state is-missing' : 'blog-state', late ? '未提出' : '提出済み'));
      if (!over && !nextFound) {
        status.appendChild(make('span', 'blog-next', '次の担当'));
        nextFound = true;
      }
      list.appendChild(row);
    });
  });
  if (list.children.length) box.appendChild(table);
  else box.appendChild(make('p', 'detail-empty', 'この月のブログ担当は、まだ決まっていません。'));
}

/** 未提出の人の名前。表示中の月に関係なく、今の1年（幹部交代から）の全員を出す。押すと担当した日が分かる。いなければ何も出さない。 */
function buildMissing() {
  if (state.posts === null) loadPosts();
  const year = countingYear(new Date());
  const records = getRecords(store, year, year, showView);
  let text = '';
  const people = new Map();
  if (state.posts === false || records.error) {
    text = '読み込めませんでした';
  } else if (!state.posts || !records.data) {
    text = '確認中...';
  } else {
    records.data.entries.slice().sort((a, b) => (a.date < b.date ? -1 : 1)).forEach(e => {
      if (postState(e.date, state.posts) === 'missing') people.set(e.name, (people.get(e.name) || []).concat(e));
    });
    if (!people.size) return null;
  }

  const box = make(text ? 'div' : 'button', text ? 'missing' : 'missing is-alert');
  box.appendChild(make('span', 'missing-label', 'ブログ未提出'));
  if (text) {
    box.appendChild(make('span', 'missing-note', text));
    if (state.posts === false || records.error) {
      const retry = make('button', 'ghost-btn', '再試行');
      retry.type = 'button';
      retry.addEventListener('click', reload);
      box.appendChild(retry);
    }
    return box;
  }
  box.type = 'button';
  const names = make('span', 'missing-names');
  [...people.keys()].forEach((name, i) => names.appendChild(make('span', '', name + (i < people.size - 1 ? '・' : ''))));
  box.appendChild(names);
  box.addEventListener('click', () => showMissing(people));
  return box;
}

/** 名前を2行までに収める。入りきらない人は「ほか○人」にまとめる（枠を押すと全員が出る） */
function fitNames(el) {
  if (!el) return;
  const limit = parseFloat(getComputedStyle(el).lineHeight) * 2 + 1;
  if (el.offsetHeight <= limit) return;
  const more = make('span');
  el.appendChild(more);
  for (let hidden = 1; el.offsetHeight > limit && el.children.length > 2; hidden++) {
    more.previousSibling.remove();
    more.textContent = 'ほか' + hidden + '人';
  }
}

/** 未提出の担当を、全員分まとめてポップアップで表示する */
function showMissing(people) {
  const list = document.getElementById('missingList');
  list.innerHTML = '';
  people.forEach((entries, name) => {
    const li = make('li');
    li.appendChild(make('b', '', name));
    li.appendChild(make('span', '', entries.map(e => dateLabel(e.date) + (e.place ? '：' + e.place : '')).join('\n')));
    list.appendChild(li);
  });
  document.getElementById('missingOverlay').classList.add('show');
}

function closeMissing() { document.getElementById('missingOverlay').classList.remove('show'); }

let postsLoading = false;

/** ブログに記事がある日を読み込む。タイトルの日付だけで判断し、書いた人や内容は見ない。quiet なら、失敗しても今の表示を残す。 */
async function loadPosts(quiet) {
  if (postsLoading) return;
  postsLoading = true;
  try {
    const { posted, fixes, rev } = await store.loadPostDates();
    const posts = new Map(posted);
    Object.entries(fixes).forEach(([date, at]) => { if (at) posts.set(date, at); else posts.delete(date); });
    Object.assign(state, { posts, autoPosts: new Map(posted), fixes, fixRev: rev });
  } catch (err) {
    console.error(err);
    if (!quiet) state.posts = false;
  }
  postsLoading = false;
  showView();
}

/** 画面の中の小さな切り替え。tabs は [値, 表示] の配列。 */
function subTabs(tabs, current, onChange) {
  const box = make('div', 'sub-tabs');
  tabs.forEach(([value, text]) => {
    const b = make('button', value === current ? 'active' : '', text);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(value === current));
    b.addEventListener('click', () => onChange(value));
    box.appendChild(b);
  });
  return box;
}

// ===== 画面の切り替え（下のボタン） =====

let editorKnown = false; // パスワードを入力済みかどうかを調べ終えたか

function canEdit() { return state.view === 'edit' && state.isEditor; }

function showView() {
  const [name, page] = location.hash.slice(1).split('/');
  const view = ['home', 'blog', 'edit'].includes(name) ? name : 'home';
  const blogTab = view === 'blog' && page === 'records' ? 'records' : 'list';
  if (view !== state.view) foldEdit(view === 'edit');
  if (view !== state.view || blogTab !== state.blogTab) {
    window.scrollTo(0, 0);
    resetRecordView();
  }
  state.view = view;
  state.blogTab = blogTab;
  document.body.dataset.view = view;
  document.body.dataset.sub = canEdit() ? state.sub : 'calendar';
  document.body.classList.toggle('can-edit', canEdit());
  // 月に関係しない画面では、月の表示と切り替えボタンを隠す
  document.body.classList.toggle('no-month', view === 'blog' ? state.blogTab === 'records'
    : canEdit() && (['master', 'notice', 'history'].includes(state.sub) || (state.sub === 'blog' && blogPage() === 'records')));
  const tab = historyInBlog() ? 'blog' : state.sub;
  document.querySelectorAll('#editorTabs .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === tab));
  renderCrumbs();
  document.querySelectorAll('.menu-sub > *').forEach(b => b.classList.toggle('active',
    b.dataset.page ? view === 'blog' && b.dataset.page === blogTab : canEdit() && b.dataset.menu === state.sub));
  document.querySelectorAll('.tabs [data-tab]').forEach(a => {
    if (a.dataset.tab === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (state.year) {
    const cells = buildMonthCells();
    renderDetail(cells);
    renderBlog(cells);
    if (canEdit()) renderSub();
  }
  if (view !== 'edit' && passDone) closePassphrase(false); // 「戻る」で編集画面から離れた
  if (view === 'edit' && editorKnown && !state.isEditor && !passDone) openEditor();
}

/** パソコンのメニューの、編集者用の項目を開閉する。ふだんは閉じ、編集者用の画面に入ると開く */
function foldEdit(open) {
  document.body.classList.toggle('edit-open', open);
  document.getElementById('editFold').setAttribute('aria-expanded', open);
}

/** スマホの更新履歴は、編集者用のタブではなく、ブログの中から開く */
function historyInBlog() { return PHONE.matches && state.sub === 'history'; }

/** ホームから今の画面までの道のり。[表示, 画面, 編集者用の中の画面] の配列。その端末で実際にたどる順に合わせる */
function trail() {
  const blog = ['ブログ', 'blog'];
  if (state.view === 'blog') {
    if (state.blogTab === 'records') return [blog, ['担当実績', 'blog/records']];
    return PC.matches ? [blog, ['担当一覧', 'blog']] : [blog]; // 担当一覧は、パソコンのメニューだけにある項目
  }
  if (!canEdit()) return [];
  const name = document.querySelector('#editorTabs [data-sub="' + state.sub + '"]').textContent;
  return [['編集者用', 'edit', 'calendar'], ...(historyInBlog() ? [['ブログ', 'edit', 'blog']] : []), [name, 'edit', state.sub]];
}

/** パンくずリスト。今の画面と、押しても同じ画面になるものは、リンクにしない */
function renderCrumbs() {
  const box = document.getElementById('crumbs');
  box.innerHTML = '';
  const steps = trail();
  if (!steps.length) return;
  const here = steps[steps.length - 1];
  const list = make('ol');
  [['ホーム', 'home'], ...steps].forEach(step => {
    const [text, hash, sub] = step;
    const same = hash === here[1] && sub === here[2];
    const el = make(same ? 'span' : 'a', '', text);
    if (step === here) el.setAttribute('aria-current', 'page');
    if (!same) {
      el.href = '#' + hash;
      el.addEventListener('click', e => {
        if (!sub && hash !== 'blog') return;
        e.preventDefault();
        if (sub) setSub(sub);
        else location.replace('#blog'); // 履歴を増やさずに戻す（スマホの「戻る」で、また担当実績が開かないように）
      });
    }
    list.appendChild(make('li')).appendChild(el);
  });
  box.appendChild(list);
}

/** 編集者用の中の画面を表示する */
function renderSub() {
  if (state.sub === 'notice') renderNoticeAdmin();
  else if (state.sub === 'history' && mastersLoaded()) renderHistory();
  else renderEditor(state.sub);
}

let wantedSub = ''; // メニューで押された編集画面。パスワードを入力したあとに開く

/** パスワードを入力済みかどうかを調べて、画面に反映する */
async function refreshEditor() {
  state.isEditor = await store.isEditor();
  if (state.isEditor) await refreshMasters();
  editorKnown = true;
  if (state.isEditor && wantedSub) setSub(wantedSub);
  else showView();
  wantedSub = '';
}

/** プール・曜日・部員の登録内容を読み込む */
async function refreshMasters() {
  try {
    await loadMasters();
  } catch (err) {
    console.error(err);
    if (isExpired(err)) {
      await store.lock();
      state.isEditor = false;
    } else showMastersError();
  }
}

function showMastersError() {
  showError('プールと部員の一覧を読み込めませんでした。通信環境を確認して、再試行してください。');
  document.getElementById('retryBtn').onclick = async () => {
    showError('');
    await refreshMasters();
    showView();
  };
}

const openedNext = new Set();

/** 一括登録は翌月分を入れることが多いので、それぞれ最初に開いたときは翌月にする */
function toNextMonth(key) {
  const now = new Date();
  if (!openedNext.has(key) && state.year === now.getFullYear() && state.month === now.getMonth() + 1) changeMonth(1);
  openedNext.add(key);
}

/** 編集者用の中の画面を切り替える */
function setSub(sub) {
  state.sub = sub;
  resetRecordView();
  if (sub === 'pool') toNextMonth('pool');
  window.scrollTo(0, 0);
  showView();
}

/** 画面の下に、終わったことを短く知らせる */
function notify(text) {
  const el = document.getElementById('loading');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

/** 編集画面を開いたときに、パスワードを入力してもらう。キャンセルしたらホームに戻る。 */
async function openEditor() {
  if (await askPassphrase()) await refreshEditor();
  else if (state.view === 'edit') location.hash = 'home';
  wantedSub = '';
}

async function lockEditor() {
  await store.lock();
  location.hash = 'home';
  await refreshEditor();
}

function buildCellBody(b) {
  const body = document.createElement('div');
  body.className = 'cell-body';

  if (b.kind === 'practice') {
    const s = b.s;
    const place = document.createElement('div');
    place.className = 'cb-place';
    place.textContent = s.place || '練習';
    place.style.color = darken(s.color);
    body.appendChild(place);
    if (s.time) {
      const time = document.createElement('div');
      time.className = 'cb-time';
      time.textContent = s.time;
      body.appendChild(time);
    }
  } else if (b.kind === 'md') {

    if (b.title) {
      const title = document.createElement('div');
      title.className = 'cb-title';
      title.textContent = b.title;
      title.style.color = darken(b.color);
      body.appendChild(title);
    }
  } else {

    const title = document.createElement('div');
    title.className = 'cb-title';
    title.textContent = (b.s.title || '(無題)');
    title.style.color = darken(b.color);
    body.appendChild(title);
  }
  return body;
}

function buildNoteText(holiday, practices) {
  const parts = [];
  if (holiday) parts.push(holiday);
  practices.forEach(p => { if (blogName(p)) parts.push('Ⓑ' + blogName(p)); });
  return parts.join('\n');
}

function hexToRgba(hex, a) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  if (!m) return 'rgba(79,134,255,' + a + ')';
  return 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + a + ')';
}

function darken(hex) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
  if (!m) return '#333';
  const f = 0.55;
  return 'rgb(' + Math.round(parseInt(m[1], 16) * f) + ',' +
                  Math.round(parseInt(m[2], 16) * f) + ',' +
                  Math.round(parseInt(m[3], 16) * f) + ')';
}

const JPG = {
  W: 2400,
  PAD: 64,
  TITLE_H: 210,
  HEAD_H: 82,
  CELL_H: 238,
  QUALITY: 0.92,
  FONT: "'Hiragino Maru Gothic ProN','Hiragino Maru Gothic Pro','Hiragino Sans','Yu Gothic','Meiryo',sans-serif"
};

function drawCalendarCanvas_() {
  const cells = buildMonthCells();
  const W = JPG.W, PAD = JPG.PAD;
  const colW = (W - PAD * 2) / 7;
  const gridTop = JPG.TITLE_H, headH = JPG.HEAD_H, cellH = JPG.CELL_H;
  const H = gridTop + headH + cellH * 6 + PAD;

  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  drawJpgTitle_(ctx, W, PAD);
  drawJpgWeekHeader_(ctx, PAD, gridTop, colW, headH);
  for (let i = 0; i < 42; i++) {
    const r = Math.floor(i / 7), c = i % 7;
    drawJpgCell_(ctx, cells[i], PAD + c * colW, gridTop + headH + r * cellH, colW, cellH);
  }
  return cv;
}

function exportJpg() {
  const name = '京府医水泳部活動予定_' + state.year + '-' + pad(state.month) + '.jpg';
  const dataUrl = drawCalendarCanvas_().toDataURL('image/jpeg', JPG.QUALITY);

  try {
    const file = new File([dataUrlToBlob_(dataUrl)], name, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] })
        .catch(function (err) {

          if (err && err.name === 'AbortError') return;
          showExportPreview_(dataUrl, name);
        });
      return;
    }
  } catch (e) {

  }

  showExportPreview_(dataUrl, name);
}

function dataUrlToBlob_(dataUrl) {
  const parts = dataUrl.split(',');
  const mime = /:(.*?);/.exec(parts[0])[1];
  const bin = atob(parts[1]);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function drawJpgTitle_(ctx, W, PAD) {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#222222';
  const baseY = 150;

  ctx.font = '800 96px ' + JPG.FONT;
  const mnum = String(state.month);
  ctx.fillText(mnum, PAD, baseY);
  const numW = ctx.measureText(mnum).width;

  ctx.font = '700 62px ' + JPG.FONT;
  ctx.fillText(MONTH_NAMES[state.month - 1], PAD + numW + 20, baseY);

  ctx.textAlign = 'right';
  ctx.font = '800 62px ' + JPG.FONT;
  ctx.fillText(String(state.year), W - PAD, baseY);
  ctx.textAlign = 'left';
}

function drawJpgWeekHeader_(ctx, PAD, top, colW, headH) {
  const labels = ['日 Sun', '月 Mon', '火 Tue', '水 Wed', '木 Thu', '金 Fri', '土 Sat'];
  for (let c = 0; c < 7; c++) {
    const x = PAD + c * colW;
    ctx.fillStyle = c === 0 ? '#e8281e' : (c === 6 ? '#2b5ed6' : '#ededed');
    ctx.fillRect(x, top, colW, headH);
    ctx.strokeStyle = '#cfd4dc';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, top, colW, headH);

    ctx.fillStyle = (c === 0 || c === 6) ? '#ffffff' : '#333333';
    ctx.font = '700 32px ' + JPG.FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labels[c], x + colW / 2, top + headH / 2);
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

function drawJpgCell_(ctx, cell, x, y, w, h) {
  const blocks = cell.blocks;
  const noteLines = cell.note ? cell.note.split('\n') : [];
  // 日付とブログ担当が入る上の帯。予定の文字はこの下に描く
  const headH = Math.max(54, 20 + noteLines.length * 27);
  const multi = blocks.length > 1;
  const areaY = multi ? y + headH : y;
  const bh = blocks.length ? (y + h - areaY) / blocks.length : 0;

  blocks.forEach((b, i) => {
    ctx.fillStyle = hexToRgba(b.color, 0.16);
    ctx.fillRect(x, areaY + i * bh, w, multi ? bh - 2 : bh);
  });

  ctx.strokeStyle = '#cfd4dc';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '700 34px ' + JPG.FONT;
  ctx.fillStyle = !cell.inMonth ? '#c3cad6'
                : (cell.holiday || cell.dow === 0) ? '#e8281e'
                : (cell.dow === 6) ? '#2b5ed6' : '#222222';
  ctx.fillText(String(cell.dayNum), x + 14, y + 12);

  if (noteLines.length) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#e8281e';
    ctx.font = '400 23px ' + JPG.FONT;
    noteLines.forEach((line, i) => {
      ctx.fillText(line, x + w - 14, y + 14 + i * 27);
    });
  }

  blocks.forEach((b, i) => {
    drawJpgCellBody_(ctx, b, x, areaY + i * bh, w, bh, multi ? 4 : headH);
  });
}

function drawJpgCellBody_(ctx, b, x, y, w, h, topPad) {
  let mainText = '', timeText = '';
  if (b.kind === 'practice') {
    mainText = b.s.place || '練習';
    timeText = b.s.time || '';
  } else if (b.kind === 'md') {
    mainText = b.title || '';
  } else {
    mainText = b.s.title || '(無題)';
  }
  if (!mainText && !timeText) return;

  const maxW = w - 26;
  const cx = x + w / 2;
  const areaY = y + topPad;
  const areaH = h - topPad - (topPad < 54 ? 6 : 12);

  // 枠に収まらないときは、収まるまで文字を小さくする
  let scale = 1, mainLines, timeLines, mainLH, timeLH, gap, totalH, mainFont, timeFont;
  for (;;) {
    mainFont = '700 ' + Math.round(40 * scale) + 'px ' + JPG.FONT;
    timeFont = '400 ' + Math.round(27 * scale) + 'px ' + JPG.FONT;
    ctx.font = mainFont;
    mainLines = mainText ? wrapJpgText_(ctx, mainText, maxW) : [];
    ctx.font = timeFont;
    timeLines = [];
    timeText.split('\n').forEach(t => {
      if (t) wrapJpgText_(ctx, t, maxW).forEach(l => timeLines.push(l));
    });
    mainLH = 47 * scale;
    timeLH = 34 * scale;
    gap = (mainLines.length && timeLines.length) ? 10 * scale : 0;
    totalH = mainLines.length * mainLH + gap + timeLines.length * timeLH;
    if (totalH <= areaH || scale <= 0.5) break;
    scale -= 0.05;
  }
  let ty = areaY + Math.max(0, (areaH - totalH) / 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = mainFont;
  ctx.fillStyle = darken(b.color);
  mainLines.forEach(l => { ctx.fillText(l, cx, ty); ty += mainLH; });

  ty += gap;
  ctx.font = timeFont;
  ctx.fillStyle = '#555555';
  timeLines.forEach(l => { ctx.fillText(l, cx, ty); ty += timeLH; });

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

function wrapJpgText_(ctx, text, maxW) {
  const lines = [];
  let cur = '';
  const chars = String(text).split('');
  for (let i = 0; i < chars.length; i++) {
    const test = cur + chars[i];
    if (cur && ctx.measureText(test).width > maxW) {
      lines.push(cur);
      cur = chars[i];
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

function showExportPreview_(dataUrl, name) {
  document.getElementById('exportImg').src = dataUrl;
  const a = document.getElementById('exportDownload');
  a.href = dataUrl;
  a.download = name;
  document.getElementById('exportName').textContent = name;
  document.getElementById('exportOverlay').classList.add('show');
}

const modal = {
  overlay: null, title: null, type: 'practice', color: PRESET_COLORS[0]
};

function openModalForAdd(dateStr) {
  state.editing = null;
  state.editRev = null;
  document.getElementById('modalTitle').textContent = '予定を追加';
  document.getElementById('deleteBtn').style.display = 'none';

  setType('practice');
  setColor(PRESET_COLORS[0]);
  document.getElementById('fPool').value = '';
  fillPoolSelect(dateStr);
  document.getElementById('fTitle').value = '';
  document.getElementById('fPlace').value = '';
  document.getElementById('fBlog').value = '';
  document.getElementById('fTime').value = '';
  document.getElementById('fLanes').value = '';
  document.getElementById('fMeeting').value = '';
  document.getElementById('fNote').value = '';
  document.getElementById('fStart').value = dateStr;
  document.getElementById('fEnd').value = dateStr;

  showModal(true);
}

function openModalForEdit(s) {
  const master = state.schedules.filter(function (x) { return x.id === s.id; })[0] || s;
  state.editing = s.id;
  state.editRev = master._rev;

  document.getElementById('modalTitle').textContent = '予定を編集';
  document.getElementById('deleteBtn').style.display = 'inline-block';

  fillForm(master);
  showModal(true);
}

function fillForm(s) {
  document.getElementById('fPool').value = '';
  fillPoolSelect(s.startDate);
  setType(s.type);
  setColor(s.color);
  document.getElementById('fTitle').value = s.title || '';
  document.getElementById('fPlace').value = s.place || '';
  document.getElementById('fBlog').value = s.blogUser || '';
  document.getElementById('fTime').value = s.time || '';
  document.getElementById('fLanes').value = s.lanes || '';
  document.getElementById('fMeeting').value = s.meeting || '';
  document.getElementById('fNote').value = s.note || '';
  document.getElementById('fStart').value = s.startDate;
  document.getElementById('fEnd').value = s.endDate || s.startDate;
}

function showModal(on) {
  document.getElementById('modalOverlay').classList.toggle('show', on);
}

function setType(type) {
  modal.type = type;
  document.querySelectorAll('#typeSeg .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.type === type);
  });
  document.getElementById('eventFields').style.display = type === 'event' ? 'block' : 'none';
  document.getElementById('lanesField').style.display = type === 'practice' ? 'block' : 'none';
  document.getElementById('poolField').style.display = type === 'practice' ? 'block' : 'none';
  document.getElementById('endWrap').style.display = type === 'event' ? 'block' : 'none';
}

function setColor(color) {
  modal.color = color;
  document.getElementById('fColor').value = color;
  document.querySelectorAll('#presetColors .preset').forEach(p => {
    p.classList.toggle('selected', p.dataset.color.toLowerCase() === color.toLowerCase());
  });
}

// ===== パスワードと書き込み =====

let passDone = null; // パスワードの入力画面が閉じたときに呼ぶ

/** パスワードを入力してもらう。正しければ true、キャンセルなら false。 */
function askPassphrase(message) {
  document.getElementById('passInput').value = '';
  document.getElementById('passError').textContent = message || '';
  document.getElementById('passOverlay').classList.add('show');
  document.getElementById('passInput').focus();
  return new Promise(function (resolve) { passDone = resolve; });
}

function closePassphrase(ok) {
  document.getElementById('passOverlay').classList.remove('show');
  document.getElementById('passInput').value = '';
  if (passDone) passDone(ok);
  passDone = null;
}

async function submitPassphrase(e) {
  e.preventDefault();
  const button = document.getElementById('passSubmitBtn');
  const errorEl = document.getElementById('passError');
  if (button.disabled) return;
  button.disabled = true;
  errorEl.textContent = '確認中...';
  try {
    await store.unlock(document.getElementById('passInput').value);
    closePassphrase(true);
  } catch (err) {
    const wrong = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found',
                   'auth/invalid-login-credentials', 'auth/missing-password'];
    if (wrong.includes(err.code)) errorEl.textContent = 'パスワードが違います。';
    else if (err.code === 'auth/too-many-requests') errorEl.textContent = '間違いが続いたため、一時的に止められています。しばらく待ってからお試しください。';
    else errorEl.textContent = '確認できませんでした。通信環境を確認して、もう一度お試しください。';
  } finally {
    button.disabled = false;
  }
}

let writing = false;

/** パスワードを確かめてから書き込み、終わったら予定を読み直す。成功したら true。失敗しても入力内容は残す。 */
/** パスワードが変わるなどして、編集できなくなったときのエラーか */
function isExpired(err) {
  return ['permission-denied', 'unauthenticated', 'auth/user-token-expired',
          'auth/user-not-found', 'auth/user-disabled'].includes(err.code);
}

async function runWrite(label, write) {
  if (writing) return;
  writing = true;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!(await store.isEditor())) {
        const message = attempt ? 'パスワードが変更されています。新しいパスワードを入力してください。' : '';
        if (!(await askPassphrase(message))) return;
      }
      showLoading(true);
      try {
        await write();
        showModal(false);
        await reload();
        return true;
      } catch (err) {
        console.error(err);
        if (err.code === 'conflict') {
          alert('他の人が先に変更しました。最新の内容を表示しますので、もう一度操作してください。');
          showModal(false);
          await reload();
          return;
        }
        const expired = isExpired(err);
        if (expired && attempt === 0) {
          await store.lock();
          // パスワードが変わった可能性があるので、もう一度だけ入力してもらう
          continue;
        }
        if (err.code === 'timeout') {
          alert('通信に時間がかかりすぎています。' + label + 'できたかどうかを、ページを再読み込みして確認してください。');
        } else if (expired) {
          alert(label + 'できませんでした。文字数が多すぎないか確認してください。');
        } else {
          alert(label + 'に失敗しました。通信環境を確認して、もう一度お試しください。');
        }
        return;
      } finally {
        showLoading(false);
      }
    }
  } finally {
    writing = false;
  }
}

function readExtraFields() {
  return {
    lanes: document.getElementById('fLanes').value,
    meeting: document.getElementById('fMeeting').value,
    note: document.getElementById('fNote').value
  };
}

function saveModal() {
  const start = document.getElementById('fStart').value;
  if (!start) { alert('日付を入力してください'); return; }

  let end = start;
  if (modal.type === 'event') {
    end = document.getElementById('fEnd').value || start;
    if (end < start) { alert('終了日は開始日以降にしてください'); return; }
    if (parseYmd(end) > addDays(parseYmd(start), 730)) { alert('期間は2年以内にしてください'); return; }
  }

  const before = state.schedules.find(s => s.id === state.editing) || {};
  const place = document.getElementById('fPlace').value;
  const rec = {
    id: state.editing || '',
    bulk: !!before.bulk,
    type: modal.type,
    title: document.getElementById('fTitle').value,
    place: place,
    // オフにした日は、ブログ担当も外す
    blogUser: modal.type === 'practice' && isOff(place) ? '' : document.getElementById('fBlog').value,
    time: document.getElementById('fTime').value,
    color: modal.color,
    startDate: start,
    endDate: end,
    ...readExtraFields()
  };

  const rev = state.editRev;
  runWrite('保存', () => store.saveSchedule(rec, rev));
}

function deleteCurrent() {
  if (!state.editing) return;

  if (!confirm('この予定を削除しますか？')) return;
  const id = state.editing, rev = state.editRev;
  runWrite('削除', () => store.deleteSchedule(id, rev));
}

function closeExport() {
  document.getElementById('exportOverlay').classList.remove('show');
}

function changeMonth(delta) {
  let m = target.month + delta;
  let y = target.year;
  if (m < 1) { m = 12; y--; }
  if (m > 12) { m = 1; y++; }
  load(y, m);
}

function goToday() {
  state.selected = '';
  const now = new Date();
  load(now.getFullYear(), now.getMonth() + 1);
}

function initColorPresets() {
  const box = document.getElementById('presetColors');
  PRESET_COLORS.forEach(c => {
    const p = document.createElement('div');
    p.className = 'preset';
    p.style.background = c;
    p.dataset.color = c;
    p.addEventListener('click', function () { setColor(c); });
    box.appendChild(p);
  });
}

function bindEvents() {
  document.getElementById('prevMonth').addEventListener('click', () => changeMonth(-1));
  document.getElementById('nextMonth').addEventListener('click', () => changeMonth(1));
  document.getElementById('brandBtn').addEventListener('click', goToday);
  // 押したマークを動かす
  document.querySelectorAll('.tabs [data-tab]').forEach(a => a.addEventListener('click', function () {
    a.classList.remove('play');
    void a.offsetWidth; // 続けて押したときも、最初から動かす
    a.classList.add('play');
  }));
  // ホームを表示中に「ホーム」を押しても、今月と次の活動予定に戻る
  document.querySelector('[data-tab=home]').addEventListener('click', function () {
    if (state.view === 'home') goToday();
  });
  // パソコンの左のメニュー
  document.getElementById('menuBtn').addEventListener('click', function () {
    this.setAttribute('aria-expanded', document.body.classList.toggle('menu-open'));
  });
  document.getElementById('editFold').addEventListener('click', () => foldEdit(!document.body.classList.contains('edit-open')));
  document.getElementById('topBrandBtn').addEventListener('click', function () {
    location.hash = 'home';
    goToday();
  });
  document.querySelectorAll('[data-menu]').forEach(b => b.addEventListener('click', function () {
    if (!state.isEditor) wantedSub = b.dataset.menu;
    location.hash = 'edit';
    if (state.isEditor) setSub(b.dataset.menu);
  }));
  document.getElementById('lockBtn').addEventListener('click', lockEditor);
  document.getElementById('masterBtn').addEventListener('click', () => setSub('master'));
  document.getElementById('historyBtn').addEventListener('click', () => setSub('history'));
  [PHONE, PC].forEach(size => size.addEventListener('change', showView));
  document.getElementById('recordsBtn').addEventListener('click', () => { location.hash = 'blog/records'; });
  window.addEventListener('hashchange', showView);

  // 別の画面から戻ってきたときは、自動で最新にする（編集中は除く）
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    touchedAt = Date.now();
    resting = false;
    if (!isBusy()) reloadAll();
  });
  // 開いたままのときも、5分ごとに最新にする（選んでいる途中の画面は除く）。
  // Firebase の無料枠は読み込みの回数で決まるので、10分さわらなければ休み、次にさわったときに最新にする
  let touchedAt = Date.now();
  let resting = false;
  const canRefresh = () => document.visibilityState === 'visible' && !isBusy() &&
    state.view !== 'edit' && state.blogTab === 'list';
  const refresh = async () => {
    if (!canRefresh()) return;
    await Promise.allSettled([loadPosts(true), refreshRecords(store), loadNotices()]);
    if (canRefresh()) load(state.year, state.month, true);
  };
  setInterval(() => {
    resting = Date.now() - touchedAt >= 10 * 60 * 1000;
    if (!resting) refresh();
  }, 5 * 60 * 1000);
  ['click', 'keydown', 'scroll'].forEach(type => document.addEventListener(type, () => {
    touchedAt = Date.now();
    if (!resting) return;
    resting = false;
    refresh();
  }, { capture: true, passive: true }));

  document.getElementById('passForm').addEventListener('submit', submitPassphrase);
  document.getElementById('passCancelBtn').addEventListener('click', () => closePassphrase(false));

  document.getElementById('jpgBtn').addEventListener('click', exportJpg);
  document.getElementById('exportCloseBtn').addEventListener('click', closeExport);
  document.getElementById('exportCancelBtn').addEventListener('click', closeExport);
  document.getElementById('exportOverlay').addEventListener('click', function (e) {
    if (e.target === this) closeExport();
  });

  document.getElementById('writeBtn').href = BLOG_WRITE_URL;
  document.getElementById('missingCloseBtn').addEventListener('click', closeMissing);
  document.getElementById('missingOverlay').addEventListener('click', function (e) {
    if (e.target === this) closeMissing();
  });

  document.getElementById('modalCloseBtn').addEventListener('click', () => showModal(false));
  document.getElementById('cancelBtn').addEventListener('click', () => showModal(false));
  document.getElementById('saveBtn').addEventListener('click', saveModal);
  document.getElementById('deleteBtn').addEventListener('click', deleteCurrent);
  document.getElementById('modalOverlay').addEventListener('click', function (e) {
    if (e.target === this) showModal(false);
  });

  document.querySelectorAll('#typeSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => setType(b.dataset.type));
  });
  // 日付を変えたら、その曜日のプールが上に来るように並べ直す
  document.getElementById('fStart').addEventListener('change', function () { fillPoolSelect(this.value); });

  document.getElementById('fColor').addEventListener('input', function () { setColor(this.value); });
}

initColorPresets();
initEditor({
  state, store, make, dateLabel, blogName, runWrite, notify, lockEditor, changeMonth, setSub, setColor, subTabs, toNextMonth, showView, loadPosts, reload, PRESET_COLORS,
  cells: buildMonthCells,
  refresh: renderSub
});
initNotices({ store, make, dateLabel, runWrite, notify });
initHistory({ state, store, make, dateLabel, runWrite, notify, showView, loadPosts, reload });
bindEvents();
goToday();
loadNotices();
refreshEditor();
