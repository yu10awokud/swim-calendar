// Firebase の接続先。公開してよい情報です（データは firestore.rules で守っています）。
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyCQoy8qxkkg_sUA4ZR_3LxjmRNwGIIkoLw',
  authDomain: 'swim-calender.firebaseapp.com',
  projectId: 'swim-calender',
  storageBucket: 'swim-calender.firebasestorage.app',
  messagingSenderId: '868330139328',
  appId: '1:868330139328:web:b7abd69ae49b7435244725'
};

// 編集用アカウントを区別するための架空のアドレス。パスワードはここに書かないこと。
export const EDITOR_EMAIL = 'swim-editor@example.com';

// 部のブログのURL。空のあいだは「ブログを見る」ボタンを表示しない。
export const BLOG_URL = 'https://kpumswim.jugem.jp/';

// 「ブログを書く」で開く、ブログの管理者ページ
export const BLOG_WRITE_URL = 'https://kpumswim.jugem.jp/manage/';

// ブログに記事がある練習日の一覧（.github/workflows/blog-posts.yml が自動で作り直す）
export const POSTS_URL = 'https://raw.githubusercontent.com/yu10awokud/swim-calendar/blog-data/blog-posts.json';

// 最新の記事をその場で確かめる GAS（gas/blog-latest.gs）のURL。空のあいだは、上の一覧だけを使う
export const LATEST_POSTS_URL = 'https://script.google.com/macros/s/AKfycby92p0huo4tk5Gef8GhIrBg99N3rc-hAvHNpxON1AoJGU9wxcnBZ8OnZTb2N2dJsX-2/exec';

// ブログの担当回数と提出状況を数え始める日（これより前の練習は対象にしない）
export const BLOG_FROM = '2026-09-01';

// ブログの担当回数を数え始める月（幹部交代の月）。ここから1年ごとに区切る
export const YEAR_START = 9;
