# cc-desktop-mod: Claude Code のターミナルをデスクトップアプリのように

[English](README.md) | [한국어](README.ko.md) | **日本語** | [简体中文](README.zh-CN.md) · [ホームページ](https://kyongsik-yoon.github.io/cc-desktop-mod/) · [リファレンス（英語）](docs/reference.md)

[![Release](https://img.shields.io/github/v/release/KyongSik-Yoon/cc-desktop-mod?label=desk-look)](https://github.com/KyongSik-Yoon/cc-desktop-mod/releases/latest) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**desk-look** は、Claude Code のターミナルの見た目と操作感を Claude デスクトップアプリの Code タブに近づけます。プロンプトの吹き出し、カード、ステータスの帯、クリックで開くサイドパネルが加わります。プラグインなのでエンジンはそのままで、変わるのは画面の描き方だけです。

<img src="docs/demo.gif" alt="desk-look の全体紹介: 標準のターミナルとの比較、表・Mermaid 図・アラートボックスを描く会話の記録、進行状況の帯とクリックできるチップ、キー 1 つで答える質問カード、自動プレビューと diff の行コメントが動く分割画面、8 つの内蔵パネル、4 つの関連プラグイン、1 行でのインストール" width="900">

<details>
<summary>HD 動画で見る（再生コントロール付き、1280×720、32 秒）</summary>

https://github.com/user-attachments/assets/13349736-952e-41b4-a5b7-60dd80438e28

</details>

```
/plugin install desk-look --marketplace KyongSik-Yoon/cc-desktop-mod
```

Claude Code のターミナルセッションの入力欄で実行し、マーケットプレイスを追加するか聞かれたら `y` と答え、スコープは user を選びます。セットアップはこれだけです。

## 何が変わるか

### デスクトップアプリのように読める会話の記録

<img src="docs/screenshot.png" alt="プロンプトの帯、折りたたまれたツール呼び出し、Markdown の表、mermaid のフローチャート、Note ボックス、編集したファイルのカード" width="720">

ターミナルの標準 → desk-look:

- **自分のプロンプト**: `>` で始まる行 → テーマのアクセントカラーを薄く敷いた帯。貼り付けた画像はサムネイルで表示
- **ツール呼び出し**: 呼び出しごとに 1 行 → `Ran 2 commands, edited a file +3 −1 ›` の 1 行にまとまり、クリックで開く
- **Markdown**: 格子の表、コードのままの mermaid、素の引用文 → 幅いっぱいの表、ボックス図、色付きのアラートボックス
- **コードブロック**: コピーする手段なし → コードの幅に合わせたボックスと、その横の `⧉ copy` ボタン
- **サブエージェント**: `Ran an agent` の 1 行 → エージェントごとに、トークン、時間、変更行数が載ったカード
- **ターンの終わり**: 所要時間の 1 行 → そのターンで編集したファイルのカード。各行を押すとその diff が開く

### いま何が動いているかを示す帯

<img src="docs/band.png" alt="入力欄の上の進行状況の帯: いまの段階、実行中のコマンドとその時間・CPU、リポジトリ・ブランチ・変更行数が載ったグレーの帯" width="1280">

Claude の作業中は、いまの段階と実行中のコマンドが、時間と CPU とともに表示されます。その下のグレーの帯にはリポジトリ、ブランチ、`+N −M` が並び、プルリクエストのチェック（`#12 ✓ 5/5`）、コンテキスト使用量（`◑ 62%`）、バックグラウンドタスク（`⋯ 2`）のチップが付きます。チップはどれもボタンで、対応するパネルが開きます。

### 質問はカードで、答えはキー 1 つで

<img src="docs/ask.png" alt="入力欄の上の質問カード: 番号付きの選択肢、Other、標準のダイアログ" width="720">

### diff を読んで行にコメントする

<img src="docs/comments.png" alt="diff パネルの行コメント: 19–20 行目に残したコメントと、12 行目で開いているコメント欄" width="900">

`/desk-diff` は、コミット前の変更、ブランチ全体、コミット単位の diff を、デスクトップ版の diff パネルのように表示します。行番号をクリックすると、その行や範囲にコメントを付けられます。コメントは次のプロンプトと一緒に Claude へ送られます。

### 文書は自動で開く

<img src="docs/preview.png" alt="Markdown プレビューパネル: front matter のボックス、警告ボックス、表、mermaid のフローチャート" width="900">

Claude がターン中に書いた Markdown 文書は、ターンが終わるとプレビューパネルに開きます。表、mermaid 図、アラートボックスは会話の記録と同じ形で描かれます。

段落・リスト項目・表・コードブロックの左にある `✎` を押し、書いて Enter でコメントを付けられます。特定の行や範囲に付けるときは、`c` で番号付きの原文行に切り替え、diff パネルと同じように行番号を押します。コメントは次のプロンプトと一緒に Claude へ送られます。desk-plan のカードが承認を尋ねているプランなら、カードの `3` で、修正してほしい点として送れます。 ターン終わりの `✎ comment` を押すと Claude の回答も同じように開き、回答の行にもコメントを付けられます。

### バックグラウンドタスクとコンテキストをひと目で

<img src="docs/tasks.png" alt="バックグラウンドタスクのパネル: 実行中のエージェント・モニター・シェルと、Done の下にある終了したシェル" width="600">

<img src="docs/context.png" alt="コンテキストパネル: 分類ごとの色で塗ったコンテキストバー、読み込まれているもの、このセッションのグラフ、キャッシュ、コスト、使用上限" width="540">

`/desk-tasks` は、このセッションのエージェント、バックグラウンドシェル、モニターを一覧にし、エージェントの記録を読んだりタスクを止めたりできます。`/desk-context` は `/context` のグリッドの代わりに、コンテキストを占めているもの、このセッションでの増え方、キャッシュ、コスト、使用上限を表示します。

## コマンド

パネルのコマンドは、Claude の作業中でもすぐに実行されます。順番待ちにはならず、ターンも止まりません。

- `/desk-diff [ファイル|branch|commits]`: diff と行コメント
- `/desk-activity`: このターンで動いたものを、時間バーと、Claude の説明・呼び出しの流れで表示
- `/desk-tasks`: バックグラウンドのエージェント、シェル、モニター、ワークフロー、予約
- `/desk-pr`: 現在のブランチのプルリクエスト（GitHub、`gh`）またはマージリクエスト（GitLab、`glab`）とマージボタン
- `/desk-preview [ファイル]`: Markdown プレビュー
- `/desk-context`: コンテキストの内訳、キャッシュ、コスト、使用上限
- `/desk-sessions`: プロジェクト別の最近のセッション。検索と切り替えが可能。別のウィンドウで開いているセッションが権限の確認などを待っていれば、その内容も表示
- `/desk-monitor`: 動いている Claude セッションごとの CPU とメモリのグラフ。待機中のセッションは何を待っているかも表示（Linux）
- `/desk-fold`: パネルを折りたたむ、元に戻す
- `/desk-quote`: 選択したテキストを `>` の引用として入力欄に入れる
- `/desk-update`: desk-look と関連プラグインを更新

パネル、キー、設定の一覧は[リファレンス（英語）](docs/reference.md)にあります。

## 同じマーケットプレイスのプラグイン

使うものだけをインストールしてください。desk-look 自体はネットワークに接続せず、MCP サーバーも呼び出しません。リンク先の説明は英語です。

- [desk-asana](desk-asana/README.md): 自分の Asana タスクをパネルに表示。検索、コメント、ステータスに対応
- [desk-slack](desk-slack/README.md): Slack の DM を会話形式で表示。返信と、帯に出る未読数チップ
- [desk-plan](desk-plan/README.md): プランの承認を、全画面のダイアログではなく入力欄の上のカードで
- [desk-review](desk-review/README.md): `/simplify` に続けて `/code-review` を実行し、結果をサイドパネルに表示

```
/plugin install desk-asana@cc-desktop-mod
/plugin install desk-slack@cc-desktop-mod
/plugin install desk-plan@cc-desktop-mod
/plugin install desk-review@cc-desktop-mod
```

## 知っておきたいこと

- **最新の Claude Code のみ対応**: desk-look は最新版に合わせて作られ、動作確認も最新版だけで行っています。各プラグインは、動作する最も古い Claude Code を `plugin.json` の `engines` に記しています。Claude Code 2.1.323 以降では、より新しい Claude Code 向けのバージョンを古い Claude Code がインストールしたり読み込んだりすることはなく、`/desk-update` は合うものの中で最も新しいバージョンを選びます。2.1.323 より前では、エンジンがまだ描けない部分は標準の表示になります
- **ターミナル**: ライトとダークの両方のテーマに対応します。画像のサムネイルと吹き出しの丸い角は、kitty、Ghostty、iTerm2 3.5 以降で描かれます。グレーの面は [omarchy](https://omarchy.org) のテーマに従い、それ以外の環境では吹き出しが丸い枠線になります。詳しくは[環境ごとの動作（英語）](docs/reference.md#behavior-by-environment)へ
- **表示言語**: desk-look 自体の表示は英語と韓国語のみです。Claude Code の言語設定が日本語のときは英語で表示されます
- **設定**: `/config` で `desk-look` を検索すると、言語、吹き出しの位置、チップなどを選べます。一覧は[設定（英語）](docs/reference.md#settings)にあります
- **デスクトップアプリには影響なし**: デスクトップアプリの Code タブは何も変わりません

## 更新

入力欄で `/desk-update` を実行します。インストール済みの関連プラグインも更新し、`/reload-plugins` まで代わりに実行します。シェルから更新する場合は、`claude plugin update desk-look` を実行してから、セッションで `/reload-plugins` を実行します。

## 開発

```bash
cd desk-look
claude plugin validate .   # マニフェストとフックモジュールを検査
claude plugin test .       # tests/*.test.tsx を実行
```

ローカルのフォルダーをそのままマーケットプレイスとして追加すれば、リポジトリを変更したあとは `/reload-plugins` だけで反映されます。

```bash
claude plugin marketplace add ~/dev/git-repo/cc-desktop-mod
```

`.claude/skills/desk-release-check` は、前回の確認以降の Claude Code のリリースノートとプラグイン API の差分を集め、desk-look で使えるものや不要になったものを探します。リポジトリの決まりごと（最新の Claude Code のみ対応、バージョンごとに GitHub リリース）は `CLAUDE.md` にあります。

`desk-asana`、`desk-slack`、`desk-plan`、`desk-review` でも同じコマンドを使います。プラグインは自分のフォルダーだけがインストールされるため、共有コードは `scripts/sync-shared.sh` がコピーします。

- desk-look の Markdown レンダラー（`hooks/markdown.tsx`、`diagram.ts`、`hooks/vendor/` の lovely-mermaid と marked のファイル）→ `desk-asana/hooks/shared/` と `desk-slack/hooks/shared/`
- desk-look の `hooks/jumps.tsx` → desk-asana、desk-slack、desk-review の `hooks/shared/`
- `desk-slack/hooks/util.tsx` → `desk-asana/hooks/util.tsx`

元のファイルを変更したら、スクリプトを実行してコピーも一緒にコミットします。コピーがずれているとリリースのワークフローが失敗します（`scripts/sync-shared.sh --check`）。この検査は `cellWidth` と `scrollPane` が desk-look のものと一致しているかも確かめるので、この 2 つは手で合わせます。

`desk-look/.claude-plugin/types/` は、エンジンが mod を読み込むたびに置き直す型定義なので、コミットしません。

## サードパーティー

- `desk-look/hooks/vendor/lovely-mermaid.js`: [lovely-mermaid](https://github.com/xl0/lovely-mermaid) をまとめたファイル、Apache-2.0（`LICENSE.lovely-mermaid`）。`desk-asana/hooks/shared/vendor/` と `desk-slack/hooks/shared/vendor/` にもコピーがあります
- `desk-look/hooks/vendor/marked.js`: [marked](https://github.com/markedjs/marked) 18.2.0 のブロックレクサーを、TypeScript のソースから圧縮せずにまとめたファイル。MIT で、元の Markdown の BSD 表記を含みます（`LICENSE.marked`）。Markdown をブロックに分けるために使います。`desk-asana/hooks/shared/vendor/` と `desk-slack/hooks/shared/vendor/` にもコピーがあります

## ライセンス

MIT（`LICENSE`）
