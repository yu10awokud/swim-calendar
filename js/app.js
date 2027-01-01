import { pad, ymd, parseYmd, addDays } from './dates.js';
import { HOLIDAYS } from './holidays.js';
import * as store from './store.js';
import { BLOG_URL } from './config.js';
import { initEditor, loadMasters, renderEditor } from './editor.js';

const PRESET_COLORS = ['#4f86ff', '#ff6b6b', '#f6a609', '#38b48b', '#9b6dff', '#8a8a8a'];

const EXTRA_FIELDS = ['lanes', 'meeting', 'note'];

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
                     'July', 'August', 'September', 'October', 'November', 'December'];

const state = {
  year: 0,
  month: 0,
  schedules: [],
  overrides: [],
  overrideMap: {},
  holidays: HOLIDAYS,
  view: 'home',          // 'home' / 'blog' / 'edit'
  sub: 'calendar',       // 編集者用の中の画面：'calendar' / 'pool' / 'blog' / 'master'
  selected: '',          // 詳細を表示している日
  isEditor: false,       // この端末でパスワードを入力済みか
  editing: null,
  editMaster: null,
  editDate: null,
  editIsWeekly: false,
  editHasOverride: false,
  editRev: null,         // 編集を始めた時点の予定の版
  editOverrideRev: null  // 編集を始めた時点の「この日だけ」の版
};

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

function cacheKey(year, month) { return 'swim-calendar:' + year + '-' + pad(month); }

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
  state.overrides = data.overrides;
  state.overrideMap = {};
  state.overrides.forEach(function (ov) {
    state.overrideMap[ov.masterId + '|' + ov.date] = ov;
  });
  render();
}

function showError(text) {
  document.getElementById('errorText').textContent = text;
  document.getElementById('errorBar').classList.toggle('show', !!text);
}

/** 指定した月を読み込んで表示する。成功したら true。 */
async function load(year, month) {
  const seq = ++loadSeq;
  target = { year: year, month: month };
  showLoading(true);
  try {
    const data = await store.loadMonth(year, month);
    if (seq !== loadSeq) return false; // 読み込み中に別の月へ移動した
    applyData(year, month, data);
    saveCache(year, month, data);
    showError('');
    return true;
  } catch (err) {
    if (seq !== loadSeq) return false;
    console.error(err);
    const label = year + '年' + month + '月の予定を読み込めませんでした。';
    const cached = readCache(year, month);
    if (cached) {
      applyData(year, month, cached);
      showError(label + '前回読み込んだ内容を表示しています。');
    } else {
      if (!state.year) applyData(year, month, { schedules: [], overrides: [] });
      showError(label + '通信環境を確認して、再試行してください。');
    }
    document.getElementById('retryBtn').onclick = function () { load(year, month); };
    target = { year: state.year, month: state.month };
    return false;
  } finally {
    if (seq === loadSeq) showLoading(false);
  }
}

function reload() { return load(state.year, state.month); }

function getOverride(masterId, dateStr) {
  return state.overrideMap[masterId + '|' + dateStr] || null;
}

function effective(s, dateStr) {
  if (s.recurrence !== 'weekly') return s;
  const ov = getOverride(s.id, dateStr);
  if (!ov) return s;
  const m = Object.assign({}, s);
  m.title = ov.title;
  m.place = ov.place;
  m.blogUser = ov.blogUser;
  m.time = ov.time;
  m.color = ov.color || s.color;
  // コース・集合・備考は、その日だけの指定があるときだけ上書きする
  EXTRA_FIELDS.forEach(f => { m[f] = ov[f] ?? s[f]; });
  m._hidden = ov.hidden;
  m._ovDate = dateStr;
  return m;
}

function occursOn(s, dateStr) {
  const date = parseYmd(dateStr);
  if (s.recurrence === 'weekly') {
    if (date.getDay() !== Number(s.weekday) || date < parseYmd(s.startDate)) return false;
    const ov = getOverride(s.id, dateStr);
    if (ov && ov.hidden) return false;
    return true;
  }
  if (s.type === 'event') {
    return dateStr >= s.startDate && dateStr <= (s.endDate || s.startDate);
  }

  return dateStr === s.startDate;
}

function schedulesOnDate(dateStr) {
  return state.schedules.filter(s => occursOn(s, dateStr));
}

function isMultiDay(s) {
  return s.type === 'event' && s.recurrence === 'none' &&
         s.endDate && s.endDate !== s.startDate;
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
      const practices = schedulesOnDate(dStr).filter(s => s.type === 'practice').map(s => effective(s, dStr));
      const events = schedulesOnDate(dStr).filter(s => s.type === 'event' && !isMultiDay(s)).map(s => effective(s, dStr));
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
  const today = ymd(new Date());

  // 表示中の月の日が選ばれていなければ、今日以降で最初に予定がある日を選ぶ
  if (!cells.some(c => c.inMonth && c.date === state.selected)) {
    const next = cells.find(c => c.inMonth && c.date >= today && c.blocks.length);
    const hasToday = cells.some(c => c.inMonth && c.date === today);
    state.selected = hasToday ? (next ? next.date : today) : '';
  }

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
  if (canEdit()) renderEditor(state.sub);
}

// ===== 選んだ日の詳細 =====

const DOW = ['日', '月', '火', '水', '木', '金', '土'];

function dateLabel(dateStr) {
  const d = parseYmd(dateStr);
  return (d.getMonth() + 1) + '月' + d.getDate() + '日（' + DOW[d.getDay()] + '）';
}

/** 日付を選ぶ。前後の月の日なら、その月へ移動する。 */
async function selectDay(dateStr) {
  state.selected = dateStr;
  const d = parseYmd(dateStr);
  if (d.getMonth() + 1 !== state.month) await load(d.getFullYear(), d.getMonth() + 1);
  else renderDetail(buildMonthCells());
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
  const cell = cells.find(c => c.date === state.selected);
  if (!cell) {
    box.appendChild(make('p', 'detail-empty', '日付を押すと、くわしい予定が表示されます。'));
    return;
  }

  const head = make('div', 'detail-head');
  head.appendChild(make('h2', '', dateLabel(cell.date)));
  if (cell.holiday) head.appendChild(make('span', 'detail-holiday', cell.holiday));
  box.appendChild(head);

  if (!cell.blocks.length) box.appendChild(make('p', 'detail-empty', '予定はありません。'));
  cell.blocks.forEach(b => box.appendChild(buildDetailCard(b.s || b.sched, cell.date)));

  if (canEdit()) {
    const add = make('button', 'ghost-btn detail-add', '＋ この日に予定を追加');
    add.type = 'button';
    add.addEventListener('click', () => openModalForAdd(cell.date));
    box.appendChild(add);
  }
}

function buildDetailCard(s, dateStr) {
  const card = make('article', 'detail-card');
  const practice = s.type === 'practice';
  const head = make('div', 'detail-title');
  const swatch = make('span', 'swatch');
  swatch.style.background = s.color;
  head.appendChild(swatch);
  head.appendChild(make('h3', '', practice ? (s.place || '練習') : (s.title || '(無題)')));
  card.appendChild(head);

  const rows = [
    ['期間', isMultiDay(s) ? dateLabel(s.startDate) + ' 〜 ' + dateLabel(s.endDate) : ''],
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
    edit.addEventListener('click', () => openModalForEdit(s, dateStr));
    head.appendChild(edit);
  }
  return card;
}

function blogName(s) { return (s.blogUser || '').replace(/^Ⓑ\s*/, ''); }

// ===== ブログ画面 =====

/** 表示中の月のブログ担当を一覧にする */
function renderBlog(cells) {
  const box = document.getElementById('blogView');
  box.innerHTML = '';
  if (BLOG_URL) {
    const link = make('a', 'primary-btn', 'ブログを確認する');
    link.href = BLOG_URL;
    link.target = '_blank';
    link.rel = 'noopener';
    box.appendChild(link);
  }
  box.appendChild(make('h2', '', state.month + '月のブログ担当'));

  const today = ymd(new Date());
  const list = make('ul', 'blog-list');
  let nextFound = false;
  cells.filter(c => c.inMonth).forEach(c => {
    c.blocks.filter(b => b.kind === 'practice' && b.s.blogUser).forEach(b => {
      const row = make('li', c.date < today ? 'past' : '');
      row.appendChild(make('span', 'blog-date', dateLabel(c.date)));
      row.appendChild(make('span', 'blog-name', blogName(b.s)));
      row.appendChild(make('span', 'blog-place', b.s.place));
      if (c.date >= today && !nextFound) {
        row.appendChild(make('span', 'blog-next', '次の担当'));
        nextFound = true;
      }
      list.appendChild(row);
    });
  });
  if (list.children.length) box.appendChild(list);
  else box.appendChild(make('p', 'detail-empty', 'この月のブログ担当は、まだ決まっていません。'));
}

// ===== 画面の切り替え（下のボタン） =====

let editorKnown = false; // パスワードを入力済みかどうかを調べ終えたか

function canEdit() { return state.view === 'edit' && state.isEditor; }

function showView() {
  const name = location.hash.slice(1);
  const view = ['home', 'blog', 'edit'].includes(name) ? name : 'home';
  if (view !== state.view) window.scrollTo(0, 0);
  state.view = view;
  document.body.dataset.view = view;
  document.body.dataset.sub = canEdit() ? state.sub : 'calendar';
  document.body.classList.toggle('can-edit', canEdit());
  document.querySelectorAll('#editorTabs .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === state.sub));
  document.querySelectorAll('.tabs a').forEach(a => {
    if (a.dataset.tab === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  if (state.year) {
    renderDetail(buildMonthCells());
    if (canEdit()) renderEditor(state.sub);
  }
  if (view !== 'edit' && passDone) closePassphrase(false); // 「戻る」で編集画面から離れた
  if (view === 'edit' && editorKnown && !state.isEditor && !passDone) openEditor();
}

/** パスワードを入力済みかどうかを調べて、画面に反映する */
async function refreshEditor() {
  state.isEditor = await store.isEditor();
  if (state.isEditor) await loadMasters();
  editorKnown = true;
  showView();
}

let poolOpened = false;

/** 編集者用の中の画面を切り替える。プール登録は翌月分を入れることが多いので、最初に開いたときは翌月にする。 */
function setSub(sub) {
  state.sub = sub;
  const now = new Date();
  if (sub === 'pool' && !poolOpened && state.year === now.getFullYear() && state.month === now.getMonth() + 1) changeMonth(1);
  if (sub === 'pool') poolOpened = true;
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
  const name = '部活カレンダー_' + state.year + '-' + pad(state.month) + '.jpg';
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
  overlay: null, title: null, type: 'practice', rec: 'none', color: PRESET_COLORS[0],
  scope: 'day'
};

function openModalForAdd(dateStr) {
  state.editing = null;
  state.editMaster = null;
  state.editDate = dateStr;
  state.editIsWeekly = false;
  state.editHasOverride = false;
  state.editRev = null;
  state.editOverrideRev = null;
  document.getElementById('modalTitle').textContent = '予定を追加';
  document.getElementById('deleteBtn').style.display = 'none';
  document.getElementById('revertBtn').style.display = 'none';

  setType('practice');
  setRec('none');
  setColor(PRESET_COLORS[0]);
  document.getElementById('fPool').value = '';
  document.getElementById('fTitle').value = '';
  document.getElementById('fPlace').value = '';
  document.getElementById('fBlog').value = '';
  document.getElementById('fTime').value = '';
  document.getElementById('fLanes').value = '';
  document.getElementById('fMeeting').value = '';
  document.getElementById('fNote').value = '';
  document.getElementById('fStart').value = dateStr;
  document.getElementById('fEnd').value = dateStr;

  updateScopeUI();
  showModal(true);
}

function openModalForEdit(s, dateStr) {

  const master = state.schedules.filter(function (x) { return x.id === s.id; })[0] || s;
  state.editing = s.id;
  state.editMaster = master;
  state.editDate = dateStr || s.startDate;
  state.editIsWeekly = (master.recurrence === 'weekly');
  state.editHasOverride = state.editIsWeekly && !!getOverride(s.id, state.editDate);

  const ov = getOverride(s.id, state.editDate);
  state.editRev = master._rev;
  state.editOverrideRev = ov ? ov._rev : null;

  document.getElementById('modalTitle').textContent = '予定を編集';
  document.getElementById('deleteBtn').style.display = 'inline-block';

  document.getElementById('revertBtn').style.display = state.editHasOverride ? 'inline-block' : 'none';

  setScope(state.editIsWeekly ? 'day' : 'all');

  showModal(true);
}

function fillForm(s) {
  document.getElementById('fPool').value = '';
  setType(s.type);
  setRec(s.recurrence);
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
  updateDateFields();
}

function setRec(rec) {
  modal.rec = rec;
  document.querySelectorAll('#recSeg .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.rec === rec);
  });
  updateDateFields();
}

function updateDateFields() {
  const weekly = modal.rec === 'weekly';

  const showEnd = (modal.type === 'event' && !weekly);
  document.getElementById('endWrap').style.display = showEnd ? 'block' : 'none';
  document.getElementById('weeklyHint').style.display = weekly ? 'block' : 'none';
  document.getElementById('startLabel').textContent = weekly ? '開始日（この曜日で毎週）' : '日付';
}

function setScope(scope) {
  modal.scope = scope;
  document.querySelectorAll('#scopeSeg .seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.scope === scope);
  });

  if (state.editMaster) {
    fillForm(scope === 'day' ? effective(state.editMaster, state.editDate) : state.editMaster);
  }
  updateScopeUI();
}

function updateScopeUI() {
  const weeklyEdit = !!state.editing && state.editIsWeekly;
  document.getElementById('scopeField').style.display = weeklyEdit ? 'block' : 'none';

  const dayMode = weeklyEdit && modal.scope === 'day';
  document.getElementById('typeSeg').closest('.field').style.display = dayMode ? 'none' : 'block';
  document.getElementById('recSeg').closest('.field').style.display = dayMode ? 'none' : 'block';
  document.getElementById('dateFields').style.display = dayMode ? 'none' : 'flex';

  const note = document.getElementById('dayTargetNote');
  if (dayMode) {
    note.style.display = 'block';
    note.textContent = '対象日: ' + state.editDate + '（この日だけ変更／他の週はそのまま）';
  } else {
    note.style.display = 'none';
    updateDateFields();
  }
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
          alert('他の人が先にこの予定を変更しました。最新の内容を表示しますので、もう一度操作してください。');
          showModal(false);
          await reload();
          return;
        }
        const expired = ['permission-denied', 'unauthenticated', 'auth/user-token-expired',
                         'auth/user-not-found', 'auth/user-disabled'].includes(err.code);
        if (expired && attempt === 0) {
          await store.lock();
          // パスワードが変わった可能性があるので、もう一度だけ入力してもらう
          continue;
        }
        if (err.code === 'timeout') {
          alert('通信に時間がかかりすぎています。' + label + 'できたかどうかを「更新」ボタンで確認してください。');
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

  if (state.editing && state.editIsWeekly && modal.scope === 'day') {
    const ov = {
      masterId: state.editing,
      date: state.editDate,
      title: document.getElementById('fTitle').value,
      place: document.getElementById('fPlace').value,
      blogUser: document.getElementById('fBlog').value,
      time: document.getElementById('fTime').value,
      color: modal.color,
      hidden: false
    };
    // 毎週の内容と同じなら保存しない（あとで毎週の内容を変えたときに、この日にも反映させるため）
    const extra = readExtraFields();
    EXTRA_FIELDS.forEach(f => {
      if (extra[f] !== (state.editMaster[f] || '')) ov[f] = extra[f];
    });
    const rev = state.editOverrideRev;
    runWrite('保存', () => store.saveOverride(ov, rev));
    return;
  }

  const start = document.getElementById('fStart').value;
  if (!start) { alert('日付を入力してください'); return; }

  let end = start;
  if (modal.type === 'event' && modal.rec === 'none') {
    end = document.getElementById('fEnd').value || start;
    if (end < start) { alert('終了日は開始日以降にしてください'); return; }
    if (parseYmd(end) > addDays(parseYmd(start), 730)) { alert('期間は2年以内にしてください'); return; }
  }

  const rec = {
    id: state.editing || '',
    type: modal.type,
    title: document.getElementById('fTitle').value,
    place: document.getElementById('fPlace').value,
    blogUser: document.getElementById('fBlog').value,
    time: document.getElementById('fTime').value,
    color: modal.color,
    recurrence: modal.rec,
    startDate: start,
    endDate: end,
    ...readExtraFields()
  };

  const rev = state.editRev;
  runWrite('保存', () => store.saveSchedule(rec, rev));
}

function deleteCurrent() {
  if (!state.editing) return;

  if (state.editIsWeekly && modal.scope === 'day') {
    if (!confirm('この日だけ非表示にしますか？（他の週の予定は残ります）')) return;
    const hidden = {
      masterId: state.editing, date: state.editDate,
      title: '', place: '', blogUser: '', time: '', color: '', hidden: true
    };
    const ovRev = state.editOverrideRev;
    runWrite('更新', () => store.saveOverride(hidden, ovRev));
    return;
  }

  const msg = state.editIsWeekly ? 'この毎週予定を全て削除しますか？' : 'この予定を削除しますか？';
  if (!confirm(msg)) return;
  const id = state.editing, rev = state.editRev;
  runWrite('削除', () => store.deleteSchedule(id, rev));
}

function revertOverride() {
  if (!state.editing || !state.editDate) return;
  if (!confirm('この日を毎週の初期設定に戻しますか？')) return;
  const id = state.editing, date = state.editDate, rev = state.editOverrideRev;
  runWrite('取り消し', () => store.deleteOverride(id, date, rev));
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
  document.getElementById('todayBtn').addEventListener('click', goToday);
  document.getElementById('reloadBtn').addEventListener('click', reload);
  document.getElementById('lockBtn').addEventListener('click', lockEditor);
  window.addEventListener('hashchange', showView);

  // 別の画面から戻ってきたときは、自動で最新にする（編集中は除く）
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && !writing &&
        !document.querySelector('.modal-overlay.show')) reload();
  });

  document.getElementById('passForm').addEventListener('submit', submitPassphrase);
  document.getElementById('passCancelBtn').addEventListener('click', () => closePassphrase(false));

  document.getElementById('jpgBtn').addEventListener('click', exportJpg);
  document.getElementById('exportCloseBtn').addEventListener('click', closeExport);
  document.getElementById('exportCancelBtn').addEventListener('click', closeExport);
  document.getElementById('exportOverlay').addEventListener('click', function (e) {
    if (e.target === this) closeExport();
  });

  document.getElementById('modalCloseBtn').addEventListener('click', () => showModal(false));
  document.getElementById('cancelBtn').addEventListener('click', () => showModal(false));
  document.getElementById('saveBtn').addEventListener('click', saveModal);
  document.getElementById('deleteBtn').addEventListener('click', deleteCurrent);
  document.getElementById('revertBtn').addEventListener('click', revertOverride);
  document.getElementById('modalOverlay').addEventListener('click', function (e) {
    if (e.target === this) showModal(false);
  });

  document.querySelectorAll('#typeSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => setType(b.dataset.type));
  });
  document.querySelectorAll('#recSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => setRec(b.dataset.rec));
  });
  document.querySelectorAll('#scopeSeg .seg-btn').forEach(b => {
    b.addEventListener('click', () => setScope(b.dataset.scope));
  });

  document.getElementById('fColor').addEventListener('input', function () { setColor(this.value); });
}

initColorPresets();
initEditor({
  state, store, make, dateLabel, blogName, runWrite, notify, setSub, setColor, PRESET_COLORS,
  cells: buildMonthCells,
  refresh: () => renderEditor(state.sub)
});
bindEvents();
goToday();
refreshEditor();
