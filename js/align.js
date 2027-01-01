// 今日からあとの登録済みの練習を、マスタの内容（コース・集合・備考・色）にそろえる。1回だけ使い、終わったら消すページ。
// 時間がマスタと違う日は、その日だけの特別な予定とみなして変えない。入力済みの備考と、ブログ担当も変えない。
import * as store from './store.js';
import { parseYmd, ymd } from './dates.js';

const MONTHS = 12; // 今月から何か月先まで見るか
const LABELS = [['place', '場所'], ['lanes', 'コース'], ['meeting', '集合'], ['note', '備考'], ['color', '色']];
const $ = id => document.getElementById(id);
const plain = s => (s || '').replace(/[～~]/g, '〜').trim();
let changes = [];

function dateLabel(date) {
  const d = parseYmd(date);
  return (d.getMonth() + 1) + '/' + d.getDate() + '(' + '日月火水木金土'[d.getDay()] + ')';
}

/** 変える予定と、時間が違うので変えない予定を調べる */
async function findChanges() {
  const now = new Date();
  const [{ pools }, ...months] = await Promise.all([store.loadMasters()].concat(
    Array.from({ length: MONTHS }, (_, i) => new Date(now.getFullYear(), now.getMonth() + i, 1))
      .map(d => store.loadMonth(d.getFullYear(), d.getMonth() + 1))));
  const plans = new Map(months.flatMap(m => m.schedules).map(s => [s.id, s]));
  const found = { change: [], skip: [] };
  [...plans.values()].filter(s => s.type === 'practice' && s.startDate >= ymd(now))
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1)).forEach(s => {
      const pool = pools.find(p => p.id === s.poolId) || pools.find(p => p.name === s.place);
      if (!pool) return;
      const next = { ...s, poolId: pool.id, place: pool.name, time: s.time || pool.time, lanes: pool.lanes || '',
                     meeting: pool.meeting || '', note: s.note || pool.note || '', color: pool.color };
      const diffs = LABELS.filter(([f]) => plain(s[f]) !== plain(next[f]))
        .map(([f, label]) => (f === 'color' ? '色を変更' : label + '：' + (s[f] ? s[f] + ' → ' : '') + (next[f] || 'なし')));
      if (!s.time && pool.time) diffs.unshift('時間：' + pool.time);
      if (s.time && plain(s.time) !== plain(pool.time)) found.skip.push(s);
      else if (diffs.length) found.change.push({ next, diffs });
    });
  return found;
}

async function showChanges() {
  $('passForm').hidden = true;
  $('message').textContent = '確認中...';
  const { change, skip } = await findChanges();
  changes = change;
  $('list').innerHTML = '';
  change.forEach(({ next, diffs }) => {
    const li = document.createElement('li');
    li.textContent = dateLabel(next.startDate) + ' ' + next.place;
    const text = document.createElement('span');
    text.textContent = diffs.join(' / ');
    li.appendChild(text);
    $('list').appendChild(li);
  });
  $('message').textContent = (change.length ? '次の' + change.length + '日分を変更します。' : '変更が必要な練習はありません。') +
    (skip.length ? '\n時間がマスタと違う日は変えません：' + skip.map(s => dateLabel(s.startDate) + ' ' + s.place).join('、') : '');
  $('startBtn').textContent = change.length + '日分を変更する';
  $('startBtn').hidden = !change.length;
  $('homeLink').hidden = !!change.length;
}

function showError(err) {
  console.error(err);
  const wrong = ['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials', 'auth/missing-password'];
  $('message').textContent = wrong.includes(err.code) ? 'パスワードが違います。'
    : err.code === 'conflict' ? 'ほかの変更と重なったため、何も変更していません。ページを再読み込みしてください。'
      : 'うまくいきませんでした。通信環境を確認し、ページを再読み込みしてください。';
}

$('passForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    await store.unlock($('pass').value);
    await showChanges();
  } catch (err) { showError(err); $('passForm').hidden = false; }
});

$('startBtn').addEventListener('click', async () => {
  $('startBtn').disabled = true;
  $('message').textContent = '変更中...';
  try {
    await store.savePlans(changes.map(c => c.next), []);
    $('list').innerHTML = '';
    $('startBtn').hidden = true;
    $('message').textContent = changes.length + '日分を変更しました。';
    $('homeLink').hidden = false;
  } catch (err) { showError(err); }
});

store.isEditor().then(ok => {
  if (ok) return showChanges();
  $('message').textContent = '';
  $('passForm').hidden = false;
}).catch(showError);
