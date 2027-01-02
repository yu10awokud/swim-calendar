// お知らせ：ホームの欄、ベルから開く一覧、編集者用の「お知らせの管理」
import { ymd } from './dates.js';

const CACHE_KEY = 'swim-calendar2:notices';
const SHOW = [['home', 'ホームに表示'], ['list', '一覧のみ'], ['hidden', '非表示']];

let app = null;         // app.js から受け取る関数など
let notices = readCache();
let status = 'loading'; // 'loading' / 'ready' / 'failed'
let editing = null;     // 編集中のお知らせ。新しく追加するときは null
let loadSeq = 0;

const $ = id => document.getElementById(id);

/** 前回の内容を先に出しておく（読み込みが終わったときに、カレンダーが下へずれないように） */
function readCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || []; } catch (e) { return []; }
}

function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(opened())); } catch (e) { /* 保存できなくても表示はできる */ }
}

/** 誰でも見られるお知らせ（「非表示」以外） */
function opened() { return notices.filter(n => n.show !== 'hidden'); }

/** '2027-01-02' → '2027/1/2'。short なら '1/2' */
function dateText(date, short) {
  const [y, m, d] = date.split('-').map(Number);
  return (short ? '' : y + '/') + m + '/' + d;
}

export function initNotices(deps) {
  app = deps;
  $('noticeBtn').addEventListener('click', () => openList());
  $('noticeCloseBtn').addEventListener('click', closeList);
  $('noticeOverlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeList(); });
  $('noticeForm').addEventListener('submit', save);
  $('noticeForm').addEventListener('input', () => { $('noticeError').textContent = ''; });
  $('noticeDeleteBtn').addEventListener('click', remove);
  $('noticeCancelBtn').addEventListener('click', closeForm);
  $('noticeFormCloseBtn').addEventListener('click', closeForm);
  $('noticeFormOverlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeForm(); });
  SHOW.forEach(([value, text]) => {
    const b = button(text, 'seg-btn', () => setShow(value));
    b.dataset.value = value;
    $('nShow').appendChild(b);
  });
  renderHome();
}

/** 読み込んで、開いている画面に反映する。失敗したら前回の内容のままにする */
export async function loadNotices() {
  const seq = ++loadSeq;
  try {
    const list = await app.store.loadNotices();
    if (seq !== loadSeq) return;
    notices = list.sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order);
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
  const list = notices.filter(n => n.show === 'home');
  if (!list.length) return;
  box.appendChild(app.make('h2', '', 'お知らせ'));
  list.forEach(n => {
    const b = button('', 'notice-line', () => openList(n.id));
    b.appendChild(app.make('span', 'notice-date', dateText(n.date, true)));
    b.appendChild(app.make('span', 'notice-title', n.title));
    box.appendChild(b);
  });
}

function openList(id) {
  renderList(id);
  $('noticeOverlay').classList.add('show');
  const target = id && $('noticeList').querySelector('[open]');
  if (target) target.scrollIntoView({ block: 'nearest' });
}

function closeList() { $('noticeOverlay').classList.remove('show'); }

/** id のお知らせは、本文を開いた状態にする */
function renderList(id) {
  const box = $('noticeList');
  const open = new Set([...box.querySelectorAll('[open]')].map(e => e.dataset.id));
  const keep = $('noticeOverlay').classList.contains('show');
  box.innerHTML = '';
  opened().forEach(n => {
    const item = app.make(n.body ? 'details' : 'div', 'notice-item');
    item.dataset.id = n.id;
    const head = app.make(n.body ? 'summary' : 'div', 'notice-head');
    head.appendChild(app.make('span', 'notice-date', dateText(n.date)));
    head.appendChild(app.make('span', 'notice-title', n.title));
    item.appendChild(head);
    if (n.body) {
      item.appendChild(bodyOf(n.body));
      item.open = n.id === id || (keep && open.has(n.id));
    }
    box.appendChild(item);
  });
  if (box.children.length) return;
  if (status === 'failed') {
    box.appendChild(app.make('p', 'detail-empty', '読み込めませんでした'));
    box.appendChild(button('再試行', 'ghost-btn', loadNotices));
  } else {
    box.appendChild(app.make('p', 'detail-empty', status === 'ready' ? 'お知らせはありません' : '確認中...'));
  }
}

/** 本文。URL は押せるようにする */
function bodyOf(text) {
  const p = app.make('p', 'notice-body');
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

export function renderNoticeAdmin() {
  const box = $('editorView');
  box.innerHTML = '';
  box.appendChild(app.make('h2', '', 'お知らせの管理'));
  const tools = app.make('div', 'notice-tools');
  tools.appendChild(button('＋ お知らせを追加', 'primary-btn', () => openForm(null)));
  box.appendChild(tools);
  if (status === 'failed') {
    box.appendChild(app.make('p', 'detail-empty', '読み込めませんでした'));
    box.appendChild(button('再試行', 'ghost-btn', loadNotices));
    return;
  }
  const list = app.make('ul', 'rows notice-rows');
  notices.forEach(n => {
    const li = app.make('li', n.show === 'hidden' ? 'row is-hidden' : 'row');
    li.appendChild(app.make('span', 'notice-date', dateText(n.date)));
    li.appendChild(app.make('span', 'notice-title', n.title));
    li.appendChild(showSelect(n));
    li.appendChild(button('編集', 'ghost-btn', () => openForm(n)));
    list.appendChild(li);
  });
  if (notices.length) box.appendChild(list);
}

function showSelect(n) {
  const el = app.make('select', 'select');
  el.setAttribute('aria-label', n.title + 'の表示');
  SHOW.forEach(([value, text]) => {
    const o = app.make('option', '', text);
    o.value = value;
    el.appendChild(o);
  });
  el.value = n.show;
  el.addEventListener('change', async () => {
    if (await write('変更', () => app.store.saveNotice({ ...n, show: el.value }))) app.notify('表示を変更しました');
    else renderNoticeAdmin(); // 変更できなかったので、元の選択に戻す
  });
  return el;
}

function write(label, job) {
  return app.runWrite(label, async () => { await job(); await loadNotices(); });
}

function setShow(value) {
  $('nShow').dataset.value = value;
  $('nShow').querySelectorAll('.seg-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.value === value);
    b.setAttribute('aria-pressed', String(b.dataset.value === value));
  });
}

function openForm(notice) {
  editing = notice;
  const n = notice || { date: ymd(new Date()), title: '', body: '', show: 'home' };
  $('noticeFormTitle').textContent = notice ? 'お知らせを編集' : 'お知らせを追加';
  $('nDate').value = n.date;
  $('nTitle').value = n.title;
  $('nBody').value = n.body;
  setShow(n.show);
  $('noticeError').textContent = '';
  $('noticeDeleteBtn').style.display = notice ? 'inline-block' : 'none';
  $('noticeFormOverlay').classList.add('show');
}

function closeForm() { $('noticeFormOverlay').classList.remove('show'); }

async function save(e) {
  e.preventDefault();
  const title = $('nTitle').value.trim();
  const date = $('nDate').value;
  if (!title) { $('noticeError').textContent = '件名を入力してください。'; return; }
  if (!date) { $('noticeError').textContent = '日付を入力してください。'; return; }
  const notice = {
    id: editing ? editing.id : '', order: editing ? editing.order : Date.now(),
    date, title, body: $('nBody').value.trim(), show: $('nShow').dataset.value
  };
  const added = !editing;
  if (await write('保存', () => app.store.saveNotice(notice))) {
    closeForm();
    app.notify(added ? 'お知らせを追加しました' : '保存しました');
  }
}

async function remove() {
  const n = editing;
  if (!confirm('「' + n.title + '」を削除しますか？')) return;
  if (await write('削除', () => app.store.deleteNotice(n.id))) {
    closeForm();
    app.notify('削除しました');
  }
}
