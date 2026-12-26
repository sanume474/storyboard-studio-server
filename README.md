# Storyboard Studio Server

> [!NOTE]
> 本プロジェクトの設計・実装・ドキュメント作成はすべて AI によって開発されています。

**Storyboard Studio Server** は、Storyboard Studio の共同編集・クラウドプロジェクト管理・アカウント／招待管理を行うためのサーバーおよび管理コンソールアプリです。  
**Windows ローカルサーバーアプリ（内蔵 Chromium 管理画面付き）** と **Cloudflare Workers（無料プラン対応）** の 2 通りの運用に対応しています。

---

## 現在の開発状況

### 実装済み機能
- **リアルタイム共同編集（WebSocket）**
  - カット単位の排他ロック管理（テキスト・3D 編集の競合防止）
  - カット順変更・シーン追加削除のリアルタイム反映
  - プロジェクトサムネイルおよびシーン／カット数の SQLite 永続化・自動同期
- **アカウント＆セッションセキュリティ**
  - パスワードのランダムソルト付き **PBKDF2-SHA256**（100,000 回反復）ハッシュ保存
  - 管理者権限（`isAdmin`）と一般権限の分離（管理画面・管理 API は管理者アカウントのみログイン可能）
  - アカウント列挙対策（認証失敗時のエラーメッセージ統一・ダミーハッシュによるタイミング平準化）
  - セッション管理（同一端末での重複セッション防止、管理画面での一覧表示・個別／一括無効化、Studio 側解除時の自動ログアウト）
- **1 回限りの招待 `.sbsx` 発行**
  - 有効期限付きの招待 `.sbsx` ファイルを生成（サーバー側には SHA-256 ハッシュのみ保存）
  - 初回利用時にユーザー名・パスワード登録と同時に原子的消費し、複製された `.sbsx` での 2 回目以降のアクセスを拒否
- **ネットワーク自動判別（ローカルサーバー）**
  - LAN（Wi-Fi / Ethernet）と VPN（Tailscale / WireGuard / OpenVPN / ZeroTier 等）を自動判別して接続用 URL を色分け表示
- **起動時更新チェック**：GitHub Releases から最新バージョンを自動確認

---

## 設定方法と使い方

### 方法 A：Cloudflare Workers（無料プラン）にデプロイして使う
1. Node.js 18 以上と Cloudflare アカウントを用意します。
2. サーバーコード（`StoryboardStudioServer-cloudflare.zip` または本リポジトリ）を展開し、以下を実行します：
   ```powershell
   npm install
   npx wrangler login
   npm run deploy
   ```
   （または `scripts\deploy-cloudflare.ps1` を実行）
3. 出力された `https://*.workers.dev` の URL をブラウザで開くと管理画面が表示されます。

### 方法 B：Windows ローカルサーバーアプリとして使う
1. **`StoryboardStudio-Setup.exe`** で **Storyboard Studio Server** をインストールするか、以下を実行します：
   ```powershell
   npm install
   npm start
   ```
2. 内蔵 Chromium の管理画面ウィンドウとローカルサーバー（`0.0.0.0:8765`）が同時に起動します（ウィンドウを閉じるとサーバーも停止します）。

---

## 初回ログインと運用手順
1. **初回ログイン**：管理画面のログインフォームで **ユーザー名：`admin`／パスワード：`admin`** を入力してログインします。
2. **パスワード変更**：ログイン後すぐに **「アカウント管理」** タブから `admin` のパスワードを変更してください。
3. **メンバーの招待**：
   - **「招待 `.sbsx`」** タブで接続先 URL（LAN / VPN / Cloudflare URL）・メモ・有効期限を指定して **「📨 `.sbsx` を生成」** をクリックします。
   - ダウンロードされた `.sbsx` ファイルをメンバーへ渡すと、メンバーは自分の Storyboard Studio から 1 回だけアカウント登録を行えます。
