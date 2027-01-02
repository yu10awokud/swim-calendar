// お知らせ：ホームの欄、ベルから開く一覧、編集者用の「お知らせの管理」
import { ymd } from './dates.js';
import { saveBar } from './editor.js';

const CACHE_KEY = 'swim-calendar2:notice-list';
const TARGETS = ['全部員', '現役部員', '引退部員', '幹部'];
const KINDS = ['プール', 'ブログ', 'その他'];
const PLACES = ['ホームに表示', '非表示'];
const COLUMNS = ['配信日', '対象者', '種別', '内容', '状態'];

let app = null;          // app.js から受け取る関数など
// { id, date, target, kind, text, home }。home が false のものは、ベルの一覧にだけ出す
let notices = readCache();
let rev = null;          // 読み込んだ時点の版（まだ1件も保存していなければ null）
let status = 'loading';  // 'loading' / 'ready' / 'failed'
const drafts = new Map();  // id → 登録前の内容。新しく足した行もここに入る
let loadSeq = 0;

const $ = id => document.getElementById(id);

/** 前回の内容を先に出しておく（読み込みが終わったときに、カレンダーが下へずれないように） */
function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || []; } catch (e) { return []; }
}

function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(notices)); } catch (e) { /* 保存できなくても表示はできる */ }
}

/** '2027-01-02' → '2027/1/2'。short なら '1/2' */
function dateText(date, short) {
  const [y, m, d] = date.split('-').map(Number);
  return (short ? '' : y + '/') + m + '/' + d;
}

export function initNotices(deps) {
  app = deps;
  $('noticeBtn').addEventListener('click', openList);
  $('noticeCloseBtn').addEventListener('click', closeList);
  $('noticeOverlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeList(); });
  window.addEventListener('resize', () => document.querySelectorAll('.notice-input').forEach(fitHeight));
  renderHome();
}

/** 読み込んで、開いている画面に反映する。失敗したら前回の内容のままにする */
export async function loadNotices() {
  const seq = ++loadSeq;
  try {
    const data = await app.store.loadNotices();
    if (seq !== loadSeq) return;
    notices = data.items;
    rev = data.rev;
    status = 'ready';
    saveCache();
  } catch (err) {
    if (seq !== loadSeq) return;
    console.error(err);
    if (status !== 'ready') status = 'failed';
  }
  renderHome();
  if ($('noticeOverlay').classList.contains('show')) renderList();
  if (document.body.dataset.sub === 'notice') renderNoticeAdmin();
}

function button(text, className, onClick) {
  const b = app.make('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

// ===== ホームの欄と、ベルから開く一覧 =====

function renderHome() {
  const box = $('notices');
  box.innerHTML = '';
  const list = notices.filter(n => n.home);
  if (!list.length) return;
  box.appendChild(app.make('h2', '', 'お知らせ'));
  list.forEach(n => box.appendChild(itemOf(n, true)));
}

function openList() {
  renderList();
  $('noticeOverlay').classList.add('show');
}

function closeList() { $('noticeOverlay').classList.remove('show'); }

function renderList() {
  const box = $('noticeList');
  box.innerHTML = '';
  notices.forEach(n => box.appendChild(itemOf(n)));
  if (!notices.length) appendStatus(box);
}

function appendStatus(box) {
  const text = { loading: '確認中...', ready: 'お知らせはありません', failed: '読み込めませんでした' }[status];
  box.appendChild(app.make('p', 'detail-empty', text));
  if (status === 'failed') box.appendChild(button('再試行', 'ghost-btn', loadNotices));
}

function itemOf(n, short) {
  const item = app.make('div', 'notice-item');
  item.appendChild(app.make('span', 'notice-date', dateText(n.date, short)));
  item.appendChild(app.make('span', 'notice-target', n.target));
  item.appendChild(app.make('span', 'notice-kind', n.kind));
  item.appendChild(textOf(n.text));
  return item;
}

/** お知らせの内容。URL は押せるようにする */
function textOf(text) {
  const p = app.make('p', 'notice-text');
  text.split(/(https?:\/\/[\w!?/+\-~=;.,*&@#$%()'[\]:]+)/).forEach((part, i) => {
    if (i % 2 === 0) { p.append(part); return; }
    const a = app.make('a', '', part);
    a.href = part;
    a.target = '_blank';
    a.rel = 'noopener';
    p.appendChild(a);
  });
  return p;
}

// ===== 編集者用：お知らせの管理 =====

/** 登録済みの内容に、登録前の変更を重ねたもの。新しく足した行は一番上に来る */
function rows() {
  const added = [...drafts.values()].filter(d => !notices.some(n => n.id === d.id)).reverse();
  return added.concat(notices.map(n => drafts.get(n.id) || n));
}

function change(row, patch) {
  const next = { ...(drafts.get(row.id) || row), ...patch };
  const saved = notices.find(n => n.id === row.id);
  if (saved && Object.keys(saved).every(k => saved[k] === next[k])) drafts.delete(row.id);
  else drafts.set(row.id, next);
  updateBar();
}

export function renderNoticeAdmin() {
  const box = $('editorView');
  box.innerHTML = '';
  box.appendChild(app.make('h2', '', 'お知らせの管理'));
  if (status !== 'ready') { appendStatus(box); return; }
  const tools = app.make('div', 'notice-tools');
  tools.appendChild(button('＋ お知らせを追加', 'ghost-btn', add));
  box.appendChild(tools);
  const list = rows();
  if (list.length) {
    const table = app.make('table', 'blog-list notice-table');
    const head = table.createTHead().insertRow();
    COLUMNS.concat('').forEach(t => { head.appendChild(app.make(t ? 'th' : 'td', '', t)); });
    const body = table.createTBody();
    list.forEach(n => body.appendChild(rowOf(n)));
    box.appendChild(table);
    box.querySelectorAll('.notice-input').forEach(fitHeight);
  }
  box.appendChild(saveBar('', '登録', true, save));
  updateBar();
}

function updateBar() {
  const bar = $('editorView').querySelector('.save-bar');
  if (!bar) return;
  bar.firstChild.textContent = drafts.size ? drafts.size + '件の変更' : '変更はありません';
  bar.lastChild.disabled = !drafts.size;
}

function rowOf(n) {
  const tr = app.make('tr', n.home ? '' : 'past');
  tr.dataset.id = n.id;
  const cell = el => tr.appendChild(app.make('td')).appendChild(el);
  cell(dateOf(n));
  cell(selectOf(TARGETS, n.target, '対象者', v => change(n, { target: v })));
  cell(selectOf(KINDS, n.kind, '種別', v => change(n, { kind: v })));
  const text = app.make('textarea', 'notice-input');
  text.rows = 1;
  text.maxLength = 1000;
  text.value = n.text;
  text.placeholder = '内容を入力';
  text.setAttribute('aria-label', '内容');
  text.addEventListener('input', () => { fitHeight(text); change(n, { text: text.value }); });
  cell(text);
  cell(selectOf(PLACES, PLACES[n.home ? 0 : 1], '状態', v => {
    tr.classList.toggle('past', v !== PLACES[0]);
    change(n, { home: v === PLACES[0] });
  }));
  const del = button('×', 'icon-btn', () => remove(n));
  del.setAttribute('aria-label', 'このお知らせを削除');
  cell(del);
  return tr;
}

/** 配信日。見た目は文字のまま、押すとカレンダーから選べる */
function dateOf(n) {
  const box = app.make('label', 'notice-day');
  const text = app.make('span', '', app.dateLabel(n.date));
  const input = app.make('input');
  input.type = 'date';
  input.value = n.date;
  input.setAttribute('aria-label', '配信日');
  input.addEventListener('click', () => { try { input.showPicker(); } catch (e) { /* 端末の標準の動きに任せる */ } });
  input.addEventListener('change', () => {
    if (!input.value) { input.value = (drafts.get(n.id) || n).date; return; }
    text.textContent = app.dateLabel(input.value);
    change(n, { date: input.value });
  });
  box.append(text, input);
  return box;
}

function selectOf(options, value, label, onChange) {
  const el = app.make('select', 'notice-select');
  el.setAttribute('aria-label', label);
  options.forEach(o => el.appendChild(app.make('option', '', o)));
  el.value = value;
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

/** 入力した行数に合わせて、欄の高さを伸ばす */
function fitHeight(el) {
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + el.offsetHeight - el.clientHeight + 'px';
}

function add() {
  const id = 'n' + Date.now().toString(36);
  drafts.set(id, { id, date: ymd(new Date()), target: TARGETS[0], kind: KINDS[0], text: '', home: true });
  renderNoticeAdmin();
  $('editorView').querySelector('[data-id="' + id + '"] .notice-input').focus();
}

/** 一覧を丸ごと入れ替える。保存できなかったときは、登録前の内容を残したまま最新の一覧を読み直す */
async function write(label, items, onSaved) {
  const done = await app.runWrite(label, async () => {
    await app.store.saveNotices(items, rev);
    onSaved();
    await loadNotices();
  });
  if (!done) await loadNotices();
  return done;
}

async function save() {
  const list = rows().map(n => ({ ...n, text: n.text.trim() }));
  const empty = list.find(n => !n.text);
  if (empty) {
    app.notify('内容を入力してください');
    $('editorView').querySelector('[data-id="' + empty.id + '"] .notice-input').focus();
    return;
  }
  const count = drafts.size;
  list.sort((a, b) => b.date.localeCompare(a.date));
  if (await write('登録', list, () => drafts.clear())) app.notify(count + '件のお知らせを登録しました');
}

async function remove(n) {
  const saved = notices.some(x => x.id === n.id);
  if (!saved) {
    drafts.delete(n.id);
    renderNoticeAdmin();
    return;
  }
  if (!confirm('このお知らせを削除しますか？')) return;
  if (await write('削除', notices.filter(x => x.id !== n.id), () => drafts.delete(n.id))) app.notify('削除しました');
}
