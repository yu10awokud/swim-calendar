// 編集者用の画面：一括登録・ブログ・マスタ（個別登録は app.js のカレンダー）
import { ymd, parseYmd } from './dates.js';
import { arrowHeading, autoAssign, countingYear, getRecords, renderRecords, resetRecordView, showWaiting } from './records.js';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const PLAN_FIELDS = ['place', 'time', 'lanes', 'meeting', 'note', 'color'];
// 練習が休みの日。マスタには登録せず、プールを選ぶ欄にいつも出す
const OFF = { id: 'off', name: 'オフ', time: '', lanes: '', meeting: '', note: '', color: '#38b48b' };

let app = null;                          // app.js から受け取る関数など
let masters = { pools: [], members: [], weekdays: {}, blogDays: [] };
let loaded = false;
// weekdays：曜日 → プールのidを優先順に並べたもの　blogDays：ブログ担当を前もって決める曜日
const poolDrafts = {};                   // 日付 → 登録前の内容（null は「練習なし」）
const blogDrafts = {};                   // 予定のid → 登録前の担当者（個別修正）
let bulk = { key: '', values: {} };      // 予定のid → 登録前の担当者（一括登録）
let page = 'day';                        // ブログの中の画面：'day' / 'bulk' / 'records'
let showPast = false;
const opened = new Set();                // 一括登録で内容を開いている日
let showAllDays = false;
let editingMaster = null;                // { kind: 'pool' | 'member', item } か { kind: 'weekday', dow, ids }

const $ = id => document.getElementById(id);

export function initEditor(deps) {
  app = deps;
  document.querySelectorAll('#editorTabs .seg-btn').forEach(b => {
    b.addEventListener('click', () => app.setSub(b.dataset.sub));
  });
  $('fPool').addEventListener('change', fillFromPool);
  $('masterForm').addEventListener('submit', saveMaster);
  $('masterDeleteBtn').addEventListener('click', deleteMaster);
  $('masterCancelBtn').addEventListener('click', closeMaster);
  $('masterCloseBtn').addEventListener('click', closeMaster);
  $('masterOverlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeMaster(); });
  document.querySelectorAll('#memberFields [data-field]').forEach(box => {
    box.querySelectorAll('.seg-btn').forEach(b => b.addEventListener('click', () => {
      const again = box.dataset.value === b.dataset.value;
      setChoice(box.dataset.field, again && 'optional' in box.dataset ? '' : b.dataset.value);
    }));
  });
  $('wdAdd').addEventListener('change', () => {
    if ($('wdAdd').value) editingMaster.ids.push($('wdAdd').value);
    renderWeekdayForm();
  });
  app.PRESET_COLORS.forEach(color => {
    const p = app.make('button', 'preset');
    p.type = 'button';
    p.style.background = color;
    p.dataset.color = color;
    p.setAttribute('aria-label', '色 ' + color);
    p.addEventListener('click', () => pickMasterColor(color));
    $('mColors').appendChild(p);
  });
}

/** ブログの中で開いている画面 */
export function blogPage() { return page; }

export async function loadMasters() {
  masters = await app.store.loadMasters();
  loaded = true;
}

export function mastersLoaded() { return loaded; }

export function renderEditor(sub) {
  const box = $('editorView');
  box.innerHTML = '';
  if (!loaded) return; // 読み込めなかったときは、画面の上にエラーが出ている
  if (sub === 'pool') renderPools(box);
  if (sub === 'blog') renderBlogs(box);
  if (sub === 'master') renderMasters(box);
}

// ===== 共通の部品 =====

function button(text, className, onClick) {
  const b = app.make('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** プルダウンの中身。[値, 表示] か、見出し付きの { group, options } を並べる。 */
export function addOptions(el, options) {
  options.forEach(o => {
    if (o.group) {
      const g = app.make('optgroup');
      g.label = o.group;
      addOptions(g, o.options);
      el.appendChild(g);
      return;
    }
    const item = app.make('option', '', o[1]);
    item.value = o[0];
    el.appendChild(item);
  });
}

function select(options, value, label, onChange) {
  const el = app.make('select', 'select');
  el.setAttribute('aria-label', label);
  addOptions(el, options);
  el.value = value;
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

/** その曜日に割り当てたプールを、優先順に返す */
function weekdayPools(dow) {
  return (masters.weekdays[dow] || []).map(id => masters.pools.find(p => p.id === id)).filter(Boolean);
}

/** 練習が休みの日として登録された場所か（「OFF♪」のように手で入力したものも含む） */
export function isOff(place) { return /^(オフ|off)/i.test(place); }

/** プールを選ぶ欄の値から、写す内容を返す */
function choiceOf(id) { return id === OFF.id ? OFF : masters.pools.find(p => p.id === id); }

/** その曜日のプールを優先順に上へ、none とオフをはさんで、それ以外のプールを「ほかのプール」として下に並べる */
function poolOptions(dow, none) {
  const option = p => [p.id, p.name];
  const own = weekdayPools(dow);
  const others = masters.pools.filter(p => !own.includes(p)).map(option);
  const rest = none.concat([option(OFF)]);
  if (!own.length) return rest.concat(others);
  return own.map(option).concat(rest, others.length ? [{ group: 'ほかのプール', options: others }] : []);
}

/** 月の切り替えの矢印がついた見出し */
function monthHeading(text) {
  return arrowHeading(app.make, app.state.month + text, ['前の月', '次の月'], app.changeMonth);
}

export function saveBar(text, label, enabled, onClick) {
  const bar = app.make('div', 'save-bar');
  bar.appendChild(app.make('span', '', text));
  const b = button(label, 'primary-btn', onClick);
  b.disabled = !enabled;
  bar.appendChild(b);
  return bar;
}

function summary(p) {
  return [p.time && p.time.replace(/\n/g, ' / '), p.lanes, p.meeting].filter(Boolean).join('・');
}

// ===== 一括登録 =====

function fromPool(pool) {
  const plan = { poolId: pool.id, place: pool.name };
  PLAN_FIELDS.slice(1).forEach(f => { plan[f] = pool[f] || ''; });
  return plan;
}

function fromSchedule(s) {
  const pool = masters.pools.find(p => p.id === s.poolId) || masters.pools.find(p => p.name === s.place);
  const plan = { poolId: pool ? pool.id : isOff(s.place) ? OFF.id : '' };
  PLAN_FIELDS.forEach(f => { plan[f] = s[f] || ''; });
  return plan;
}

function samePlan(a, b) { return PLAN_FIELDS.every(f => (a[f] || '') === (b[f] || '')); }

/** 表示中の月の各日について、登録済みの内容と、これから登録する内容をまとめる */
function poolRows() {
  const today = ymd(new Date());
  const days = app.cells().filter(c => c.inMonth);
  // まだ一括登録をしていない月だけ、最初から候補を入れる（練習をなくした日に、また候補が出ないように）。
  // 休館日などを先に個別登録していても、残りの日には候補を入れる。
  const untouched = !days.some(c => c.blocks.some(b => b.kind === 'practice' && b.s.bulk));
  return days.map(c => {
    const block = c.blocks.find(b => b.kind === 'practice');
    const practice = block ? block.s : null;
    const events = c.blocks.filter(b => b.kind !== 'practice').map(b => (b.s || b.sched).title || 'イベント');
    const current = practice ? fromSchedule(practice) : null;
    // その曜日で一番優先のプールを最初から選んでおく（終わった日と、イベントがある日は除く）
    const fixed = !practice && !events.length && c.date >= today
      ? weekdayPools(c.dow)[0] : null;
    const plan = c.date in poolDrafts ? poolDrafts[c.date]
      : current || (fixed && untouched ? fromPool(fixed) : null);
    let status = 'none';
    if (practice) status = !plan ? 'remove' : samePlan(plan, current) ? 'done' : 'change';
    else if (plan) status = 'new';
    return { date: c.date, dow: c.dow, holiday: c.holiday, practice, events, fixed, plan, status };
  });
}

function renderPools(box) {
  const rows = poolRows();
  const shown = rows.filter(r => showAllDays || r.plan || r.practice || r.events.length || r.date in poolDrafts);
  box.appendChild(monthHeading('月の一括登録'));

  const list = app.make('ul', 'rows');
  shown.forEach(r => list.appendChild(poolRow(r)));
  box.appendChild(list);
  if (!shown.length) box.appendChild(app.make('p', 'detail-empty', 'この月の練習はありません。'));
  const tools = app.make('div', 'row-tools');
  tools.appendChild(button(showAllDays ? '練習がある日だけ表示' : 'ほかの日も表示', 'ghost-btn', () => {
    showAllDays = !showAllDays;
    app.refresh();
  }));
  const empty = rows.filter(r => r.fixed && !r.plan);
  if (empty.length) {
    tools.appendChild(button('空いている日に曜日どおり入れる（' + empty.length + '日）', 'ghost-btn', () => {
      empty.forEach(r => { poolDrafts[r.date] = fromPool(r.fixed); });
      app.refresh();
    }));
  }
  box.appendChild(tools);

  box.appendChild(saveBar('', 'まとめて登録', true, () => savePools(poolRows().filter(isTodo))));
  updatePoolBar();
}

function isTodo(r) { return ['new', 'change', 'remove'].includes(r.status); }

/** 下の帯の件数を更新する（入力中の欄を消さないよう、一覧は作り直さない） */
function updatePoolBar() {
  const rows = poolRows();
  const count = s => rows.filter(r => r.status === s).length;
  const text = [['未登録', count('new')], ['変更', count('change')], ['削除', count('remove')]]
    .filter(x => x[1]).map(x => x[0] + ' ' + x[1] + '日').join('・') || 'すべて登録済みです';
  document.querySelector('.save-bar span').textContent = text;
  document.querySelector('.save-bar button').disabled = !rows.some(isTodo);
}

function setPlan(date, plan) {
  poolDrafts[date] = plan;
  app.refresh();
}

function poolRow(r) {
  const li = app.make('li', 'row');
  const top = app.make('div', 'row-top');
  const pool = r.plan && masters.pools.find(p => p.id === r.plan.poolId);

  const left = app.make('div', 'row-date');
  const date = app.make('b', '', app.dateLabel(r.date));
  if (r.dow === 0 || r.holiday) date.classList.add('is-sun');
  else if (r.dow === 6) date.classList.add('is-sat');
  left.appendChild(date);
  if (r.plan && r.plan.time) {
    const time = app.make('span', 'row-time', r.plan.time);
    if (pool && !sameText(pool.time, r.plan.time)) time.classList.add('differs');
    left.appendChild(time);
  }
  top.appendChild(left);

  // マスタにない場所で登録済みの日は、その場所も選べるようにしておく
  const none = [['', '練習なし']];
  if (r.plan && !r.plan.poolId) none.push(['other', r.plan.place || '練習']);
  top.appendChild(select(poolOptions(r.dow, none), r.plan ? r.plan.poolId || 'other' : '', app.dateLabel(r.date) + 'のプール', v => {
    const chosen = choiceOf(v);
    if (!chosen) opened.delete(r.date);
    setPlan(r.date, chosen ? fromPool(chosen) : null);
  }));
  const isOpen = opened.has(r.date);
  if (r.plan) {
    top.appendChild(button(isOpen ? '閉じる' : '編集', 'ghost-btn', () => {
      if (isOpen) opened.delete(r.date); else opened.add(r.date);
      app.refresh();
    }));
  }
  li.appendChild(top);

  if (r.events.length) li.appendChild(app.make('p', 'row-note', r.events.join('・')));
  const diffs = pool && !isOpen ? differences(r.plan, pool) : [];
  if (diffs.length) li.appendChild(app.make('p', 'row-note differs', diffs.join('\n')));
  if (r.status === 'remove') {
    li.appendChild(app.make('p', 'row-note is-remove', '登録すると、この日の練習（' + (r.practice.place || '練習') + '）を削除します'));
  }
  if (r.plan && isOpen) li.appendChild(poolDetail(r));
  return li;
}

/** 波線の種類の違い（～と〜）は、同じ内容とみなす */
function sameText(a, b) {
  const plain = s => (s || '').replace(/[～~]/g, '〜').trim();
  return plain(a) === plain(b);
}

/** コース・集合・備考のうち、マスタと違うものだけを返す */
function differences(plan, pool) {
  return [['lanes', 'コース'], ['meeting', '集合'], ['note', '備考']]
    .filter(([f]) => !sameText(plan[f], pool[f]))
    .map(([f, label]) => label + '：' + (plan[f] || 'なし'));
}

/** その日だけ時間などを変えるための入力欄 */
function poolDetail(r) {
  const box = app.make('div', 'row-edit');
  [['time', '時間', 'textarea'], ['lanes', 'コース', 'input'], ['meeting', '集合', 'input'], ['note', '備考', 'textarea']].forEach(([f, label, tag]) => {
    const field = app.make('div', 'field');
    const id = 'plan-' + r.date + '-' + f;
    const l = app.make('label', '', label);
    l.htmlFor = id;
    const input = app.make(tag);
    input.id = id;
    if (tag === 'input') input.type = 'text'; else input.rows = 2;
    input.value = r.plan[f] || '';
    input.addEventListener('input', () => {
      poolDrafts[r.date] = { ...(poolDrafts[r.date] || r.plan), [f]: input.value };
      updatePoolBar();
    });
    field.appendChild(l);
    field.appendChild(input);
    box.appendChild(field);
  });
  const pool = masters.pools.find(p => p.id === r.plan.poolId);
  if (pool) {
    box.appendChild(button('マスタの内容に戻す', 'ghost-btn', () => setPlan(r.date, fromPool(pool))));
  }
  return box;
}

async function savePools(rows) {
  const remove = rows.filter(r => r.status === 'remove');
  if (remove.length && !confirm(remove.length + '日分の練習を削除します。よろしいですか？')) return;
  const save = rows.filter(r => r.status !== 'remove').map(r => ({
    ...(r.practice || {}), ...r.plan, ...(isOff(r.plan.place) ? { blogUser: '' } : {}),
    id: r.practice ? r.practice.id : '', type: 'practice', title: '', bulk: true,
    startDate: r.date, endDate: r.date
  }));
  const month = app.state.month;
  const done = await app.runWrite('登録', async () => {
    await app.store.savePlans(save, remove.map(r => r.practice));
    rows.forEach(r => { delete poolDrafts[r.date]; opened.delete(r.date); });
  });
  if (done) app.notify(month + '月の練習を' + rows.length + '日分、登録しました');
}

// ===== ブログ担当 =====

function renderBlogs(box) {
  box.appendChild(app.subTabs([['day', '個別修正'], ['bulk', '一括登録'], ['records', '担当実績']], page, v => {
    page = v;
    resetRecordView();
    if (v === 'bulk') app.toNextMonth('blog');
    app.showView();
  }));
  if (page === 'day') renderBlogDays(box);
  if (page === 'bulk') renderBlogBulk(box);
  if (page === 'records') {
    renderRecords(box, {
      store: app.store, make: app.make, refresh: app.refresh, posts: app.state.posts, loadPosts: app.loadPosts, retry: app.reload
    });
  }
}

/** 表示中の月の練習と、その担当者 */
function blogRows() {
  const rows = [];
  app.cells().filter(c => c.inMonth).forEach(c => {
    // 練習が休みの日（オフ）は、担当が入っているときだけ出す
    c.blocks.filter(b => b.kind === 'practice' && (b.s.blogUser || !isOff(b.s.place))).forEach(b => {
      rows.push({ id: b.s.id, rev: b.s._rev, date: c.date, dow: c.dow, holiday: c.holiday, place: b.s.place, saved: app.blogName(b.s) });
    });
  });
  return rows;
}

/** 部員を、現役 → 引退、回生の高い順に並べる */
function sortedMembers() {
  return masters.members.slice().sort((a, b) =>
    (a.status === 'retired') - (b.status === 'retired') || (b.grade || 0) - (a.grade || 0));
}

/**
 * 担当者の選択肢を、選ぶことの多い順に並べる。
 * 前もって決める曜日：現役プレ（回生ごと）→ 現役マネ → 引退
 * 当日に決める曜日　：引退 → 現役マネ → 現役プレ（回生ごと）
 */
export function memberOptions(value, none, { onTheDay = false, withRetired = true } = {}) {
  const option = m => [m.name, m.name];
  const all = sortedMembers().filter(m => withRetired || m.status !== 'retired');
  const active = all.filter(m => m.status !== 'retired');
  const players = active.filter(m => m.role !== 'manager');
  const playerGroups = [...new Set(players.map(m => m.grade || 0))].map(g => ({
    group: g ? g + '回生' : '回生の登録なし',
    options: players.filter(m => (m.grade || 0) === g).map(option)
  }));
  const managers = { group: 'マネ', options: active.filter(m => m.role === 'manager').map(option) };
  const retired = { group: '引退', options: all.filter(m => m.status === 'retired').map(option) };
  const groups = onTheDay ? [retired, managers, ...playerGroups] : [...playerGroups, managers, retired];

  const options = [['', none]];
  // 名簿にない名前がすでに担当なら、その名前も選べるようにしておく
  if (value && !all.some(m => m.name === value)) options.push([value, value]);
  return options.concat(groups.filter(g => g.options.length));
}

function blogRow(r, sub, value, options, onChange) {
  const li = app.make('li', 'row');
  const top = app.make('div', 'row-top');
  const left = app.make('div', 'row-date');
  const date = app.make('b', '', app.dateLabel(r.date));
  if (r.dow === 0 || r.holiday) date.classList.add('is-sun');
  else if (r.dow === 6) date.classList.add('is-sat');
  left.appendChild(date);
  if (sub) left.appendChild(app.make('span', 'row-time', sub));
  top.appendChild(left);
  top.appendChild(select(options, value, app.dateLabel(r.date) + 'のブログ担当', onChange));
  li.appendChild(top);
  return li;
}

async function saveBlogRows(changed, valueOf) {
  const month = app.state.month;
  const done = await app.runWrite('登録', () => app.store.saveBlogs(
    changed.map(r => ({ id: r.id, rev: r.rev, blogUser: valueOf(r) }))));
  if (done) app.notify(month + '月のブログ担当を' + changed.length + '日分、登録しました');
  return done;
}

/** 個別修正：1日ずつ担当を決める。急な変更や、当日に決める曜日の記録にも使う。 */
function renderBlogDays(box) {
  const today = ymd(new Date());
  const rows = blogRows();
  const valueOf = r => (r.id in blogDrafts ? blogDrafts[r.id] : r.saved);
  const past = rows.filter(r => r.date < today);
  const canHide = past.length > 0 && past.length < rows.length;
  box.appendChild(monthHeading('月のブログ担当'));
  if (!rows.length) return noPractice(box);

  if (canHide) {
    box.appendChild(button(showPast ? '過ぎた日を隠す' : '過ぎた日も表示', 'ghost-btn', () => {
      showPast = !showPast;
      app.refresh();
    }));
  }
  const list = app.make('ul', 'rows');
  rows.filter(r => !canHide || showPast || r.date >= today).forEach(r => {
    const onTheDay = !masters.blogDays.includes(r.dow);
    const options = memberOptions(valueOf(r), onTheDay ? '当日に決定' : '未定', { onTheDay });
    list.appendChild(blogRow(r, r.place, valueOf(r), options, v => {
      blogDrafts[r.id] = v;
      app.refresh();
    }));
  });
  box.appendChild(list);

  const changed = rows.filter(r => valueOf(r) !== r.saved);
  const text = changed.length ? '変更 ' + changed.length + '日' : '変更はありません';
  box.appendChild(saveBar(text, '登録', changed.length > 0, async () => {
    if (await saveBlogRows(changed, valueOf)) {
      changed.forEach(r => { delete blogDrafts[r.id]; });
      app.refresh();
    }
  }));
}

function noPractice(box) {
  box.appendChild(app.make('p', 'detail-empty', 'この月の練習がまだ登録されていません。先に練習を登録してください。'));
  box.appendChild(button('練習の一括登録を開く', 'ghost-btn', () => app.setSub('pool')));
}

/** 一括登録：担当回数の少ない人から自動で割り当て、確認してからまとめて登録する */
function renderBlogBulk(box) {
  const today = ymd(new Date());
  const all = blogRows();
  const rows = all.filter(r => masters.blogDays.includes(r.dow) && r.date >= today);
  box.appendChild(monthHeading('月のブログ担当'));
  if (!all.length) return noPractice(box);
  if (!rows.length) {
    box.appendChild(app.make('p', 'detail-empty', 'この月に、これから担当を決める日はありません。'));
    return;
  }
  // 自動で割り当てるのは現役プレだけ（マネは、プルダウンから選んだときだけ担当になる）
  const names = sortedMembers().filter(m => m.status !== 'retired' && m.role !== 'manager' && m.blog !== false).map(m => m.name);
  if (!names.length) {
    box.appendChild(app.make('p', 'detail-empty', '担当できる部員が登録されていません。「マスタ」で部員を登録してください。'));
    return;
  }
  // 1年の区切りが変わった直後でも、前に担当した日の古い順に割り当てられるよう、前の1年から読み込む
  const year = countingYear(rows[0].date);
  const item = getRecords(app.store, year - 1, year, app.refresh);
  if (showWaiting(box, app.make, item, app.refresh)) return;
  const entries = item.data.entries;

  // 練習・登録済みの担当・部員が変わったときだけ割り当て直す（選び直した内容を消さないため）
  const key = rows.map(r => r.id + r.date + r.saved).join() + '|' + names.join();
  if (bulk.key !== key) {
    const auto = autoAssign(rows.filter(r => !r.saved).map(r => r.date), names, entries);
    bulk = { key, values: Object.fromEntries(rows.map(r => [r.id, r.saved || auto[r.date]])) };
  }
  const values = bulk.values;

  const others = entries.filter(e => !rows.some(r => r.id === e.id));
  const plan = others.concat(rows.map(r => ({ id: r.id, date: r.date, name: values[r.id] })));
  const list = app.make('ul', 'rows');
  rows.forEach(r => {
    const value = values[r.id];
    const nth = plan.filter(e => e.name === value && e.date <= r.date && countingYear(e.date) === countingYear(r.date)).length;
    list.appendChild(blogRow(r, value ? nth + '回目' : '', value, memberOptions(value, '未定', { withRetired: false }), v => {
      const other = value && v && rows.find(x => x !== r && values[x.id] === v);
      if (other) {
        values[other.id] = value;
        app.notify(app.dateLabel(other.date) + 'を' + value + 'さんに入れ替えました');
      }
      values[r.id] = v;
      app.refresh();
    }));
  });
  box.appendChild(list);

  const changed = rows.filter(r => values[r.id] !== r.saved);
  const fresh = changed.filter(r => !r.saved).length;
  const text = [['未登録', fresh], ['変更', changed.length - fresh]]
    .filter(x => x[1]).map(x => x[0] + ' ' + x[1] + '日').join('・') || 'すべて登録済みです';
  box.appendChild(saveBar(text, 'まとめて登録', changed.length > 0, () => saveBlogRows(changed, r => values[r.id])));
}

// ===== マスタ =====

const MEMBER_LABELS = {
  status: { active: '現役', retired: '引退' },
  sex: { m: '男', f: '女' },
  dept: { medicine: '医学科', nursing: '看護学科' },
  role: { player: 'プレ', manager: 'マネ' }
};

function memberInfo(m) {
  return [m.status === 'retired' ? '引退' : '', m.grade ? m.grade + '回生' : '', MEMBER_LABELS.sex[m.sex],
    MEMBER_LABELS.dept[m.dept], MEMBER_LABELS.role[m.role], m.blog === false && m.role !== 'manager' ? 'ブログ対象外' : ''].filter(Boolean).join('・');
}

/** 部員の区分（押すと選ばれるボタン）。data-optional のものは、もう一度押すと未選択に戻る。 */
function setChoice(field, value) {
  const box = document.querySelector('#memberFields [data-field="' + field + '"]');
  box.dataset.value = value || '';
  box.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.value === box.dataset.value));
  // マネは自動割り当てに入らないので、対象かどうかの選択を出さない
  if (field === 'role') $('blogTarget').style.display = value === 'manager' ? 'none' : 'block';
}

function choice(field) { return document.querySelector('#memberFields [data-field="' + field + '"]').dataset.value; }

const NUMBERS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

function renderMasters(box) {
  box.appendChild(app.make('h2', '', '曜日ごとのプール'));
  const weekdays = app.make('ul', 'rows');
  DOW.forEach((name, dow) => {
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    const day = app.make('b', 'row-dow', name + (masters.blogDays.includes(dow) ? 'Ⓑ' : ''));
    if (dow === 0) day.classList.add('is-sun');
    if (dow === 6) day.classList.add('is-sat');
    top.appendChild(day);
    const own = weekdayPools(dow);
    const list = app.make('span', own.length ? 'row-pools' : 'row-pools is-empty');
    if (!own.length) list.textContent = '練習なし';
    own.forEach((p, i) => list.appendChild(app.make('span', '', NUMBERS[i] + p.name)));
    top.appendChild(list);
    top.appendChild(button('編集', 'ghost-btn', () => openWeekday(dow)));
    li.appendChild(top);
    weekdays.appendChild(li);
  });
  box.appendChild(weekdays);

  box.appendChild(app.make('h2', '', 'プール'));
  const pools = app.make('ul', 'rows');
  masters.pools.forEach(p => {
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    const swatch = app.make('span', 'swatch');
    swatch.style.background = p.color;
    top.appendChild(swatch);
    top.appendChild(app.make('span', 'row-name', p.name));
    top.appendChild(button('編集', 'ghost-btn', () => openMaster('pool', p)));
    li.appendChild(top);
    const info = app.make('div', 'row-info');
    info.appendChild(app.make('span', 'row-text', summary(p)));
    li.appendChild(info);
    pools.appendChild(li);
  });
  box.appendChild(pools);
  box.appendChild(button('＋ プールを追加', 'ghost-btn', () => openMaster('pool', null)));

  const active = masters.members.filter(m => m.status !== 'retired').length;
  const retired = masters.members.length - active;
  box.appendChild(app.make('h2', '', '部員（現役' + active + '人' + (retired ? '・引退' + retired + '人' : '') + '）'));
  const members = app.make('ul', 'rows');
  sortedMembers().forEach(m => {
    const li = app.make('li', m.status === 'retired' ? 'row is-retired' : 'row');
    const top = app.make('div', 'row-top');
    top.appendChild(app.make('span', 'member-name', m.name));
    top.appendChild(app.make('span', 'row-text', memberInfo(m)));
    top.appendChild(button('編集', 'ghost-btn', () => openMaster('member', m)));
    li.appendChild(top);
    members.appendChild(li);
  });
  box.appendChild(members);
  box.appendChild(button('＋ 部員を追加', 'ghost-btn', () => openMaster('member', null)));
  box.appendChild(button('編集を終了', 'ghost-btn lock-here', app.lockEditor)); // スマホだけに出す
}

function pickMasterColor(color) {
  $('mColors').dataset.value = color;
  document.querySelectorAll('#mColors .preset').forEach(p => p.classList.toggle('selected', p.dataset.color === color));
}

/** 曜日ごとのプールと優先順位を編集する */
function openWeekday(dow) {
  editingMaster = { kind: 'weekday', dow, ids: weekdayPools(dow).map(p => p.id) };
  $('masterTitle').textContent = DOW[dow] + '曜のプール';
  showFields('weekdayFields');
  $('masterDeleteBtn').style.display = 'none';
  $('wdBlog').checked = masters.blogDays.includes(dow);
  renderWeekdayForm();
  $('masterOverlay').classList.add('show');
}

function renderWeekdayForm() {
  const ids = editingMaster.ids;
  const list = $('wdList');
  list.innerHTML = '';
  ids.forEach((id, i) => {
    const name = masters.pools.find(p => p.id === id).name;
    const swap = to => { [ids[i], ids[to]] = [ids[to], ids[i]]; renderWeekdayForm(); };
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    top.appendChild(app.make('span', 'row-name', NUMBERS[i] + name));
    const up = button('↑', 'ghost-btn', () => swap(i - 1));
    up.setAttribute('aria-label', name + 'の優先順位を上げる');
    up.disabled = i === 0;
    const down = button('↓', 'ghost-btn', () => swap(i + 1));
    down.setAttribute('aria-label', name + 'の優先順位を下げる');
    down.disabled = i === ids.length - 1;
    const off = button('外す', 'ghost-btn', () => { ids.splice(i, 1); renderWeekdayForm(); });
    off.setAttribute('aria-label', name + 'を外す');
    [up, down, off].forEach(b => top.appendChild(b));
    li.appendChild(top);
    list.appendChild(li);
  });
  const rest = masters.pools.filter(p => !ids.includes(p.id));
  $('wdAdd').innerHTML = '';
  addOptions($('wdAdd'), [['', rest.length ? '選んでください' : '加えられるプールはありません']].concat(rest.map(p => [p.id, p.name])));
}

function showFields(id) {
  ['poolFields', 'weekdayFields', 'memberFields'].forEach(f => { $(f).style.display = f === id ? 'block' : 'none'; });
  $('masterError').textContent = '';
}

function openMaster(kind, item) {
  editingMaster = { kind, item };
  const pool = kind === 'pool';
  $('masterTitle').textContent = (pool ? 'プール' : '部員') + (item ? 'を編集' : 'を追加');
  showFields(pool ? 'poolFields' : 'memberFields');
  $('masterDeleteBtn').style.display = item ? 'inline-block' : 'none';
  const v = item || {};
  if (pool) {
    $('mName').value = v.name || '';
    $('mTime').value = v.time || '';
    $('mLanes').value = v.lanes || '';
    $('mMeeting').value = v.meeting || '';
    $('mNote').value = v.note || '';
    pickMasterColor(v.color || app.PRESET_COLORS[0]);
  } else {
    $('mMember').value = v.name || '';
    $('mMember').rows = item ? 1 : 4;
    $('mMemberLabel').textContent = item ? '名前' : '名前（1行に1人）';
    $('mGrade').value = v.grade || (item ? '' : '1');
    setChoice('status', v.status || 'active');
    setChoice('blog', v.blog === false ? 'no' : 'yes');
    ['sex', 'dept', 'role'].forEach(f => setChoice(f, v[f]));
  }
  $('masterOverlay').classList.add('show');
}

function closeMaster() { $('masterOverlay').classList.remove('show'); }

async function saveMaster(e) {
  e.preventDefault();
  const { kind, item } = editingMaster;
  const fail = text => { $('masterError').textContent = text; };
  let write;
  if (kind === 'weekday') {
    const { dow, ids } = editingMaster;
    const blog = $('wdBlog').checked;
    write = () => app.store.saveWeekday(dow, ids, blog);
  } else if (kind === 'pool') {
    const name = $('mName').value.trim();
    if (!name) return fail('プールの名前を入力してください。');
    if (masters.pools.some(p => p.name === name && p !== item)) return fail('同じ名前のプールがあります。');
    const pool = {
      id: item ? item.id : '', name,
      time: $('mTime').value.trim(), lanes: $('mLanes').value.trim(), meeting: $('mMeeting').value.trim(),
      note: $('mNote').value.trim(), color: $('mColors').dataset.value
    };
    write = () => app.store.savePool(pool);
  } else {
    const names = [...new Set($('mMember').value.split(/[\n、,]/).map(s => s.trim()).filter(Boolean))];
    if (!names.length) return fail('名前を入力してください。');
    if (item && names.length > 1) return fail('1人分の名前を入力してください。');
    const same = names.find(n => masters.members.some(m => m.name === n && m !== item));
    if (same) return fail('「' + same + '」はすでに登録されています。');
    const common = {
      status: choice('status'), grade: Number($('mGrade').value) || null,
      sex: choice('sex'), dept: choice('dept'), role: choice('role'), blog: choice('blog') === 'yes'
    };
    write = () => app.store.saveMembers(names.map(name => ({ id: item ? item.id : '', name, ...common })));
  }
  if (await app.runWrite('保存', async () => { await write(); await loadMasters(); })) closeMaster();
}

async function deleteMaster() {
  const { kind, item } = editingMaster;
  if (!confirm('「' + item.name + '」をマスタから削除しますか？（登録済みの予定' + (kind === 'member' ? 'と担当実績は残ります。引退した人は、削除せずに「引退」にすることをおすすめします' : 'は残ります') + '）')) return;
  if (await app.runWrite('削除', async () => { await app.store.deleteMaster(kind, item.id); await loadMasters(); })) closeMaster();
}

// ===== 1日ごとの編集画面で、マスタから選ぶ =====

/** その日の曜日のプールが上に来るように、選択肢を並べる */
export function fillPoolSelect(dateStr) {
  const el = $('fPool');
  const before = el.value;
  el.innerHTML = '';
  addOptions(el, [['', '選択してください']]);
  addOptions(el, dateStr ? poolOptions(parseYmd(dateStr).getDay(), []) : masters.pools.concat(OFF).map(p => [p.id, p.name]));
  el.value = before;
}

function fillFromPool() {
  const pool = choiceOf($('fPool').value);
  if (!pool) return;
  $('fPlace').value = pool.name;
  $('fTime').value = pool.time;
  $('fLanes').value = pool.lanes;
  $('fMeeting').value = pool.meeting;
  $('fNote').value = pool.note;
  app.setColor(pool.color);
}
