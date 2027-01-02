// 予定データの読み書き（Firebase）。画面側はこのファイルの関数だけを使う。
import * as fb from './vendor/firebase.js';
import { FIREBASE_CONFIG, EDITOR_EMAIL, POSTS_URL, LATEST_POSTS_URL } from './config.js';
import { viewMonths } from './dates.js';
import { titleDates } from './posts.js';

const DEFAULT_COLOR = '#4f86ff';
const TIMEOUT_MS = 15000;
const LATEST_TIMEOUT_MS = 6000;

// 閲覧用と編集用で接続を分ける。パスワードが無効になっても、閲覧には影響しない。
const readDb = fb.getFirestore(fb.initializeApp(FIREBASE_CONFIG, 'reader'));
const editorApp = fb.initializeApp(FIREBASE_CONFIG, 'editor');
const auth = fb.initializeAuth(editorApp, {
  persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence]
});
const editDb = fb.getFirestore(editorApp);

if (FIREBASE_CONFIG.emulator) { // 試験用（公開サイトでは使わない）
  fb.connectFirestoreEmulator(readDb, '127.0.0.1', 8080);
  fb.connectFirestoreEmulator(editDb, '127.0.0.1', 8080);
  fb.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

/** code: 'conflict'（他の人が先に変更）/ 'timeout' */
export class StoreError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function withTimeout(promise) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new StoreError('timeout', '通信に時間がかかりすぎています')), TIMEOUT_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// ===== パスワード =====

export async function isEditor() {
  await auth.authStateReady();
  return !!auth.currentUser && auth.currentUser.email === EDITOR_EMAIL;
}

export async function unlock(passphrase) {
  await withTimeout(fb.signInWithEmailAndPassword(auth, EDITOR_EMAIL, passphrase));
}

export async function lock() {
  await fb.signOut(auth);
}

// ===== 読み込み =====

/** 更新の目印（_rev）。編集中に他の人が変更したかどうかを、これで見分ける。 */
function revOf(data) { return data.updatedAt ? data.updatedAt.toMillis() : 0; }

function toSchedule(snap) {
  const { months, updatedAt, ...s } = snap.data();
  return { ...s, id: snap.id, _rev: revOf({ updatedAt }) };
}

/** 指定した月の表示に必要な予定を読み込む */
export async function loadMonth(year, month) {
  const key = year + '-' + String(month).padStart(2, '0');
  const snap = await withTimeout(fb.getDocs(
    fb.query(fb.collection(readDb, 'schedules'), fb.where('months', 'array-contains', key))));
  return { schedules: snap.docs.map(toSchedule) };
}

/** ブログ担当の記録。閲覧者にも見せるので、部員の情報は名前だけを、現役と引退に分けて返す。 */
export async function loadBlogRecords(from, to) {
  const [plans, open] = await withTimeout(Promise.all([
    fb.getDocs(fb.query(fb.collection(readDb, 'schedules'),
      fb.where('startDate', '>=', from), fb.where('startDate', '<=', to))),
    fb.getDocs(fb.collection(readDb, 'public'))
  ]));
  const roster = open.docs.find(d => d.id === 'roster');
  const { active = [], former = [] } = roster ? roster.data() : {};
  return {
    names: active, former,
    entries: plans.docs.map(toSchedule).filter(s => s.type === 'practice' && s.blogUser)
      .map(s => ({ id: s.id, date: s.startDate, place: s.place, name: s.blogUser }))
  };
}

/** GitHub が1日に数回、自動で書き足している一覧（9月からのすべての記事） */
async function savedPosts() {
  const res = await withTimeout(fetch(POSTS_URL, { cache: 'no-cache' }));
  if (!res.ok) throw new StoreError('posts', 'ブログの記事一覧を読み込めませんでした');
  return (await res.json()).posts;
}

/** 今のブログの最新30件。読めなくても、GitHub の一覧だけで表示を続ける。 */
async function latestPosts() {
  if (!LATEST_POSTS_URL) return {};
  try {
    const res = await fetch(LATEST_POSTS_URL, { signal: AbortSignal.timeout(LATEST_TIMEOUT_MS) });
    const { items } = await res.json();
    return Object.fromEntries(items.filter(p => p.id && p.posted).map(p => [p.id, titleDates(p.title, p.posted)]));
  } catch (err) {
    console.warn('最新の記事を確認できませんでした', err);
    return {};
  }
}

/** ブログに記事がある練習日の一覧。同じ記事が両方にあれば、最新のタイトルを使う。 */
export async function loadPostDates() {
  const [saved, latest] = await Promise.all([savedPosts(), latestPosts()]);
  return Object.values({ ...saved, ...latest }).flat();
}

// ===== お知らせ =====

/** お知らせの一覧。「非表示」のものは、編集者だけが読み込める。 */
export async function loadNotices() {
  const editor = await isEditor();
  const snap = await withTimeout(fb.getDocs(editor ? fb.collection(editDb, 'notices')
    : fb.query(fb.collection(readDb, 'notices'), fb.where('open', '==', true))));
  return snap.docs.map(d => { const { updatedAt, open, ...n } = d.data(); return { ...n, id: d.id }; });
}

/** id があれば変更、なければ追加する。show は 'home'（ホームに表示）/ 'list'（一覧のみ）/ 'hidden'（非表示） */
export async function saveNotice({ id, date, title, body, show, order }) {
  const col = fb.collection(editDb, 'notices');
  const batch = fb.writeBatch(editDb);
  batch.set(id ? fb.doc(col, id) : fb.doc(col),
    { date, title, body, show, order, open: show !== 'hidden', updatedAt: fb.serverTimestamp() });
  await withTimeout(batch.commit());
}

export async function deleteNotice(id) {
  const batch = fb.writeBatch(editDb);
  batch.delete(fb.doc(editDb, 'notices', id));
  await withTimeout(batch.commit());
}

// ===== 予定の書き込み =====

function buildSchedule(rec) {
  const endDate = rec.endDate || rec.startDate;
  return {
    title: rec.title || '',
    startDate: rec.startDate,
    endDate: endDate,
    color: rec.color || DEFAULT_COLOR,
    type: rec.type || 'event',
    place: rec.place || '',
    blogUser: rec.blogUser || '',
    time: rec.time || '',
    recurrence: 'none',
    weekday: null,
    months: viewMonths(rec.startDate, endDate),
    lanes: rec.lanes || '',
    meeting: rec.meeting || '',
    note: rec.note || '',
    poolId: rec.poolId || '',
    bulk: !!rec.bulk, // 一括登録で入れた練習か
    updatedAt: fb.serverTimestamp()
  };
}

/**
 * 画面で見ていた内容（rev）から変わっていなければ、まとめて書き込む。1件でも変わっていたら何も書き込まない。
 * jobs は { ref, rev, set } / { ref, rev, update } / { ref, rev }（削除）。rev が null なら「まだ無い」ことを確かめる。
 */
function guarded(jobs) {
  return withTimeout(fb.runTransaction(editDb, async tx => {
    const snaps = await Promise.all(jobs.map(j => tx.get(j.ref)));
    snaps.forEach((snap, i) => {
      const current = snap.exists() ? revOf(snap.data()) : null;
      if (current !== jobs[i].rev) throw new StoreError('conflict', '他の人が先に変更しました');
    });
    jobs.forEach(j => {
      if (j.set) tx.set(j.ref, j.set);
      else if (j.update) tx.update(j.ref, j.update);
      else tx.delete(j.ref);
    });
  }));
}

function scheduleRef(id) {
  const col = fb.collection(editDb, 'schedules');
  return id ? fb.doc(col, id) : fb.doc(col);
}

export async function saveSchedule(rec, rev) {
  await guarded([{ ref: scheduleRef(rec.id), rev: rec.id ? rev : null, set: buildSchedule(rec) }]);
}

export async function deleteSchedule(id, rev) {
  await guarded([{ ref: scheduleRef(id), rev }]);
}

/** 練習をまとめて登録・変更（save）・削除（remove）する */
export async function savePlans(save, remove) {
  const fresh = save.filter(s => !s.id).map(s => s.startDate).sort();
  if (fresh.length) {
    // 画面を開いたあとに、他の人が同じ日の練習を登録していないか確かめる
    const snap = await withTimeout(fb.getDocs(fb.query(fb.collection(editDb, 'schedules'),
      fb.where('startDate', '>=', fresh[0]), fb.where('startDate', '<=', fresh[fresh.length - 1]))));
    if (snap.docs.some(d => d.data().type === 'practice' && fresh.includes(d.data().startDate))) {
      throw new StoreError('conflict', '他の人が先に登録しました');
    }
  }
  await guarded(save.map(s => ({ ref: scheduleRef(s.id), rev: s.id ? s._rev : null, set: buildSchedule(s) }))
    .concat(remove.map(s => ({ ref: scheduleRef(s.id), rev: s._rev }))));
}

/** ブログ担当をまとめて保存する。list は [{ id, rev, blogUser }] */
export async function saveBlogs(list) {
  await guarded(list.map(b => ({
    ref: scheduleRef(b.id), rev: b.rev, update: { blogUser: b.blogUser, updatedAt: fb.serverTimestamp() }
  })));
}

// ===== マスタ（プール・曜日・部員）。編集者だけが読み書きできる =====

async function readAll(name) {
  const snap = await withTimeout(fb.getDocs(fb.collection(editDb, name)));
  return snap.docs.map(d => { const { updatedAt, ...v } = d.data(); return { ...v, id: d.id }; })
    .sort((a, b) => (a.order || 0) - (b.order || 0));
}

export async function loadMasters() {
  const [pools, days, members] = await Promise.all(['pools', 'weekdays', 'members'].map(readAll));
  return {
    pools, members,
    weekdays: Object.fromEntries(days.map(d => [d.id, d.pools])),
    blogDays: days.filter(d => d.blog).map(d => Number(d.id))
  };
}

/** id があれば変更、なければ一番後ろに追加する */
function putMaster(batch, name, { id, ...data }, order) {
  const col = fb.collection(editDb, name);
  const stamp = { updatedAt: fb.serverTimestamp() };
  if (id) batch.update(fb.doc(col, id), { ...data, ...stamp });
  else batch.set(fb.doc(col), { ...data, order, ...stamp });
}

export async function savePool(pool) {
  const batch = fb.writeBatch(editDb);
  putMaster(batch, 'pools', pool, Date.now());
  await withTimeout(batch.commit());
}

function setWeekday(batch, dow, pools, blog) {
  batch.set(fb.doc(editDb, 'weekdays', String(dow)), { pools, blog, updatedAt: fb.serverTimestamp() });
}

export async function saveWeekday(dow, pools, blog) {
  const batch = fb.writeBatch(editDb);
  setWeekday(batch, dow, pools, blog);
  await withTimeout(batch.commit());
}

/** 閲覧者にも見せる部員の名前（現役・引退）を作り直す。回生・性別・学科は含めない。 */
function setRoster(batch, members) {
  const list = status => members.filter(m => m.status === status)
    .sort((a, b) => (b.grade || 0) - (a.grade || 0)).map(m => m.name);
  batch.set(fb.doc(editDb, 'public', 'roster'),
    { active: list('active'), former: list('retired'), updatedAt: fb.serverTimestamp() });
}

export async function saveMembers(list) {
  const batch = fb.writeBatch(editDb);
  let members = await readAll('members');
  for (const [i, m] of list.entries()) {
    putMaster(batch, 'members', m, Date.now() + i);
    const before = m.id && members.find(x => x.id === m.id);
    if (before) {
      members = members.map(x => (x === before ? { ...x, ...m } : x));
      if (before.name !== m.name) {
        // 名前を変えたら、これまでの担当の記録も新しい名前にそろえる
        const own = await withTimeout(fb.getDocs(
          fb.query(fb.collection(editDb, 'schedules'), fb.where('blogUser', '==', before.name))));
        own.docs.forEach(d => batch.update(d.ref, { blogUser: m.name, updatedAt: fb.serverTimestamp() }));
      }
    } else members.push(m);
  }
  setRoster(batch, members);
  await withTimeout(batch.commit());
}

/** kind は 'pool' か 'member'。登録済みの予定は変わらない。 */
export async function deleteMaster(kind, id) {
  const batch = fb.writeBatch(editDb);
  if (kind === 'pool') {
    (await readAll('weekdays')).filter(d => d.pools.includes(id))
      .forEach(d => setWeekday(batch, d.id, d.pools.filter(x => x !== id), d.blog));
    batch.delete(fb.doc(editDb, 'pools', id));
  } else {
    setRoster(batch, (await readAll('members')).filter(m => m.id !== id));
    batch.delete(fb.doc(editDb, 'members', id));
  }
  await withTimeout(batch.commit());
}
