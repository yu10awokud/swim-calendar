// ブログの新着一覧（RSS）から記事のタイトルだけを読み、どの日の練習の記事があるかを保存する。
// 使い方: node tools/update-posts.mjs 保存先.json [RSSのファイル]
// 新着一覧には最新の30件しか載らないため、前回までの結果に書き足していく。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { titleDates } from '../js/posts.js';
import { BLOG_URL, BLOG_FROM } from '../js/config.js';

const [out, file] = process.argv.slice(2);
let xml;
if (file) xml = readFileSync(file, 'utf8');
else {
  const res = await fetch(BLOG_URL + '?mode=rss', { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('ブログの新着一覧を読み込めませんでした: ' + res.status);
  xml = await res.text();
}

const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || [];
if (!items.length) throw new Error('ブログの新着一覧に記事が見つかりませんでした');

const posts = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).posts : {};
for (const item of items) {
  const title = (item.match(/<title>([\s\S]*?)<\/title>/) || [])[1];
  const posted = (item.match(/<dc:date>(\d{4}-\d{2}-\d{2})/) || [])[1];
  const id = (item.match(/eid=(\d+)/) || [])[1];
  if (!title || !posted || !id) continue;
  const dates = titleDates(title.replace(/<!\[CDATA\[|\]\]>/g, ''), posted).filter(d => d >= BLOG_FROM);
  if (dates.length) posts[id] = dates; // タイトルが直されたら、新しい日付に置き換わる
  else delete posts[id];
}
writeFileSync(out, JSON.stringify({ posts }, null, 1) + '\n');
console.log('記事 ' + Object.keys(posts).length + '件');
