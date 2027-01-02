// 部のブログの新着一覧（最新30件）を読み、記事の番号・投稿日・タイトルをサイトに渡す。
// 一度読んだ結果は10分間使い回す。
function doGet() {
  const cache = CacheService.getScriptCache();
  let json = cache.get('items');
  if (!json) {
    const xml = UrlFetchApp.fetch('https://kpumswim.jugem.jp/?mode=rss').getContentText('UTF-8');
    const pick = (text, pattern) => (text.match(pattern) || [])[1] || '';
    const items = (xml.match(/<item[\s>][\s\S]*?<\/item>/g) || []).map(item => ({
      id: pick(item, /eid=(\d+)/),
      posted: pick(item, /<dc:date>(\d{4}-\d{2}-\d{2})/),
      title: pick(item, /<title>([\s\S]*?)<\/title>/)
    }));
    json = JSON.stringify({ items: items });
    if (items.length) cache.put('items', json, 600);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
