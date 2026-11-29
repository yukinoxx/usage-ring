# usage-ring

Claude Code（デスクトップアプリ・ターミナル）に、利用上限の残り（5時間枠・週間枠）を表示する mod です。

- 入力欄の下に「◕ 5h 87%　◔ 週 18%」のように、残りの割合を円の記号と%で表示します。
- 右側のパネル（「プラグイン」タブ）に、「5時間」「週間」「利用上限」の正式表記で、円形のメーターとリセット日時を表示します。
- このチャットから開始した Codex（OpenAI の codex プラグイン）の作業だけを対象に、同じ行に緑の「◉3分」のように経過時間を表示します（2件以上なら「◉×2」）。終わると消えます。
- 色は残りに応じて変わります（青＝余裕あり、オレンジ＝残り30%以下、赤＝残り10%以下）。
- パネルを閉じたときは `/usage-ring` で開き直せます。

残量の数字は、Claude のサブスクリプション（Pro / Max など）でログインしているときに、1回やり取りしたあとから表示されます。

## インストール

ターミナルで Claude Code を開き、入力欄で次を実行します。

```
/plugin install usage-ring --marketplace yukinoxx/usage-ring
```

「Add marketplace?」と聞かれたら `y`、続けてインストール先（user）を Enter で選びます。

シェルから入れる場合:

```bash
claude plugin install usage-ring --marketplace yukinoxx/usage-ring
```

デスクトップアプリの場合: 入力欄の横の「＋」→「プラグイン」→「マーケットプレイスを追加」で `yukinoxx/usage-ring` を入力し、続けて usage-ring を追加します。

## ライセンス

MIT
