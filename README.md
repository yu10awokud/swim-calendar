# 部活カレンダー

水泳部の予定表です。

- 画面：このリポジトリ（HTML・CSS・JavaScript）を GitHub Pages で公開
- 予定データ：Firebase の Firestore に保存
- 閲覧は誰でも可能。追加・編集・削除にはパスワードが必要

## 画面の構成

下のボタン（PC では上）で切り替えます。

- ブログ：表示中の月のブログ担当の一覧
- ホーム：カレンダー。日付を押すと、場所・時間・コース・集合などを表示
- 編集者用：予定の追加・変更・削除。編集用のパスワードが必要

## 予定を変更する

「編集者用」を開いてパスワードを入力し、日付を押して追加・編集します。パスワードは端末ごとに最初の1回だけ必要です。他の人の変更は、「更新」ボタンかページの再読み込みで表示されます。

毎週の予定は「この日だけ」か「毎週すべて」を選んで変更できます。

## 画面を変更する

Claude にこのリポジトリの変更を依頼し、`main` に push すると、数分から10分ほどでサイトに反映されます。反映されないときは、ページを再読み込みしてください。

`css/style.css`、`js/app.js`、`js/import.js` を変更したときは、`index.html` と `import.html` の `?v=3` の数字を1つ増やします。増やさないと、スマホに古いデザインがしばらく残ることがあります。

## パスワードを変更する

1. [Firebase コンソール](https://console.firebase.google.com)でプロジェクト `swim-calender` を開く
2. 「Authentication」→「ユーザー」で `swim-editor@example.com` を削除する
3. 「ユーザーを追加」で、同じ `swim-editor@example.com` と新しいパスワードを登録する

以前のパスワードを使っていた端末は、最長1時間ほどで編集できなくなります。`swim-editor@example.com` は架空のアドレスなので、変更しないでください。

## 担当者を引き継ぐ

1. GitHub：リポジトリの「Settings」→「Collaborators」で、新しい担当者を追加する
2. Firebase：「プロジェクトの設定」→「ユーザーと権限」で、新しい担当者を「オーナー」として追加する
3. 新しい担当者が両方を開けることを確認してから、パスワードを変更する

## 公開してはいけないもの

このリポジトリは誰でも見られます。次のものは入れないでください。

- パスワード、パスワード、秘密鍵
- 予定データ、部員の名前、スクリーンショット
- スプレッドシートの ID や URL

`js/config.js` の `apiKey` は接続先を示すもので、公開して問題ありません。データは `firestore.rules` で守っています。

## ファイルの役割

| ファイル | 内容 |
|---|---|
| `index.html` / `css/style.css` | 画面の構成と見た目 |
| `js/app.js` | カレンダーの表示、入力画面、JPG 出力 |
| `js/store.js` | Firebase との読み書き、パスワードの確認 |
| `js/dates.js` | 日付の計算 |
| `js/holidays.js` | 祝日の一覧（2036年まで。以降は追記が必要） |
| `js/config.js` | Firebase の接続先 |
| `js/vendor/firebase.js` | Firebase の公式ライブラリ（自動生成。直接編集しない） |
| `import.html` / `js/import.js` | スプレッドシートからの取り込み |
| `firestore.rules` | 誰が読み書きできるかのルール |

`firestore.rules` は push しても Firebase には反映されません。変更したときは、Firebase コンソールの「Firestore」→「ルール」に貼り付けて公開します。

`js/vendor/firebase.js` は、`firebase` 13.5.1 の `firebase/app`・`firebase/auth`・`firebase/firestore/lite` のうち、`js/store.js` で使う関数だけを `esbuild` でまとめたものです。
