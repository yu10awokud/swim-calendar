// 編集者用の「更新履歴」：ブログ担当ごとの提出日時の記録と、誤りの訂正
import { addOptions, memberOptions } from './editor.js';
import { countingYear, getRecords, postState, showWaiting } from './records.js';

const COLUMNS = ['練習日', '場所', '担当者', '提出日時'];

let app = null;      // app.js から受け取る関数など
let editing = null;  // 訂正の画面で開いている担当 { id, rev, date, place, name }

const $ = id => document.getElementById(id);

export function initHistory(deps) {
  app = deps;
  $('fixForm').addEventListener('submit', save);
  $('fixState').addEventListener('change', showAt);
  $('fixForm').addEventListener('input', () => { $('fixError').textContent = ''; });
  $('fixCancelBtn').addEventListener('click', close);
  $('fixCloseBtn').addEventListener('click', close);
  $('fixOverlay').addEventListener('click', e => { if (e.target === e.currentTarget) close(); });
}

/** 今の1年（幹部交代から）の担当のうち、提出済みか未提出に決まったものを、新しい順に並べる */
export function renderHistory() {
  const box = $('editorView');
  const { posts } = app.state;
  const year = countingYear(new Date());
  const item = getRecords(app.store, year, year, app.showView);
  if (posts === null) app.loadPosts();
  const failed = posts === false || item.error;
  // 訂正のあとに読み直しているあいだは、前の表を残す（見ていた位置が上に戻らないように）
  if (!failed && !(posts && item.data) && box.querySelector('.history-table')) return;

  box.innerHTML = '';
  box.appendChild(app.make('h2', '', '更新履歴'));
  if (showWaiting(box, app.make, posts ? item : { error: failed }, app.reload)) return;
  const list = item.data.entries.filter(e => ['done', 'missing'].includes(postState(e.date, posts)))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (!list.length) {
    box.appendChild(app.make('p', 'detail-empty', '記録はまだありません。'));
    return;
  }
  const table = app.make('table', 'blog-list history-table');
  const head = table.createTHead().insertRow();
  COLUMNS.forEach(t => { head.appendChild(app.make('th', '', t)).scope = 'col'; });
  head.appendChild(app.make('td'));
  const body = table.createTBody();
  list.forEach(e => body.appendChild(rowOf(e, posts)));
  box.appendChild(table);
}

function rowOf(e, posts) {
  const tr = app.make('tr');
  tr.dataset.date = e.date;
  tr.appendChild(app.make('td', 'blog-date', app.dateLabel(e.date)));
  tr.appendChild(app.make('td', 'history-place', e.place));
  tr.appendChild(app.make('td', 'blog-name', e.name));
  const at = tr.appendChild(app.make('td'));
  if (posts.has(e.date)) at.append(atText(posts.get(e.date)));
  else at.appendChild(app.make('span', 'blog-state is-missing', '未提出'));
  if (e.date in app.state.fixes) at.appendChild(app.make('span', 'history-mark', '訂正済み'));
  const b = app.make('button', 'ghost-btn', '訂正');
  b.type = 'button';
  b.addEventListener('click', () => open(e));
  tr.appendChild(app.make('td')).appendChild(b);
  return tr;
}

/** '2027-01-08T21:14' → '1/8 21:14'。時刻がまだ分からない新しい記事は、日付だけにする */
function atText(at) {
  if (!at) return '提出済み';
  const [, month, day, time] = at.match(/^\d+-(\d+)-(\d+)(?:T(.+))?$/);
  return Number(month) + '/' + Number(day) + (time ? ' ' + time : '');
}

// ===== 訂正の画面 =====

/** 入力欄に入れられる形（日付と時刻の両方がある）のときだけ返す */
function full(at) { return at && at.includes('T') ? at : ''; }

function open(e) {
  editing = e;
  $('fixTitle').textContent = app.dateLabel(e.date) + ' ' + e.place;
  $('fixName').innerHTML = '';
  addOptions($('fixName'), memberOptions(e.name, '').slice(1));
  $('fixName').value = e.name;
  $('fixState').value = app.state.posts.has(e.date) ? 'done' : 'missing';
  $('fixAt').value = full(app.state.posts.get(e.date));
  $('fixError').textContent = '';
  showAt();
  $('fixOverlay').classList.add('show');
}

function close() { $('fixOverlay').classList.remove('show'); }

/** 提出日時は、提出済みのときだけ出す。ブログから読み取れていれば、その日時を入れておく */
function showAt() {
  const done = $('fixState').value === 'done';
  $('fixAtField').hidden = !done;
  if (done && !$('fixAt').value) $('fixAt').value = full(app.state.autoPosts.get(editing.date));
}

async function save(event) {
  event.preventDefault();
  const { id, rev, date, name } = editing;
  const { posts, autoPosts, fixes, fixRev } = app.state;
  const done = $('fixState').value === 'done';
  const at = done ? $('fixAt').value : '';
  const changed = done !== posts.has(date) || (done && at !== full(posts.get(date)));
  if (changed && done && !at) {
    $('fixError').textContent = '提出日時を入力してください';
    return;
  }
  const next = { ...fixes };
  // ブログから読み取った結果と同じになったら、訂正をやめて自動の判定に戻す
  if (done ? autoPosts.get(date) === at : !autoPosts.has(date)) delete next[date];
  else next[date] = at;
  const blogUser = $('fixName').value;
  close();
  if (!changed && blogUser === name) return;
  const saved = await app.runWrite('訂正', () => app.store.saveSubmission(
    changed ? { fixes: next, rev: fixRev } : null, blogUser !== name ? { id, rev, blogUser } : null));
  if (saved) app.notify(app.dateLabel(date) + 'の記録を訂正しました');
}
