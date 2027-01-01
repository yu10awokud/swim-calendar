// 登録済みの予定を今の登録方法にそろえる。1回だけ使い、終わったら消すページ。
// ・場所に手で「オフ」と入れた日：プールの欄で「オフ」を選んだ状態にする（時間の欄に書いた理由は備考に移す）
// ・今日からあとの練習：マスタの内容（コース・集合・備考・色）にそろえる。時間がマスタと違う日は、特別な予定とみなして変えない
import * as store from './store.js';
import { parseYmd, ymd } from './dates.js';

const FIRST = new Date(2026, 6, 1); // 予定が入っている最初の月
const MONTHS = 24;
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
    Array.from({ length: MONTHS }, (_, i) => new Date(FIRST.getFullYear(), FIRST.getMonth() + i, 1))
      .map(d => store.loadMonth(d.getFullYear(), d.getMonth() + 1))));
  const plans = new Map(months.flatMap(m => m.schedules).map(s => [s.id, s]));
  const found = { change: [], skip: [] };
  [...plans.values()].filter(s => s.type === 'practice')
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1)).forEach(s => {
      if (/^(オフ|off)/i.test(s.place)) {
        if (s.poolId !== 'off') found.change.push(toOff(s));
        return;
      }
      if (s.startDate < ymd(now)) return;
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

/** 手で入力したオフを、プールの欄で「オフ」を選んだときと同じ内容にする */
function toOff(s) {
  const note = [s.time, s.note].filter(Boolean).join('\n');
  const next = { ...s, poolId: 'off', place: 'オフ', time: '', lanes: '', meeting: '', note, color: '#38b48b', blogUser: '' };
  const diffs = [s.place !== 'オフ' ? '表示：' + s.place + ' → オフ' : '', s.time ? '「' + s.time + '」を備考に移動' : ''].filter(Boolean);
  return { next, diffs: diffs.length ? diffs : ['見た目はそのまま'] };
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
