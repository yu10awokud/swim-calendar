// 部のブログの新着一覧（最新30件）を10分ごとに確かめ、記事のタイトルと、それを見つけた時刻を記録してサイトに渡す。
// ブログに表示される投稿時刻は書く人が自由に決められるため、提出の記録には、ここで見つけた時刻を使う。

// 最初に1回だけ実行する。今ある記事は「時刻の記録なし」として覚え、10分ごとの確認を始める。
function setup() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('check').timeBased().everyMinutes(10).create();
  check();
}

function doGet() {
  const json = CacheService.getScriptCache().get('items') || check();
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function check() {
  const xml = UrlFetchApp.fetch('https://kpumswim.jugem.jp/?mode=rss').getContentText('UTF-8');
  const pick = (text, pattern) => (text.match(pattern) || [])[1] || '';
  const store = PropertiesService.getScriptProperties();
  const known = store.getProperties();
  const first = !Object.keys(known).length;
  const now = first ? '' : Utilities.formatDate(new Date(), 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm");
  const items = (xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map(item => {
    const id = pick(item, /eid=(\d+)/);
    const title = pick(item, /<title>([\s\S]*?)<\/title>/);
    // log は [[タイトル, 見つけた時刻], ...]。タイトルが直されたら書き足す
    const log = JSON.parse(known[id] || '[]');
    if (id && title && (!log.length || log[log.length - 1][0] !== title)) {
      log.push([title, now]);
      store.setProperty(id, JSON.stringify(log));
    }
    return { id: id, posted: pick(item, /<dc:date>(\d{4}-\d{2}-\d{2})/), title: title, log: log };
  });
  const json = JSON.stringify({ items: items });
  if (items.length) CacheService.getScriptCache().put('items', json, 900);
  return json;
}
