# Cloudflare Workers + D1 + R2 デプロイ手順（GitHub に JAR を上げない構成）

この構成では **GitHub に上げるのは自作コードだけ**（`.gitignore` により `*.jar` と `pm2/`・`pm3/`・`pmt4/` は完全除外）にし、無改変の `.jar` 3ファイルは **Cloudflare R2（非公開バケット）へブラウザから直接ドラッグ＆ドロップ** します。

`worker/index.js` は初回アクセス時に自動で D1 テーブル作成・初期ランキング登録を行うため、**コマンドライン（Wrangler / SQL）操作は一切不要**です。

---

## 方法 A：ブラウザ操作だけで公開（GitHub には自作コードのみ、JAR は R2 へ直接アップ）

### 1. Cloudflare R2 に無改変 `.jar` をアップロード
1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左メニュー **R2 Object Storage**
2. **Create bucket** をクリックし、バケット名を `petit-mirry-jars` にして作成（非公開のままで OK）
3. 作成したバケットを開き、**Upload** から以下の3ファイルをそのままドラッグ＆ドロップ：
   - `pm2/mini2.jar`
   - `pm3/final2.jar`
   - `pmt4/petit4.jar`
   （※バケット直下に `mini2.jar` / `final2.jar` / `petit4.jar` という名前で配置します）

### 2. Cloudflare D1 データベースを作成（ランキング保存用）
1. 左メニュー **Storage & Databases → D1 SQL Database → Create**
2. 名前を `petit-mirry-rankings` にして作成
3. 表示された **Database ID**（UUID 形式）をコピーし、`wrangler.jsonc` の `REPLACE_WITH_YOUR_D1_DATABASE_ID` を書き換えて保存

### 3. 自作コードだけを GitHub へアップロード
このフォルダを GitHub の新しいリポジトリ（Private 可）へ push します。
`.gitignore` により **`*.jar`・`pm2/`・`pm3/`・`pmt4/`・`public/jars/`・`data/` は自動的に除外**されるため、GitHub には自作コードのみが置かれます。

### 4. Cloudflare ダッシュボードから GitHub リポジトリを連携
1. 左メニュー **Compute (Workers) → Workers & Pages → Create**
2. **Import a repository（Continue with GitHub）** でリポジトリを選択
3. **Deploy command** はデフォルトの `npx wrangler deploy` のままで **Save and Deploy**

デプロイ完了後、発行された URL で3作品すべてが R2 上の無改変 `.jar` から即起動し、画面上部に **`● サーバー保存`** と表示されます。

---

## R2 を使いたくない場合（クレジットカード登録なしで使いたい場合）
R2 の有効化には Cloudflare アカウントへの支払い方法登録（無料枠内は 0 円）が必要です。R2 を使いたくない場合は以下のいずれかが選べます：

1. **GitHub を使わず、手元の PC から Wrangler で直接デプロイ**（Windows ARM64 対応コマンド）：
   ```powershell
   mise x -- npm init -y
   mise x -- npm install --save-dev wrangler
   mise x -- npm install --save-dev @cloudflare/workerd-windows-64 --force
   mise x -- npx wrangler login
   mise x -- npx wrangler d1 create petit-mirry-rankings
   # wrangler.jsonc の r2_buckets を削除し database_id を貼ってから：
   mise x -- npx wrangler deploy
   ```
2. **Cloudflare Tunnel（`cloudflared`）で手元の `server.py` をそのまま公開**：
   GitHub も R2 も D1 も使わず、手元の PC 上の `server.py`（SQLite）を Cloudflare 経由で HTTPS 公開できます。

---

## 運用オプション

### ランキング初期化 API の保護
デフォルトでは公開時の誤消去を防ぐため `ALLOW_RESET = "false"`（リセット無効）になっています。
Cloudflare ダッシュボードの Worker → **Settings → Variables and Secrets** から：
- UI のリセットボタンを使いたい場合：`ALLOW_RESET` を `"true"` に変更
- 管理者のみリセット許可したい場合：Secret として `ADMIN_TOKEN` を追加

### ランキング不正登録対策（標準有効＋追加オプション）
ゲーム以外からの直接 POST やリプレイ・異常スコア送信を防ぐため、以下の多層防御が **設定不要で標準有効** になっています（`worker/index.js`・`server.py` 共通）：
1. **Same-Origin / Fetch-Metadata / カスタムヘッダー検証**：外部サイトや単純な `curl` からの POST を拒否
2. **サーバー発行プレイセッション＋`HttpOnly; SameSite=Strict` Cookie 紐付け＋IP/UA バインディング**：別端末・スクリプトへのセッション流用を防止
3. **プレイ中ハートビート＋HMAC-SHA256 署名チェーン**：ゲーム進行中のスコア推移・実入力回数（`isTrusted`）・描画フレーム数を逐次記録・検証
4. **Proof-of-Work チャレンジ＋1回使い切り消費（アトミック更新）**：自動連投や同一リクエストのリプレイを防止
5. **ゲーム別スコア／ステージ上限・実経過時間・スコア上昇速度検証**：数秒で高得点を送る・上限超えスコアを送る等の不正を拒否
6. **IP ごとの永続レート制限**（D1 / SQLite）

さらに強化したい場合は以下を追加できます：
- **Cloudflare Turnstile（bot・自動ブラウザ対策）**：
  Cloudflare ダッシュボード → **Turnstile** でウィジェット（Invisible / Managed）を作成し、Worker の **Settings → Variables and Secrets** に以下を設定すると、自動的にセッション開始時の検証が有効化されます。
  - Variable: `TURNSTILE_SITE_KEY`
  - Secret: `TURNSTILE_SECRET_KEY`
- **自分専用・限定公開にする場合（Cloudflare Access）**：
  Cloudflare Zero Trust ダッシュボード → **Access → Applications → Add an application (Self-hosted)** から Workers の URL を指定し、自分のメールアドレスのみ許可するポリシーを設定すると、R2 の `.jar` やランキング含め認証されたユーザーのみアクセス可能にできます。
