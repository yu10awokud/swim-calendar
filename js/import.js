// 「毎週の予定」を1日ずつの予定に置き換え、プール・曜日・部員を登録する（新しい画面に切り替えるときに1回だけ使う）。
// 部員の名前などは公開リポジトリに入れず、このページを開くリンクの「#d=」の後ろで受け取る（サーバーには送られない）。
import * as fb from './vendor/firebase.js';
import { FIREBASE_CONFIG, EDITOR_EMAIL } from './config.js';
import { addDays, parseYmd, viewMonths, ymd } from './dates.js';

const app = fb.initializeApp(FIREBASE_CONFIG, 'editor');
const auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence] });
const db = fb.getFirestore(app);
if (FIREBASE_CONFIG.emulator) { // 試験用（公開サイトでは使わない）
  fb.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

const $ = id => document.getElementById(id);
const readAll = async name => (await fb.getDocs(fb.collection(db, name))).docs.map(d => ({ id: d.id, raw: d.data() }));
const nameOf = v => (v || '').replace(/^Ⓑ\s*/, '').replace(/^[？?]+$/, '');
const timeOf = v => (v || '').replace(/[～~]/g, '〜');

/** リンクに入っている設定。{ end, fixes: { 日付: [今の名前, 直した名前] }, pools, weekdays, members } */
function readSetup() {
  const code = new URLSearchParams(location.hash.slice(1)).get('d');
  if (!code) return null;
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function single(v, bulk) {
  return {
    title: v.title || '', startDate: v.startDate, endDate: v.endDate || v.startDate, color: v.color,
    type: v.type, place: v.place || '', blogUser: nameOf(v.blogUser), time: timeOf(v.time),
    recurrence: 'none', weekday: null, months: viewMonths(v.startDate, v.endDate || v.startDate),
    lanes: v.lanes || '', meeting: v.meeting || '', note: v.note || '', poolId: '', bulk
  };
}

/** 今の予定から、書き込む内容を作る。毎週の予定は setup.end までを1日ずつにする。 */
function convert(schedules, overrides, setup) {
  const weekly = schedules.filter(s => s.raw.recurrence === 'weekly');
  const plans = schedules.filter(s => s.raw.recurrence !== 'weekly').map(s => {
    const data = single(s.raw, s.raw.bulk === true);
    return { id: s.id, data, changed: data.blogUser !== (s.raw.blogUser || '') || data.time !== (s.raw.time || '') };
  });
  const put = (w, date, ov, bulk) => {
    const own = ov ? { ...ov.raw, color: ov.raw.color || w.raw.color } : {};
    const extra = Object.fromEntries(['lanes', 'meeting', 'note'].map(f => [f, own[f] ?? w.raw[f]]));
    plans.push({ id: w.id + '_' + date, data: single({ ...w.raw, ...own, ...extra, startDate: date, endDate: date }, bulk), changed: true });
  };
  weekly.forEach(w => {
    const changes = new Map(overrides.filter(o => o.raw.masterId === w.id).map(o => [o.raw.date, o]));
    for (let d = parseYmd(w.raw.startDate); ymd(d) <= setup.end; d = addDays(d, 7)) {
      const ov = changes.get(ymd(d));
      if (!ov || !ov.raw.hidden) put(w, ymd(d), ov, true);
    }
    // それより後ろは、先に変更が入っている日だけを写す（残りは一括登録で入れる）
    changes.forEach((ov, date) => { if (date > setup.end && !ov.raw.hidden) put(w, date, ov, false); });
  });

  const skipped = [];
  let fixed = 0;
  Object.entries(setup.fixes).forEach(([date, [before, after]]) => {
    const own = plans.filter(p => p.data.type === 'practice' && p.data.startDate === date);
    if (own.length === 1 && own[0].data.blogUser === before) {
      own[0].data.blogUser = after;
      own[0].changed = true;
      fixed++;
    } else skipped.push(date);
  });
  return { weekly, plans, fixed, skipped };
}

async function migrate(setup) {
  const [schedules, overrides, members] = await Promise.all(['schedules', 'overrides', 'members'].map(readAll));
  const { weekly, plans } = convert(schedules, overrides, setup);
  if (!weekly.length && !overrides.length && members.length) return false;

  // 1つにまとめて書き込むので、途中で失敗したときは何も変わらない
  const batch = fb.writeBatch(db);
  let count = 0;
  const set = (name, id, data) => { batch.set(fb.doc(db, name, id), data); count++; };
  const stamp = { updatedAt: fb.serverTimestamp() };

  plans.filter(p => p.changed).forEach(p => set('schedules', p.id, { ...p.data, ...stamp }));
  const now = new Date().toISOString().replace(/[:.]/g, '-');
  [['schedules', schedules], ['overrides', overrides]].forEach(([name, docs]) => {
    docs.forEach(d => set('backup', now + '_' + name + '_' + d.id, { from: name, id: d.id, data: d.raw }));
  });
  weekly.forEach(w => { batch.delete(fb.doc(db, 'schedules', w.id)); count++; });
  overrides.forEach(o => { batch.delete(fb.doc(db, 'overrides', o.id)); count++; });

  if (!members.length) {
    const pools = setup.pools.map((p, i) => ({ id: 'pool' + i, name: p[0], time: p[1] || '' }));
    pools.forEach(({ id, ...p }, i) => set('pools', id,
      { ...p, lanes: '', meeting: '', note: '', color: '#4f86ff', order: i, ...stamp }));
    Object.entries(setup.weekdays).forEach(([dow, [names, blog]]) => set('weekdays', dow,
      { pools: names.map(n => pools.find(p => p.name === n).id), blog, ...stamp }));
    const list = setup.members.map(([name, grade, sex, dept, role, status]) =>
      ({ name, grade, sex, dept, role, status, blog: true }));
    list.forEach((m, i) => set('members', 'member' + i, { ...m, order: i, ...stamp }));
    const roster = status => list.filter(m => m.status === status).sort((a, b) => b.grade - a.grade).map(m => m.name);
    set('public', 'roster', { active: roster('active'), former: roster('retired'), ...stamp });
  }
  if (count > 500) throw new Error('too many writes: ' + count);
  await batch.commit();
  return true;
}

const setup = readSetup();

async function start() {
  if (!setup) {
    $('summary').textContent = 'このページは、お渡ししたリンクから開いてください。';
    return;
  }
  const [schedules, overrides] = await Promise.all(['schedules', 'overrides'].map(readAll));
  const { weekly, plans, fixed, skipped } = convert(schedules, overrides, setup);
  if (!weekly.length && !overrides.length) {
    $('summary').textContent = '予定の移し替えは終わっています。このページは閉じてください。';
    return;
  }
  const end = parseYmd(setup.end);
  $('summary').textContent = [
    '・毎週の予定 ' + weekly.length + '件を、' + (end.getMonth() + 1) + '/' + end.getDate() + 'まで1日ずつの予定にします（予定は全部で' + plans.length + '件になります）',
    '・ブログ担当の名前を ' + fixed + '件直します' + (skipped.length ? '（' + skipped.join('、') + ' は、今の内容が変わっているため直しません）' : ''),
    '・プール ' + setup.pools.length + 'か所と、部員 ' + setup.members.length + '人を登録します',
    '・元の予定は、控えとして残します'
  ].join('\n');
  $('form').hidden = false;
}

$('form').addEventListener('submit', async e => {
  e.preventDefault();
  $('startBtn').disabled = true;
  $('result').textContent = '移し替えています。このままお待ちください...';
  try {
    await fb.signInWithEmailAndPassword(auth, EDITOR_EMAIL, $('pass').value);
    const done = await migrate(setup);
    $('form').hidden = true;
    $('result').textContent = done ? '完了しました。Claudeに「移し替え完了」とお伝えください。' : '予定の移し替えは、すでに終わっています。';
  } catch (err) {
    console.error(err);
    const wrong = String(err.code).startsWith('auth/') && err.code !== 'auth/network-request-failed';
    $('result').textContent = wrong ? 'パスワードが違います。もう一度入力してください。'
      : '移し替えできませんでした。ページを再読み込みして、もう一度お試しください。（' + (err.code || err.message) + '）';
    $('startBtn').disabled = false;
  }
});

start().catch(err => {
  console.error(err);
  $('summary').textContent = '今の予定を読み込めませんでした。ページを再読み込みしてください。';
});
