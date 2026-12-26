# Storyboard Studio Server

Storyboard Studio 用の共同編集・アカウント管理サーバーです。
**ローカル PC（Windows アプリ）** と **Cloudflare Workers（クラウド無料枠）** の両方で動作します。

---

## 1. Cloudflare Workers にデプロイして使う（クラウドサーバー）

Cloudflare の無料プラン（Workers + Durable Objects SQLite + WebSocket Hibernation API）で動作します。

### 必要環境
- Node.js 18 以上
- Cloudflare アカウント（無料プラン可）

### デプロイ手順
```powershell
npm install
npx wrangler login
npm run deploy
```
または同梱の `scripts\deploy-cloudflare.ps1` を実行すると、依存パッケージ導入・ログイン・デプロイまで対話形式で完了します。

デプロイ後に表示される URL（例：`https://storyboard-studio-collab.<your-subdomain>.workers.dev`）にアクセスすると **Storyboard Studio Server 管理画面** が開きます。
- 初回アカウント：**`admin`** / パスワード：**`admin`**（ログイン後にパスワード変更・招待 `.sbsx` 発行が可能です）

---

## 2. ローカル PC でサーバーを起動して使う（Windows）

GitHub Releases から `StoryboardStudioServer-win-x64.zip`（または `StoryboardStudio-Setup.cmd`）をダウンロードして起動するか、リポジトリから以下を実行します：

```powershell
npm install
npm start
```
内蔵 Chromium の管理ウィンドウとローカルサーバー（`http://127.0.0.1:8765`）が起動し、LAN / VPN（Tailscale 等）接続用 URL も自動判別して表示されます。
