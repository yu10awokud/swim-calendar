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

// ブログの提出状況を表示する最初の日（これより前の練習は対象にしない）
export const BLOG_FROM = '2026-09-01';
