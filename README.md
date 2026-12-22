# Docraft

完全オフラインで動く Markdown エディタ（Craft 風の自分用クローン）。

- Electron + Vite（electron-vite） + React + TypeScript
- 左サイドバーにデイリー、TODO、ページのツリー（react-arborist）。Markdown ファイルはファイルシステム上のディレクトリ構造のまま保存
- エディタは CodeMirror 6。カーソルのある行だけ素の Markdown、それ以外はレンダリング（ライブプレビュー）

## 使い方

```sh
npm install
npm run dev        # 開発（HMR あり）
npm run build      # out/ にビルド
npm run preview    # ビルド結果を起動
npm run typecheck  # 型チェック
```

| 操作 | キー |
|---|---|
| 開く / 保存 / 名前を付けて保存 | ⌘O / ⌘S / ⇧⌘S |
| 検索 | ⌘F |

編集が 2 秒止まると自動保存します。別のファイルを開くときと、ウィンドウを閉じるときにも保存します。

## 設定（ドキュメントフォルダ）

Markdown ファイルを置くフォルダは `~/.docraft/config.toml` で指定します。フォルダを開く UI はありません。

```toml
documents_folder = "~/docs/docraft"
```

- `~` はホームフォルダに展開。絶対パスも可（相対パスは `~/.docraft/` 基準）
- 値の引用符は省略可（`documents_folder=~/docs/docraft`）。`#` 以降は行末までコメント
- 設定を変えたら再起動
- 未設定、またはフォルダが存在しない場合は、設定方法を書いたアプリ内 README をエディタに表示

## ドキュメント間の参照

`[[ページ名]]` でほかの Markdown ファイルを参照し、クリックで開きます（Obsidian 風のウィキリンク）。

| 書き方 | 意味 |
|---|---|
| `[[設計]]` | ドキュメントフォルダ内の `設計.md` |
| `[[設計\|設計メモ]]` | 「設計メモ」と表示して `設計.md` を開く |
| `[[sub/設計]]` | パスの末尾で絞り込む |
| `[[2026-01-31]]` | その日のデイリーを開く（なければ作成） |
| `[[todo:UUID]]` | TODO を開く。表示は TODO の現在のタイトル |

- `[[` を入力すると、名前の先頭が一致するページと TODO を補完候補に表示。TODO を選ぶと `[[todo:UUID]]` が入る
- ファイル名（拡張子なし、大文字小文字は無視）で検索。ファイルを移動しても参照は壊れない
- 同名が複数あれば、今開いているファイルと同じフォルダ → 階層が浅い順 → パス順で選ぶ
- 見つからない参照は灰色の破線。カーソルがある行は素の `[[...]]`（⌘クリックで開く）
- コードブロック・インラインコード内は参照にならない
- 標準 Markdown の `[text](url)`・`[ ]` タスク・参照リンクとは衝突しない

## ページツリー

ページは入れ子にできます。`設計.md` の子ページは、隣の同名フォルダ `設計/` に入ります。

- 指定したフォルダを左に表示（`.md` / `.markdown` とフォルダのみ。ドットファイルと `node_modules` は非表示）
- 対応する `.md` がないフォルダは、薄いアイコンのページとして表示（開けないが、子ページは開ける）
- クリックで開く（子ページがあれば開閉も） / ドラッグ&ドロップで移動。別のページに重ねると、その子ページになる
- 右クリックメニュー: 子ページを追加 / 名前を変更 / Finder で表示 / ゴミ箱に移動（空白部分では、ルートに新規ページ）
  - 上部のボタンは常にルートに作成。作成後は自動選択され、名前入力に入る
- Enter / F2 で名前変更、Backspace / Delete でゴミ箱へ（確認あり）
- 名前変更・移動・ゴミ箱への移動は、子ページもまとめて対象になる
- ページを開くと、エディタの上に子ページの一覧を表示。＋ で子ページを追加、↑ で親ページを開く
- ファイル操作は main 側で、設定したフォルダ配下のパスだけに制限

## デイリー

1 日 1 ファイルのノートです。`.daily/YYYY/MM/DD.md` に保存します。

- サイドバーに今日と、それより前の直近 3 件を表示。クリックで開く（今日の分がなければ作成）
- 「カレンダー…」で月のカレンダーを表示。ノートのある日にはアイコンが付き、ない日をクリックすると作成して開く
- 今日のノートを作成するとき、期限が今日以前の未完了 TODO を「期限のTODO」として書き込む

## TODO

1 件 1 ファイルの Markdown です。`.todo/<UUID>.md` に保存し、最初の `# 見出し` がタイトルになります。

- サイドバーの ＋ で追加、クリックで開く、ダブルクリックで名前を変更、✓ で完了、× でゴミ箱へ（確認あり）
- 期限は、項目にカーソルを合わせると出る「期限」をクリックして日付で設定（frontmatter の `due: YYYY-MM-DD`）。期限の早い順に並び、過ぎたものは色が変わる
- TODO を開くと、エディタの上にサブタスクを表示。サブタスクにも期限とサブタスクを付けられる
- 期限のあるサブタスクは、サイドバーにも `親/子` の形で表示
- サブタスクが残っている TODO を完了にすると、まとめて完了してよいか確認する
- 見出しの「TODO」をクリックすると、未完了と完了の一覧を表示。完了した TODO は開いて「未完了に戻す」で戻せる
- 完了した TODO は `.todo/.completed/` に移り、30 日を過ぎると次の起動時に削除（ゴミ箱には入らない）。`[[todo:UUID]]` で参照されているものは残る

## 構成

```
src/
  main/index.ts        メインプロセス：ウィンドウ、メニュー、ファイル・デイリー・TODO の IPC、ネットワーク遮断
  preload/index.ts     contextBridge で window.docraft を公開
  shared/api.ts        main / preload / renderer で共有する型
  shared/frontmatter.ts  frontmatter とタイトル（最初の見出し）の読み書き
  renderer/
    index.html         CSP 付きのエントリ
    src/main.tsx       React エントリ
    src/welcome.ts     フォルダ未設定時に表示するアプリ内 README
    src/links.ts       [[ページ名]] の解決（ファイル名検索）
    src/App.tsx        ドキュメント状態、メニューコマンド、レイアウト
    src/Editor.tsx     CodeMirror の React ラッパー
    src/FileTree.tsx   react-arborist によるツリー
    src/ChildBar.tsx   子ページの一覧
    src/Daily.tsx      デイリーの一覧とカレンダー
    src/Todo.tsx       TODO の一覧、サブタスク、期限の入力
    src/dueFormat.ts   期限の表示形式
    src/editor/
      livePreview.ts   ライブプレビュー（ViewPlugin + Decoration）
      highlight.ts     インライン装飾とコードブロックの色
      tables.ts        表の表示
      mermaid.ts       Mermaid の図の表示（拡大・縮小、移動）
      frontmatter.ts   frontmatter の折りたたみ
    src/styles.css     テーマ（ライト／ダーク自動）
```

## オフラインの担保

- `session.webRequest.onBeforeRequest` で `file:` / `data:` / `blob:` / `devtools:` / `chrome-extension:`（と開発時の Vite サーバ）以外をすべて遮断。遮断した URL はコンソールに `[offline] blocked:` と出る
- CSP: `default-src 'self'`、`connect-src 'self'`
- `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true`
- `http(s)` / `mailto` のリンクは、アプリ内ではなく既定のブラウザやメールアプリで開く
- ページ遷移と新規ウィンドウを禁止、権限要求（カメラ・通知など）はすべて拒否
- ファイルの書き込みは、設定したフォルダの中と、ダイアログでユーザーが選んだパスにだけ許可
- 自動アップデートやテレメトリは入っていない

## ライブプレビューの対応状況

見出し(ATX) / 太字・斜体・取り消し線 / インラインコード / リンク / `[[ウィキリンク]]` / 画像（ローカルの相対・絶対パス） / 引用 / 箇条書き / タスク（クリックで切り替え） / 水平線 / コードブロック（ブロック単位で切り替え、言語ごとのハイライト） / 表 / Mermaid（拡大・縮小、ドラッグで移動） / frontmatter（1 行に折りたたみ）

未対応：Setext 見出し、脚注、数式
