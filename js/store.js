// 予定データの読み書き（Firebase）。画面側はこのファイルの関数だけを使う。
import * as fb from './vendor/firebase.js';
import { FIREBASE_CONFIG, EDITOR_EMAIL } from './config.js';
import { gridRange, parseYmd, viewMonths } from './dates.js';

const DEFAULT_COLOR = '#4f86ff';
const TIMEOUT_MS = 15000;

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

function toOverride(snap) {
  const { updatedAt, ...o } = snap.data();
  return { ...o, _rev: revOf({ updatedAt }) };
}

/** 指定した月の表示に必要な予定と、「この日だけ」の変更を読み込む */
export async function loadMonth(year, month) {
  const g = gridRange(year, month);
  const key = year + '-' + String(month).padStart(2, '0');
  const schedules = fb.collection(readDb, 'schedules');
  const [weekly, single, overrides] = await withTimeout(Promise.all([
    fb.getDocs(fb.query(schedules, fb.where('recurrence', '==', 'weekly'))),
    fb.getDocs(fb.query(schedules, fb.where('months', 'array-contains', key))),
    fb.getDocs(fb.query(fb.collection(readDb, 'overrides'),
      fb.where('date', '>=', g.start), fb.where('date', '<=', g.end)))
  ]));
  return {
    schedules: weekly.docs.concat(single.docs).map(toSchedule),
    overrides: overrides.docs.map(toOverride)
  };
}

// ===== 書き込み =====

export function buildSchedule(rec) {
  const weekly = rec.recurrence === 'weekly';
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
    recurrence: weekly ? 'weekly' : 'none',
    weekday: weekly ? parseYmd(rec.startDate).getDay() : null,
    months: weekly ? [] : viewMonths(rec.startDate, endDate),
    lanes: rec.lanes || '',
    meeting: rec.meeting || '',
    note: rec.note || '',
    updatedAt: fb.serverTimestamp()
  };
}

export function buildOverride(ov) {
  const data = {
    masterId: ov.masterId,
    date: ov.date,
    title: ov.title || '',
    place: ov.place || '',
    blogUser: ov.blogUser || '',
    time: ov.time || '',
    color: ov.color || '',
    hidden: ov.hidden === true,
    updatedAt: fb.serverTimestamp()
  };
  // 指定がない項目は保存しない（毎週の内容がそのまま使われる）
  ['lanes', 'meeting', 'note'].forEach(f => { if (ov[f] !== undefined) data[f] = ov[f]; });
  return data;
}

/** 画面で見ていた内容（rev）から変わっていなければ書き込む。rev が null なら「まだ無い」ことを確かめる。 */
function guarded(ref, rev, write) {
  return withTimeout(fb.runTransaction(editDb, async tx => {
    const snap = await tx.get(ref);
    const current = snap.exists() ? revOf(snap.data()) : null;
    if (current !== rev) throw new StoreError('conflict', '他の人が先に変更しました');
    write(tx);
  }));
}

export async function saveSchedule(rec, rev) {
  const col = fb.collection(editDb, 'schedules');
  const ref = rec.id ? fb.doc(col, rec.id) : fb.doc(col);
  await guarded(ref, rec.id ? rev : null, tx => tx.set(ref, buildSchedule(rec)));
}

/** 予定を削除する。毎週の予定なら「この日だけ」の変更も一緒に消す。 */
export async function deleteSchedule(id, rev) {
  const overrides = await withTimeout(fb.getDocs(
    fb.query(fb.collection(editDb, 'overrides'), fb.where('masterId', '==', id))));
  const ref = fb.doc(editDb, 'schedules', id);
  await guarded(ref, rev, tx => {
    overrides.docs.forEach(d => tx.delete(d.ref));
    tx.delete(ref);
  });
}

function overrideRef(masterId, date) { return fb.doc(editDb, 'overrides', masterId + '_' + date); }

export async function saveOverride(ov, rev) {
  const ref = overrideRef(ov.masterId, ov.date);
  await guarded(ref, rev, tx => tx.set(ref, buildOverride(ov)));
}

export async function deleteOverride(masterId, date, rev) {
  const ref = overrideRef(masterId, date);
  await guarded(ref, rev, tx => tx.delete(ref));
}

// ===== 取り込み（import.html 用） =====

/** まだ登録されていないものだけを追加する。既にあるものは上書きしない。 */
export async function importAll(schedules, overrides) {
  const jobs = schedules.map(s => ['schedules', s.id, buildSchedule(s)])
    .concat(overrides.map(o => ['overrides', o.masterId + '_' + o.date, buildOverride(o)]));
  const existing = new Set();
  for (const name of ['schedules', 'overrides']) {
    const snap = await withTimeout(fb.getDocs(fb.collection(editDb, name)));
    snap.docs.forEach(d => existing.add(name + '/' + d.id));
  }
  const fresh = jobs.filter(([name, id]) => !existing.has(name + '/' + id));
  for (let i = 0; i < fresh.length; i += 200) {
    const batch = fb.writeBatch(editDb);
    fresh.slice(i, i + 200).forEach(([name, id, data]) => batch.set(fb.doc(editDb, name, id), data));
    await withTimeout(batch.commit());
  }
  return { added: fresh.length, skipped: jobs.length - fresh.length };
}

/** ブログに記事がある練習日の一覧。定期的に自動で作り直されるファイルを読む。 */
export async function loadPostDates() {
  const res = await fetch('data/blog-posts.json', { cache: 'no-cache' });
  if (!res.ok) throw new StoreError('posts', 'ブログの記事一覧を読み込めませんでした');
  return Object.values((await res.json()).posts).flat();
}
