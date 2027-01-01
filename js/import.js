// スプレッドシートからコピーした内容（タブ区切り）を読み取り、予定として登録する。
import * as store from './store.js';
import { ymd, parseYmd, addDays } from './dates.js';

const SCHEDULE_COLS = ['id', 'title', 'startDate', 'endDate', 'color', 'type', 'place', 'blogUser', 'time', 'recurrence', 'weekday'];
const OVERRIDE_COLS = ['masterId', 'date', 'title', 'place', 'blogUser', 'time', 'color', 'hidden'];

/** タブ区切りの文字を行と列に分ける（セル内の改行は "..." で囲まれている） */
function parseTsv(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  const t = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === '\t') { rows[rows.length - 1].push(cell); cell = ''; }
    else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

function toObjects(text, cols, sheetName) {
  const rows = parseTsv(text);
  if (!rows.length) return [];
  const head = rows[0].map(v => v.trim());
  const missing = cols.filter(c => !head.includes(c));
  if (missing.length) throw new Error('「' + sheetName + '」の見出しの行が見つかりません。シート全体をコピーして貼り付けてください。');
  return rows.slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    cols.forEach(c => { o[c] = (r[head.indexOf(c)] || '').trim(); });
    return o;
  });
}

function normDate(v) {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(v);
  if (!m) return '';
  const s = m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
  return ymd(parseYmd(s)) === s ? s : '';
}

function normColor(v) { return /^#[0-9a-f]{6}$/i.test(v) ? v : ''; }
// 「7:20」だけのセルは、シートが時刻として「7:20:00」に変えるので元に戻す
function normTime(v) { return v.replace(/^(\d{1,2}:\d{2}):00$/, '$1'); }

function readInput() {
  const problems = [];
  const schedules = [], overrides = [];
  toObjects(document.getElementById('schedulesText').value, SCHEDULE_COLS, '予定').forEach(r => {
    const where = '「予定」' + r._row + '行目：';
    const start = normDate(r.startDate);
    let end = normDate(r.endDate) || start;
    if (!r.id) { problems.push(where + 'id が空のため取り込みません（今の予定表にも表示されていません）'); return; }
    if (!start) { problems.push(where + '開始日を読み取れないため取り込みません'); return; }
    if (end < start) { problems.push(where + '終了日が開始日より前のため、1日だけの予定にします'); end = start; }
    if (parseYmd(end) > addDays(parseYmd(start), 730)) { problems.push(where + '期間が2年を超えるため取り込みません'); return; }
    if (r.recurrence === 'weekly' && r.weekday !== '' && Number(r.weekday) !== parseYmd(start).getDay()) {
      problems.push(where + '曜日の番号と開始日の曜日が違うため取り込みません'); return;
    }
    schedules.push({
      id: r.id, title: r.title, startDate: start, endDate: end, color: normColor(r.color),
      type: r.type === 'practice' ? 'practice' : 'event', place: r.place, blogUser: r.blogUser,
      time: normTime(r.time), recurrence: r.recurrence === 'weekly' ? 'weekly' : 'none'
    });
  });
  const ids = new Set(schedules.map(s => s.id));
  toObjects(document.getElementById('overridesText').value, OVERRIDE_COLS, '例外').forEach(r => {
    const where = '「例外」' + r._row + '行目：';
    const date = normDate(r.date);
    if (!r.masterId || !date) { problems.push(where + '予定の id か日付を読み取れないため取り込みません'); return; }
    if (!ids.has(r.masterId)) { problems.push(where + '元の予定が無いため取り込みません'); return; }
    overrides.push({
      masterId: r.masterId, date: date, title: r.title, place: r.place, blogUser: r.blogUser,
      time: normTime(r.time), color: normColor(r.color), hidden: r.hidden.toLowerCase() === 'true'
    });
  });
  return { schedules, overrides, problems };
}

const result = document.getElementById('result');
const importBtn = document.getElementById('importBtn');
let checked = null;

document.getElementById('checkBtn').addEventListener('click', () => {
  checked = null;
  importBtn.disabled = true;
  try {
    const d = readInput();
    if (!d.schedules.length) throw new Error('取り込める予定がありません。「予定」シートの内容を貼り付けてください。');
    const weekly = d.schedules.filter(s => s.recurrence === 'weekly').length;
    result.textContent = '取り込む内容：\n・予定 ' + d.schedules.length + '件（うち毎週 ' + weekly + '件）\n・「この日だけ」の変更 ' + d.overrides.length + '件\n' +
      (d.problems.length ? '\n確認が必要な行：\n' + d.problems.join('\n') : '\n問題のある行はありません。');
    checked = d;
    importBtn.disabled = false;
  } catch (err) {
    result.textContent = err.message;
  }
});

['schedulesText', 'overridesText'].forEach(id => {
  document.getElementById(id).addEventListener('input', () => { checked = null; importBtn.disabled = true; });
});

importBtn.addEventListener('click', async () => {
  importBtn.disabled = true;
  result.textContent = '取り込み中です。このままお待ちください...';
  try {
    const pass = document.getElementById('pass').value;
    if (pass || !(await store.isEditor())) await store.unlock(pass);
    const r = await store.importAll(checked.schedules, checked.overrides);
    result.textContent = '完了しました。\n・新しく取り込んだもの ' + r.added + '件\n・既にあったため飛ばしたもの ' + r.skipped + '件';
  } catch (err) {
    console.error(err);
    const auth = String(err.code).startsWith('auth/') && err.code !== 'auth/network-request-failed';
    result.textContent = auth ? 'パスワードが違います。入力し直して、もう一度「取り込む」を押してください。'
      : '取り込みに失敗しました。もう一度「取り込む」を押してください（二重には登録されません）。';
    importBtn.disabled = false;
  }
});
