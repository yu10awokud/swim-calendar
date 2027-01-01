// 編集者用の画面：一括登録・ブログ・マスタ（個別登録は app.js のカレンダー）
import { ymd, parseYmd } from './dates.js';

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const PLAN_FIELDS = ['place', 'time', 'lanes', 'meeting', 'note', 'color'];

let app = null;                          // app.js から受け取る関数など
let masters = { pools: [], members: [], weekdays: {} }; // weekdays：曜日 → プールのidを優先順に並べたもの
const poolDrafts = {};                   // 日付 → 登録前の内容（null は「練習なし」）
const blogDrafts = {};                   // 予定のid → 登録前の担当者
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

export async function loadMasters() {
  masters = await app.store.loadMasters();
}

export function renderEditor(sub) {
  const box = $('editorView');
  box.innerHTML = '';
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
function addOptions(el, options) {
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

/** その曜日のプールを優先順に上へ、none をはさんで、それ以外のプールを「ほかのプール」として下に並べる */
function poolOptions(dow, none) {
  const option = p => [p.id, p.name];
  const own = weekdayPools(dow);
  const others = masters.pools.filter(p => !own.includes(p)).map(option);
  if (!own.length) return none.concat(others);
  return own.map(option).concat(none, others.length ? [{ group: 'ほかのプール', options: others }] : []);
}

function saveBar(text, label, enabled, onClick) {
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
  const plan = { poolId: pool ? pool.id : '' };
  PLAN_FIELDS.forEach(f => { plan[f] = s[f] || ''; });
  return plan;
}

function samePlan(a, b) { return PLAN_FIELDS.every(f => (a[f] || '') === (b[f] || '')); }

/** 表示中の月の各日について、登録済みの内容と、これから登録する内容をまとめる */
function poolRows() {
  const today = ymd(new Date());
  const days = app.cells().filter(c => c.inMonth);
  // まだ1日も登録していない月だけ、最初から候補を入れる（練習をなくした日に、また候補が出ないように）
  const untouched = !days.some(c => c.blocks.some(b => b.kind === 'practice'));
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
  box.appendChild(app.make('h2', '', app.state.month + '月の一括登録'));
  if (rows.some(r => r.status === 'new')) {
    box.appendChild(app.make('p', 'hint', 'いつもの曜日どおりに入っています。違う日だけ変更してください。'));
  }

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
    .filter(x => x[1]).map(x => x[0] + ' ' + x[1] + '日').join('・') || '登録していない練習はありません';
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
    if (pool && pool.time !== r.plan.time) time.classList.add('differs');
    left.appendChild(time);
  }
  top.appendChild(left);

  // マスタにない場所で登録済みの日は、その場所も選べるようにしておく
  const none = [['', '練習なし']];
  if (r.plan && !r.plan.poolId) none.push(['other', r.plan.place || '練習']);
  top.appendChild(select(poolOptions(r.dow, none), r.plan ? r.plan.poolId || 'other' : '', app.dateLabel(r.date) + 'のプール', v => {
    const chosen = masters.pools.find(p => p.id === v);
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

/** コース・集合・備考のうち、マスタと違うものだけを返す */
function differences(plan, pool) {
  return [['lanes', 'コース'], ['meeting', '集合'], ['note', '備考']]
    .filter(([f]) => (plan[f] || '') !== (pool[f] || ''))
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
    ...(r.practice || {}), ...r.plan,
    id: r.practice ? r.practice.id : '', type: 'practice', title: '', recurrence: 'none',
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
  const rows = [];
  app.cells().filter(c => c.inMonth).forEach(c => {
    c.blocks.filter(b => b.kind === 'practice').forEach(b => {
      const saved = app.blogName(b.s);
      const value = b.s.id in blogDrafts ? blogDrafts[b.s.id] : saved;
      rows.push({ date: c.date, s: b.s, saved, value });
    });
  });
  box.appendChild(app.make('h2', '', app.state.month + '月のブログ担当'));
  if (!rows.length) {
    box.appendChild(app.make('p', 'detail-empty', 'この月の練習がまだ登録されていません。先に「一括登録」で練習を登録してください。'));
    return;
  }

  const counts = masters.members.map(m => [m.name, rows.filter(r => r.value === m.name).length]);
  box.appendChild(app.make('p', 'hint', 'この月の担当回数：' + counts.map(c => c[0] + ' ' + c[1]).join('・')));

  const list = app.make('ul', 'rows');
  rows.forEach(r => {
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    top.appendChild(app.make('span', 'row-date', app.dateLabel(r.date)));
    const options = [['', '未定']].concat(masters.members.map(m => [m.name, m.name]));
    if (r.value && !masters.members.some(m => m.name === r.value)) options.push([r.value, r.value]);
    const el = select(options, r.value, app.dateLabel(r.date) + 'のブログ担当', v => {
      blogDrafts[r.s.id] = v;
      app.refresh();
    });
    top.appendChild(el);
    li.appendChild(top);
    const info = app.make('div', 'row-info');
    info.appendChild(app.make('span', 'row-text', [r.s.place, r.s.time.replace(/\n/g, ' / ')].filter(Boolean).join('・')));
    if (r.value !== r.saved) info.appendChild(app.make('span', 'status is-change', '変更あり'));
    li.appendChild(info);
    list.appendChild(li);
  });
  box.appendChild(list);

  const changed = rows.filter(r => r.value !== r.saved);
  const open = rows.filter(r => !r.value).length;
  const text = (changed.length ? '変更 ' + changed.length + '件' : '変更はありません') + (open ? '・未定 ' + open + '日' : '');
  box.appendChild(saveBar(text, '担当を保存', changed.length > 0, async () => {
    const done = await app.runWrite('保存', async () => {
      await app.store.saveBlogs(changed.map(r => ({ id: r.s.id, date: r.date, blogUser: r.value })));
      changed.forEach(r => { delete blogDrafts[r.s.id]; });
    });
    if (done) app.notify('ブログ担当を保存しました');
  }));
}

// ===== マスタ =====

const NUMBERS = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';

function renderMasters(box) {
  box.appendChild(app.make('h2', '', '曜日ごとのプール'));
  box.appendChild(app.make('p', 'hint', '①が、一括登録で最初から選ばれます。'));
  const weekdays = app.make('ul', 'rows');
  DOW.forEach((name, dow) => {
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    const day = app.make('b', 'row-dow', name);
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
  box.appendChild(app.make('p', 'hint', '選んだときに入る、時間などの基本情報です。変更しても、登録済みの予定は変わりません。'));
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

  box.appendChild(app.make('h2', '', '部員（' + masters.members.length + '人）'));
  const members = app.make('ul', 'rows');
  masters.members.forEach(m => {
    const li = app.make('li', 'row');
    const top = app.make('div', 'row-top');
    top.appendChild(app.make('span', 'row-name', m.name));
    top.appendChild(button('編集', 'ghost-btn', () => openMaster('member', m)));
    li.appendChild(top);
    members.appendChild(li);
  });
  box.appendChild(members);
  box.appendChild(button('＋ 部員を追加', 'ghost-btn', () => openMaster('member', null)));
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
    $('mMemberHint').style.display = item ? 'none' : 'block';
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
    write = () => app.store.saveWeekday(dow, ids);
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
    write = () => app.store.saveMembers(names.map(name => ({ id: item ? item.id : '', name })));
  }
  if (await app.runWrite('保存', async () => { await write(); await loadMasters(); })) closeMaster();
}

async function deleteMaster() {
  const { kind, item } = editingMaster;
  if (!confirm('「' + item.name + '」をマスタから削除しますか？（登録済みの予定は残ります）')) return;
  if (await app.runWrite('削除', async () => { await app.store.deleteMaster(kind, item.id); await loadMasters(); })) closeMaster();
}

// ===== 1日ごとの編集画面で、マスタから選ぶ =====

/** その日の曜日のプールが上に来るように、選択肢を並べる */
export function fillPoolSelect(dateStr) {
  const el = $('fPool');
  const before = el.value;
  el.innerHTML = '';
  addOptions(el, [['', '選ぶと、下の内容が入ります']]);
  addOptions(el, dateStr ? poolOptions(parseYmd(dateStr).getDay(), []) : masters.pools.map(p => [p.id, p.name]));
  el.value = before;
}

function fillFromPool() {
  const pool = masters.pools.find(p => p.id === $('fPool').value);
  if (!pool) return;
  $('fPlace').value = pool.name;
  $('fTime').value = pool.time;
  $('fLanes').value = pool.lanes;
  $('fMeeting').value = pool.meeting;
  $('fNote').value = pool.note;
  app.setColor(pool.color);
}
