// ブログの新着一覧（RSS）から記事のタイトルだけを読み、どの日の練習の記事があるかを保存する。
// 使い方: node tools/update-posts.mjs 保存先.json [RSSのファイル [GASの結果のファイル]]
// 新着一覧には最新の30件しか載らないため、前回までの結果に書き足していく。
// judged には、練習日ごとに、システムがその日の記事だと判定した時刻を残す（GAS が10分ごとに確かめた時刻）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { judgedAt, titleDates } from '../js/posts.js';
import { BLOG_URL, BLOG_FROM, LATEST_POSTS_URL } from '../js/config.js';

const [out, file, gasFile] = process.argv.slice(2);
let xml;
if (file) xml = readFileSync(file, 'utf8');
else {
  const res = await fetch(BLOG_URL + '?mode=rss', { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('ブログの新着一覧を読み込めませんでした: ' + res.status);
  xml = await res.text();
}

const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || [];
if (!items.length) throw new Error('ブログの新着一覧に記事が見つかりませんでした');

const { posts = {}, judged = {} } = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
const before = new Set(Object.values(posts).flat());
for (const item of items) {
  const title = (item.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
  const posted = (item.match(/<dc:date>(\d{4}-\d{2}-\d{2})/) || [])[1];
  const id = (item.match(/eid=(\d+)/) || [])[1];
  if (!title || !posted || !id) continue;
  const dates = titleDates(title, posted).filter(d => d >= BLOG_FROM);
  if (dates.length) posts[id] = dates; // タイトルが直されたら、新しい日付に置き換わる
  else delete posts[id];
}

let found = [];
try {
  const text = gasFile ? readFileSync(gasFile, 'utf8') : file ? '{"items":[]}'
    : await (await fetch(LATEST_POSTS_URL, { signal: AbortSignal.timeout(60000) })).text();
  found = JSON.parse(text).items;
} catch (err) {
  console.warn('GAS の記録を読めませんでした。新しい記事は、今の時刻で記録します', err.message);
}
const now = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Tokyo' }).slice(0, 16).replace(' ', 'T');
const after = new Set(Object.values(posts).flat());
for (const date of after) {
  const times = found.filter(p => p.posted).map(p => judgedAt(p.log, p.posted, date)).concat(judged[date]).filter(Boolean).sort();
  if (times.length) judged[date] = times[0];
  else if (!before.has(date) && before.size) judged[date] = now;
}
for (const date of Object.keys(judged)) if (!after.has(date)) delete judged[date];
writeFileSync(out, JSON.stringify({ posts, judged }, null, 1) + '\n');
console.log('記事 ' + Object.keys(posts).length + '件');
