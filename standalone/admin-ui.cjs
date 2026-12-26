function renderAdminHtml(version = '0.2.1') {
  const verTag = 'v' + String(version).replace(/^v/i, '');
  return `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Storyboard Studio Server</title>
    <style>
      :root {
        color-scheme: dark;
        --bg: #111114;
        --bar: #16161b;
        --panel: #1f1f27;
        --panel-2: #272731;
        --line: #2d2d39;
        --line-2: #3e3e4d;
        --fg: #f3f4f8;
        --muted: #989ca8;
        --accent: #279af1;
        --accent-hover: #49aef8;
        --ok: #5cc28a;
        --bad: #ef6a5b;
        --font: system-ui, -apple-system, 'Segoe UI', 'Yu Gothic UI', sans-serif;
        --mono: ui-monospace, 'Cascadia Code', Consolas, monospace;
      }
      * { box-sizing: border-box; }
      [hidden] { display: none !important; }
      html, body {
        margin: 0;
        min-height: 100%;
        background: var(--bg);
        color: var(--fg);
        font-family: var(--font);
        font-size: 13px;
      }
      button, input { font: inherit; color: inherit; }

      .btn {
        background: var(--panel-2);
        border: 1px solid var(--line-2);
        border-radius: 6px;
        padding: 6px 12px;
        cursor: pointer;
        font-size: 12px;
        white-space: nowrap;
      }
      .btn:hover:not(:disabled) { background: #333340; }
      .btn.small { padding: 4px 8px; font-size: 11px; }
      .btn.primary {
        background: var(--accent);
        border-color: var(--accent);
        color: #0b0e14;
        font-weight: 700;
      }
      .btn.primary:hover:not(:disabled) { background: var(--accent-hover); }
      .btn.danger { color: var(--bad); border-color: rgba(239, 106, 91, 0.45); }
      .btn.danger:hover:not(:disabled) { background: rgba(239, 106, 91, 0.16); }
      .btn:disabled { opacity: 0.4; cursor: default; }

      input[type="text"], input[type="password"], select {
        width: 100%;
        background: var(--bg);
        border: 1px solid var(--line-2);
        border-radius: 6px;
        padding: 8px 10px;
        font-size: 13px;
        color: var(--fg);
      }
      input:focus, select:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
      .invite-form {
        display: grid;
        grid-template-columns: 1.2fr 1fr 110px auto;
        gap: 8px;
        align-items: center;
        background: var(--bar);
        border: 1px solid var(--line);
        border-radius: 8px;
        padding: 10px;
      }
      .inv-badge {
        display: inline-block;
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        border: 1px solid var(--line-2);
        color: var(--muted);
      }
      .inv-badge.unused { border-color: rgba(92, 194, 138, 0.5); background: rgba(92, 194, 138, 0.14); color: #8be0b0; }
      .inv-badge.used { border-color: rgba(39, 154, 241, 0.45); background: rgba(39, 154, 241, 0.12); color: #7cc5fb; }
      .inv-badge.expired { border-color: rgba(239, 106, 91, 0.45); background: rgba(239, 106, 91, 0.12); color: #f6a097; }

      .login-wrap {
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 20px;
      }
      .login-card {
        width: min(390px, 100%);
        background: var(--panel);
        border: 1px solid var(--line-2);
        border-radius: 12px;
        padding: 24px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        box-shadow: 0 22px 60px rgba(0,0,0,0.55);
      }
      .brand {
        display: flex;
        align-items: baseline;
        gap: 5px;
        font-size: 19px;
        font-weight: 800;
      }
      .brand-accent { color: var(--accent); }
      .badge-ver {
        font-size: 9px;
        font-family: var(--mono);
        font-weight: 400;
        color: #dcdfe8;
        margin-left: 3px;
        opacity: 0.82;
        letter-spacing: 0;
      }
      .field { display: flex; flex-direction: column; gap: 5px; }
      .field label { font-size: 11.5px; color: var(--muted); }
      .err-box {
        background: rgba(239, 106, 91, 0.14);
        border: 1px solid rgba(239, 106, 91, 0.45);
        color: #ffb4ab;
        border-radius: 6px;
        padding: 8px 10px;
        font-size: 12px;
      }

      .app-shell { min-height: 100vh; display: flex; flex-direction: column; }
      .topbar {
        height: 48px;
        background: var(--bar);
        border-bottom: 1px solid var(--line);
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px 0 18px;
        gap: 12px;
        position: sticky;
        top: 0;
        z-index: 10;
        -webkit-app-region: drag;
        user-select: none;
      }
      .topbar button, .topbar input, .topbar .nav-tabs {
        -webkit-app-region: no-drag;
      }
      .login-dragbar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        height: 36px;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        padding: 0 6px;
        -webkit-app-region: drag;
        z-index: 20;
      }
      .win-controls {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        margin-left: 6px;
        -webkit-app-region: no-drag;
      }
      .win-btn {
        width: 34px;
        height: 28px;
        border: 0;
        border-radius: 5px;
        background: transparent;
        color: var(--muted);
        display: grid;
        place-items: center;
        cursor: pointer;
        font-size: 13px;
        line-height: 1;
      }
      .win-btn:hover { background: rgba(255, 255, 255, 0.08); color: var(--fg); }
      .win-btn.close:hover { background: #d9453a; color: #ffffff; }
      .update-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(39, 154, 241, 0.16);
        border: 1px solid rgba(39, 154, 241, 0.55);
        color: #8fd0ff;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
      }
      .update-pill:hover { background: rgba(39, 154, 241, 0.28); }
      .modal-msg {
        margin: 0;
        font-size: 12.5px;
        color: var(--muted);
        line-height: 1.55;
      }
      .top-left { display: flex; align-items: center; gap: 16px; }
      .nav-tabs {
        display: inline-flex;
        background: var(--bg);
        border: 1px solid var(--line-2);
        border-radius: 8px;
        padding: 3px;
        gap: 4px;
      }
      .nav-tab {
        border: 0;
        background: transparent;
        color: var(--muted);
        font-weight: 700;
        font-size: 12px;
        padding: 5px 14px;
        border-radius: 6px;
        cursor: pointer;
      }
      .nav-tab:hover { color: var(--fg); }
      .nav-tab.active { background: var(--accent); color: #0b0e14; }
      .top-right { display: flex; align-items: center; gap: 8px; }
      .pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        background: var(--panel);
        border: 1px solid var(--line);
        font-size: 11.5px;
        color: var(--muted);
      }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }

      .main-content {
        width: min(1080px, 100%);
        margin: 0 auto;
        padding: 18px 20px 24px;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }

      .url-card {
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: 10px;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .server-ctrl-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-bottom: 8px;
        margin-bottom: 2px;
        border-bottom: 1px solid var(--line);
        flex-wrap: wrap;
      }
      .server-ctrl-status {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: 12px;
        font-weight: 700;
        color: var(--ok);
      }
      .server-ctrl-acts {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      #lanUrlList {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .url-row {
        display: flex;
        align-items: center;
        gap: 10px;
        background: var(--bg);
        border: 1px solid var(--line);
        border-radius: 7px;
        padding: 7px 10px;
      }
      .url-lbl { font-size: 11px; color: var(--muted); font-weight: 700; min-width: 96px; }
      .url-row code { flex: 1; font-family: var(--mono); font-size: 12px; color: var(--accent); word-break: break-all; }
      .url-row.kind-vpn { border-color: rgba(176, 123, 232, 0.35); }
      .url-row.kind-vpn .url-lbl { color: #c79bf4; }
      .url-row.kind-vpn code { color: #d6b8ff; }
      .url-row.kind-lan .url-lbl { color: #7cd8a5; }
      .url-row.kind-virtual { opacity: 0.72; }
      .net-chip {
        font-size: 10.5px;
        font-family: var(--mono);
        padding: 2px 7px;
        border-radius: 999px;
        border: 1px solid var(--line-2);
        background: var(--panel);
        color: var(--muted);
        white-space: nowrap;
      }
      .url-row.kind-vpn .net-chip {
        border-color: rgba(176, 123, 232, 0.45);
        background: rgba(176, 123, 232, 0.14);
        color: #dfc3ff;
      }
      .url-row.kind-lan .net-chip {
        border-color: rgba(92, 194, 138, 0.4);
        background: rgba(92, 194, 138, 0.12);
        color: #9ae2ba;
      }

      .kpi-row {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
        gap: 12px;
      }
      .kpi-card {
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: 10px;
        padding: 12px 16px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .kpi-lbl { font-size: 11px; color: var(--muted); font-weight: 700; }
      .kpi-val { font-size: 22px; font-weight: 800; font-family: var(--mono); }

      .panel-box {
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: 10px;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
      .panel-head h2 { margin: 0; font-size: 14.5px; }

      .inline-form {
        display: grid;
        grid-template-columns: 1fr 1fr auto auto;
        gap: 8px;
        align-items: center;
        background: var(--bar);
        border: 1px solid var(--line);
        border-radius: 8px;
        padding: 10px;
      }
      .chk-admin {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: var(--muted);
        white-space: nowrap;
        cursor: pointer;
        padding: 0 4px;
      }
      .role-badge {
        display: inline-block;
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        border: 1px solid var(--line-2);
        color: var(--muted);
        background: var(--bg);
      }
      .role-badge.admin {
        border-color: rgba(39, 154, 241, 0.55);
        background: rgba(39, 154, 241, 0.16);
        color: #7cc5fb;
      }

      .acc-table { width: 100%; border-collapse: collapse; }
      .acc-table th, .acc-table td {
        text-align: left;
        padding: 9px 10px;
        border-bottom: 1px solid var(--line);
        font-size: 12.5px;
      }
      .acc-table th { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; }
      .acc-name { display: inline-flex; align-items: center; gap: 8px; font-weight: 700; }
      .mono { font-family: var(--mono); font-size: 11.5px; color: var(--muted); }
      .row-acts { display: flex; gap: 6px; justify-content: flex-end; }

      .proj-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
        gap: 14px;
      }
      .proj-card {
        background: var(--bar);
        border: 1px solid var(--line);
        border-radius: 9px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
      .proj-thumb {
        aspect-ratio: 16 / 9;
        background: #0c0d11;
        display: flex;
        align-items: center;
        justify-content: center;
        border-bottom: 1px solid var(--line);
        overflow: hidden;
      }
      .proj-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .proj-thumb span { font-size: 11px; color: var(--muted); }
      .proj-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
      .proj-title { font-weight: 700; font-size: 13.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .proj-meta { font-size: 11px; color: var(--muted); font-family: var(--mono); }
      .proj-acts { display: flex; gap: 6px; margin-top: 4px; }

      /* HTML Modal (Electron does not support window.prompt) */
      .modal-bg {
        position: fixed;
        inset: 0;
        background: rgba(8, 9, 12, 0.72);
        display: grid;
        place-items: center;
        z-index: 80;
        padding: 16px;
      }
      .modal-card {
        width: min(380px, 100%);
        background: var(--panel);
        border: 1px solid var(--line-2);
        border-radius: 10px;
        padding: 18px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-shadow: 0 22px 60px rgba(0,0,0,0.65);
      }
      .modal-card h3 { margin: 0; font-size: 14.5px; }
      .modal-acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }

      .toast {
        position: fixed;
        left: 50%;
        bottom: 20px;
        transform: translateX(-50%);
        background: var(--panel-2);
        border: 1px solid var(--accent);
        padding: 8px 16px;
        border-radius: 8px;
        font-size: 12.5px;
        box-shadow: 0 12px 30px rgba(0,0,0,0.55);
        z-index: 90;
      }
    </style>
  </head>
  <body>
    <!-- Login View -->
    <div class="login-wrap" id="loginView">
      <!-- Frameless drag & window controls for Login View only (Electron only) -->
      <div class="login-dragbar" id="loginDragbar" hidden>
        <div class="win-controls">
          <button class="win-btn" data-win="min" type="button" title="最小化">─</button>
          <button class="win-btn" data-win="max" type="button" title="最大化 / 元に戻す">☐</button>
          <button class="win-btn close" data-win="close" type="button" title="閉じてサーバーを停止">✕</button>
        </div>
      </div>
      <div class="login-card">
        <div class="brand">
          <span class="brand-accent">Storyboard</span><span>Studio</span><span>Server</span><small class="badge-ver">${verTag}</small>
        </div>
        <div class="mono" id="loginServerUrl"></div>
        <div class="err-box" id="loginErr" hidden></div>
        <div class="field">
          <label for="loginName">アカウント名</label>
          <input id="loginName" type="text" placeholder="アカウント名" autocomplete="username" />
        </div>
        <div class="field">
          <label for="loginPass">パスワード</label>
          <input id="loginPass" type="password" placeholder="••••••••" autocomplete="current-password" />
        </div>
        <button class="btn primary" id="btnLogin" type="button">ログイン</button>
      </div>
    </div>

    <!-- Main Admin App -->
    <div class="app-shell" id="appView" hidden>
      <header class="topbar">
        <div class="top-left">
          <div class="brand">
            <span class="brand-accent">Storyboard</span><span>Studio</span><span>Server</span>
          </div>
          <div class="nav-tabs">
            <button class="nav-tab active" data-tab="accounts" type="button">アカウント管理</button>
            <button class="nav-tab" data-tab="invites" type="button">招待 .sbsx</button>
            <button class="nav-tab" data-tab="sessions" type="button">セッション管理</button>
            <button class="nav-tab" data-tab="projects" type="button">プロジェクト管理</button>
          </div>
        </div>
        <div class="top-right">
          <button class="update-pill" id="btnServerUpdate" type="button" hidden>🔔 更新あり</button>
          <span class="pill"><span class="dot"></span><span id="topUser">—</span></span>
          <button class="btn small" id="btnRefresh" type="button">↻ 再読込</button>
          <button class="btn small" id="btnLogout" type="button">ログアウト</button>
          <div class="win-controls" id="appWinControls" hidden>
            <button class="win-btn" data-win="min" type="button" title="最小化">─</button>
            <button class="win-btn" data-win="max" type="button" title="最大化 / 元に戻す">☐</button>
            <button class="win-btn close" data-win="close" type="button" title="閉じてサーバーを停止">✕</button>
          </div>
        </div>
      </header>

      <main class="main-content">
        <div class="url-card" id="urlCard">
          <div class="server-ctrl-bar" id="serverCtrlBar" hidden>
            <span class="server-ctrl-status"><span class="dot"></span>ローカルサーバー稼働中</span>
            <div class="server-ctrl-acts">
              <button class="btn small" id="btnServerRestart" type="button">↻ サーバー再起動</button>
            </div>
          </div>
          <div class="url-row">
            <span class="url-lbl">ローカル URL</span>
            <code id="serverUrlCode"></code>
            <button class="btn small" id="btnCopyUrl" type="button">コピー</button>
          </div>
          <div id="lanUrlList"></div>
          <div class="mono" id="dataDirNote" hidden></div>
        </div>

        <div class="kpi-row">
          <div class="kpi-card">
            <div class="kpi-lbl">サーバー稼働状態</div>
            <div class="kpi-val" style="color:var(--ok);font-size:17px">● 稼働中</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-lbl">登録アカウント数</div>
            <div class="kpi-val" id="kpiAccounts">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-lbl">保存プロジェクト数</div>
            <div class="kpi-val" id="kpiProjects">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-lbl">有効セッション数</div>
            <div class="kpi-val" id="kpiSessions">0</div>
          </div>
        </div>

        <!-- Accounts Tab -->
        <section class="panel-box" id="tabAccounts">
          <div class="panel-head">
            <h2>アカウント管理</h2>
          </div>

          <div class="inline-form">
            <input id="newAccName" type="text" placeholder="新規アカウント名（例: director）" />
            <input id="newAccPass" type="password" placeholder="初期パスワード（4文字以上）" />
            <label class="chk-admin"><input id="newAccAdmin" type="checkbox" /> 管理者</label>
            <button class="btn primary" id="btnCreateAcc" type="button">＋ アカウント追加</button>
          </div>

          <table class="acc-table">
            <thead>
              <tr>
                <th>アカウント名</th>
                <th>権限</th>
                <th>作成日時</th>
                <th>セッション</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody id="accTableBody"></tbody>
          </table>
        </section>

        <!-- Invites Tab -->
        <section class="panel-box" id="tabInvites" hidden>
          <div class="panel-head">
            <h2>招待用 .sbsx ファイル発行（1回限り有効・初回にユーザー登録）</h2>
          </div>

          <div class="invite-form">
            <select id="invUrlSel" title="招待ファイルに埋め込むサーバー URL"></select>
            <input id="invLabelIn" type="text" placeholder="メモ（例: 作画スタッフA用）" />
            <select id="invTtlSel" title="有効期限">
              <option value="1">1時間</option>
              <option value="24" selected>24時間</option>
              <option value="168">7日間</option>
            </select>
            <button class="btn primary" id="btnCreateInvite" type="button">📨 .sbsx を生成</button>
          </div>

          <table class="acc-table">
            <thead>
              <tr>
                <th>メモ / 接続先</th>
                <th>状態</th>
                <th>有効期限</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody id="invTableBody"></tbody>
          </table>
        </section>

        <!-- Sessions Tab -->
        <section class="panel-box" id="tabSessions" hidden>
          <div class="panel-head">
            <h2>有効セッション一覧</h2>
            <button class="btn small danger" id="btnRevokeOthers" type="button">現在のセッション以外をすべて無効化</button>
          </div>
          <table class="acc-table">
            <thead>
              <tr>
                <th>アカウント</th>
                <th>セッション ID</th>
                <th>ログイン日時</th>
                <th>有効期限</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody id="sessTableBody"></tbody>
          </table>
        </section>

        <!-- Projects Tab -->
        <section class="panel-box" id="tabProjects" hidden>
          <div class="panel-head">
            <h2>サーバー保存プロジェクト一覧</h2>
          </div>
          <div class="proj-grid" id="projGrid"></div>
        </section>
      </main>
    </div>

    <!-- Custom HTML Input Modal -->
    <div class="modal-bg" id="inputModal" hidden>
      <div class="modal-card">
        <h3 id="modalTitle">入力</h3>
        <input id="modalInput" type="text" />
        <div class="modal-acts">
          <button class="btn" id="btnModalCancel" type="button">キャンセル</button>
          <button class="btn primary" id="btnModalOk" type="button">変更</button>
        </div>
      </div>
    </div>

    <!-- Custom HTML Confirm Modal -->
    <div class="modal-bg" id="confirmModal" hidden>
      <div class="modal-card" role="dialog" aria-modal="true">
        <h3 id="confirmTitle">確認</h3>
        <p class="modal-msg" id="confirmMsg"></p>
        <div class="modal-acts">
          <button class="btn" id="btnConfirmCancel" type="button">キャンセル</button>
          <button class="btn danger" id="btnConfirmOk" type="button">実行</button>
        </div>
      </div>
    </div>

    <div class="toast" id="toast" hidden></div>

    <script>
      const BASE = location.origin;
      let clientId = localStorage.getItem('sbs_admin_client_id');
      if (!clientId) {
        clientId = 'admin_' + (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
        localStorage.setItem('sbs_admin_client_id', clientId);
      }
      let token = localStorage.getItem('sbs_admin_token') || '';
      let me = null;
      let activeTab = 'accounts';
      let toastTimer = null;

      const $ = (id) => document.getElementById(id);
      $('loginServerUrl').textContent = BASE;
      $('serverUrlCode').textContent = BASE;

      function toast(msg, ms = 2600) {
        const t = $('toast');
        t.textContent = msg;
        t.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { t.hidden = true; }, ms);
      }

      function esc(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
      }

      function fmtDate(ts) {
        if (!ts) return '—';
        const d = new Date(ts);
        return d.getFullYear() + '/' + String(d.getMonth()+1).padStart(2,'0') + '/' + String(d.getDate()).padStart(2,'0') + ' ' +
               String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
      }

      let modalResolver = null;
      function openModal(title, defaultVal, isPassword) {
        return new Promise((resolve) => {
          modalResolver = resolve;
          $('modalTitle').textContent = title;
          $('modalInput').type = isPassword ? 'password' : 'text';
          $('modalInput').value = defaultVal || '';
          $('inputModal').hidden = false;
          setTimeout(() => { $('modalInput').focus(); $('modalInput').select(); }, 10);
        });
      }
      function closeModal(val) {
        $('inputModal').hidden = true;
        const r = modalResolver;
        modalResolver = null;
        if (r) r(val);
      }
      $('btnModalCancel').onclick = () => closeModal(null);
      $('btnModalOk').onclick = () => closeModal($('modalInput').value);
      $('modalInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') closeModal($('modalInput').value);
        else if (e.key === 'Escape') closeModal(null);
      });

      let confirmResolver = null;
      function openConfirm(title, message, okLabel = '削除', isDanger = true) {
        return new Promise((resolve) => {
          confirmResolver = resolve;
          $('confirmTitle').textContent = title;
          $('confirmMsg').textContent = message;
          $('btnConfirmOk').textContent = okLabel;
          $('btnConfirmOk').className = 'btn ' + (isDanger ? 'danger' : 'primary');
          $('confirmModal').hidden = false;
          setTimeout(() => $('btnConfirmCancel').focus(), 10);
        });
      }
      function closeConfirm(ok) {
        $('confirmModal').hidden = true;
        const r = confirmResolver;
        confirmResolver = null;
        if (r) r(ok);
      }
      $('btnConfirmCancel').onclick = () => closeConfirm(false);
      $('btnConfirmOk').onclick = () => closeConfirm(true);
      window.addEventListener('keydown', (e) => {
        if (!$('confirmModal').hidden && e.key === 'Escape') closeConfirm(false);
      });

      // Electron frameless window & local server controls
      if (window.serverWindowAPI) {
        $('loginDragbar').hidden = false;
        $('appWinControls').hidden = false;
        $('serverCtrlBar').hidden = false;

        document.querySelectorAll('button[data-win]').forEach((btn) => {
          btn.onclick = async () => {
            const act = btn.dataset.win;
            if (act === 'min') window.serverWindowAPI.minimize();
            else if (act === 'max') window.serverWindowAPI.toggleMaximize();
            else if (act === 'close') {
              const ok = await openConfirm(
                'Storyboard Studio Server を終了',
                'ウィンドウを閉じるとローカルサーバーも停止します。終了しますか？',
                '終了して停止',
                true
              );
              if (ok) window.serverWindowAPI.close();
            }
          };
        });

        $('btnServerRestart').onclick = async () => {
          const ok = await openConfirm(
            'サーバーを再起動',
            'ローカルサーバーを再起動します。接続中のクライアントは一時的に切断されます。続行しますか？',
            '再起動する',
            false
          );
          if (!ok) return;
          toast('ローカルサーバーを再起動しています…', 4000);
          try {
            await window.serverWindowAPI.restartServer();
          } catch (err) {
            toast('再起動エラー: ' + (err.message || String(err)), 4000);
          }
        };

        if (window.serverWindowAPI.checkUpdate) {
          window.serverWindowAPI.checkUpdate().then((upd) => {
            if (upd && upd.available && upd.latestVersion && upd.releaseUrl) {
              const btn = $('btnServerUpdate');
              btn.textContent = '🔔 v' + upd.latestVersion + ' に更新';
              btn.hidden = false;
              btn.onclick = () => window.serverWindowAPI.openExternal(upd.releaseUrl);
            }
          }).catch(() => {});
        }
      }

      async function api(path, opts = {}) {
        const headers = Object.assign({}, opts.headers || {});
        if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
        if (token) headers['Authorization'] = 'Bearer ' + token;
        const res = await fetch(BASE + path, Object.assign({}, opts, { headers }));
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          logout();
          throw new Error(data.error || '認証が必要です');
        }
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      }

      function logout(revokeOnServer = false) {
        const curToken = token;
        token = '';
        me = null;
        localStorage.removeItem('sbs_admin_token');
        if (revokeOnServer && curToken) {
          fetch(BASE + '/api/auth/logout', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + curToken },
          }).catch(() => {});
        }
        $('appView').hidden = true;
        $('loginView').hidden = false;
        $('loginPass').value = '';
        setTimeout(() => $('loginPass').focus(), 20);
      }

      async function doLogin() {
        $('loginErr').hidden = true;
        const name = $('loginName').value.trim();
        const password = $('loginPass').value;
        if (!name || !password) {
          $('loginErr').textContent = 'アカウント名とパスワードを入力してください';
          $('loginErr').hidden = false;
          return;
        }
        $('btnLogin').disabled = true;
        try {
          const res = await fetch(BASE + '/api/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, password, adminOnly: true, clientId }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.status === 401 || res.status === 403) {
            throw new Error('ユーザー名またはパスワードが正しくありません');
          }
          if (!res.ok || !data.token) {
            throw new Error('サーバーエラーが発生しました (HTTP ' + res.status + ')');
          }
          token = data.token;
          me = data.account;
          localStorage.setItem('sbs_admin_token', token);
          $('loginView').hidden = true;
          $('appView').hidden = false;
          await loadAll();
        } catch (err) {
          $('loginErr').textContent = err.message || String(err);
          $('loginErr').hidden = false;
        } finally {
          $('btnLogin').disabled = false;
        }
      }

      async function loadAll() {
        const [ov, accs, invs, sess, projs] = await Promise.all([
          api('/api/admin/overview'),
          api('/api/admin/accounts'),
          api('/api/admin/invites'),
          api('/api/admin/sessions'),
          api('/api/projects'),
        ]);
        me = ov.me || me;
        $('topUser').textContent = me ? me.name : '—';
        $('kpiAccounts').textContent = String(ov.accountCount ?? 0);
        $('kpiProjects').textContent = String(ov.projectCount ?? 0);
        $('kpiSessions').textContent = String(ov.sessionCount ?? 0);

        const lanBox = $('lanUrlList');
        lanBox.innerHTML = '';
        const endpoints = Array.isArray(ov.networkUrls)
          ? ov.networkUrls
          : (ov.lanUrls || []).map((u) => ({ url: u, kind: 'lan', label: 'LAN 接続用', detail: '' }));
        for (const ep of endpoints) {
          const row = document.createElement('div');
          row.className = 'url-row kind-' + (ep.kind || 'lan');
          const chip = ep.detail ? '<span class="net-chip">' + esc(ep.detail) + '</span>' : '';
          row.innerHTML =
            '<span class="url-lbl">' + esc(ep.label || 'LAN 接続用') + '</span>' +
            '<code>' + esc(ep.url) + '</code>' +
            chip +
            '<button class="btn small" type="button">コピー</button>';
          row.querySelector('button').onclick = async () => {
            try { await navigator.clipboard.writeText(ep.url); toast((ep.label || 'URL') + ' をコピーしました'); }
            catch { toast(ep.url); }
          };
          lanBox.appendChild(row);
        }
        if (ov.dataDir) {
          $('dataDirNote').textContent = 'データ保存先: ' + ov.dataDir;
          $('dataDirNote').hidden = false;
        }

        const sel = $('invUrlSel');
        const prevUrl = sel.value;
        sel.innerHTML = '';
        const urlChoices = [
          ...endpoints.map((e) => ({ url: e.url, text: e.url + ' (' + e.label + (e.detail ? ': ' + e.detail : '') + ')' })),
          { url: BASE, text: BASE + ' (ローカル)' },
        ];
        for (const c of urlChoices) {
          const opt = document.createElement('option');
          opt.value = c.url;
          opt.textContent = c.text;
          sel.appendChild(opt);
        }
        if (prevUrl && urlChoices.some((c) => c.url === prevUrl)) sel.value = prevUrl;

        renderAccounts(accs.accounts || []);
        renderInvites(invs.invites || []);
        renderSessions(sess.sessions || []);
        renderProjects(projs.projects || []);
      }

      function downloadBase64File(filename, b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      }

      function renderInvites(list) {
        const tbody = $('invTableBody');
        tbody.innerHTML = '';
        if (!list.length) {
          tbody.innerHTML = '<tr><td colspan="4" class="mono" style="text-align:center;padding:20px">発行済みの招待ファイルはありません</td></tr>';
          return;
        }
        const now = Date.now();
        for (const inv of list) {
          const tr = document.createElement('tr');
          let badge = '<span class="inv-badge unused">未使用</span>';
          if (inv.usedAt) {
            badge = '<span class="inv-badge used">使用済み (' + esc(inv.usedByName || '') + ')</span>';
          } else if (inv.expiresAt < now) {
            badge = '<span class="inv-badge expired">期限切れ</span>';
          }
          tr.innerHTML =
            '<td><div style="font-weight:700">' + esc(inv.label || '(メモなし)') + '</div><div class="mono">' + esc(inv.serverUrl) + '</div></td>' +
            '<td>' + badge + '</td>' +
            '<td class="mono">' + fmtDate(inv.expiresAt) + '</td>' +
            '<td><div class="row-acts"><button class="btn small danger" data-invdel="' + esc(inv.id) + '">' + (inv.usedAt ? '履歴削除' : '無効化') + '</button></div></td>';
          tbody.appendChild(tr);
        }
      }

      function renderSessions(list) {
        const tbody = $('sessTableBody');
        tbody.innerHTML = '';
        if (!list.length) {
          tbody.innerHTML = '<tr><td colspan="5" class="mono" style="text-align:center;padding:20px">有効なセッションはありません</td></tr>';
          return;
        }
        for (const s of list) {
          const tr = document.createElement('tr');
          tr.innerHTML =
            '<td><span class="acc-name"><span class="dot" style="background:' + esc(s.accountColor) + '"></span>' + esc(s.accountName) + (s.isCurrent ? ' <span class="mono">(この画面)</span>' : '') + '</span></td>' +
            '<td class="mono">' + esc(s.sessionId) + '</td>' +
            '<td class="mono">' + fmtDate(s.createdAt) + '</td>' +
            '<td class="mono">' + fmtDate(s.expiresAt) + '</td>' +
            '<td><div class="row-acts">' +
              '<button class="btn small danger" data-sdel="' + esc(s.sessionId) + '" data-scur="' + (s.isCurrent ? '1' : '0') + '">' + (s.isCurrent ? 'ログアウト' : '無効化') + '</button>' +
            '</div></td>';
          tbody.appendChild(tr);
        }
      }

      function renderAccounts(list) {
        const tbody = $('accTableBody');
        tbody.innerHTML = '';
        for (const a of list) {
          const tr = document.createElement('tr');
          const isSelf = me && me.id === a.id;
          const isBuiltInAdmin = a.name === 'admin';
          const roleHtml = a.isAdmin
            ? '<span class="role-badge admin">管理者</span>'
            : '<span class="role-badge">一般</span>';
          const toggleLabel = a.isAdmin ? '管理者解除' : '管理者にする';
          tr.innerHTML =
            '<td><span class="acc-name"><span class="dot" style="background:' + esc(a.color) + '"></span>' + esc(a.name) + (isSelf ? ' <span class="mono">(ログイン中)</span>' : '') + '</span></td>' +
            '<td>' + roleHtml + '</td>' +
            '<td class="mono">' + fmtDate(a.createdAt) + '</td>' +
            '<td class="mono">' + String(a.sessionCount || 0) + '</td>' +
            '<td><div class="row-acts">' +
              '<button class="btn small" data-role="' + esc(a.id) + '" data-next-admin="' + (a.isAdmin ? '0' : '1') + '" data-name="' + esc(a.name) + '"' + (isBuiltInAdmin || isSelf ? ' disabled' : '') + '>' + toggleLabel + '</button>' +
              '<button class="btn small" data-pass="' + esc(a.id) + '" data-name="' + esc(a.name) + '">パスワード変更</button>' +
              '<button class="btn small danger" data-del="' + esc(a.id) + '" data-name="' + esc(a.name) + '"' + (isSelf || isBuiltInAdmin || list.length <= 1 ? ' disabled' : '') + '>削除</button>' +
            '</div></td>';
          tbody.appendChild(tr);
        }
      }

      function renderProjects(list) {
        const grid = $('projGrid');
        grid.innerHTML = '';
        if (!list.length) {
          grid.innerHTML = '<div class="mono" style="grid-column:1/-1;padding:24px;text-align:center">保存されているプロジェクトはありません</div>';
          return;
        }
        for (const p of list) {
          const card = document.createElement('div');
          card.className = 'proj-card';
          const thumbHtml = p.thumbnailBase64
            ? '<img src="data:image/png;base64,' + p.thumbnailBase64 + '" alt="' + esc(p.title) + '" />'
            : '<span>NO PREVIEW</span>';
          card.innerHTML =
            '<div class="proj-thumb">' + thumbHtml + '</div>' +
            '<div class="proj-body">' +
              '<div class="proj-title">' + esc(p.title) + '</div>' +
              '<div class="proj-meta">' + (p.sceneCount ?? 1) + 'S / ' + (p.cutCount ?? 1) + 'C · by ' + esc(p.ownerName) + '</div>' +
              '<div class="proj-meta">' + fmtDate(p.updatedAt) + '</div>' +
              '<div class="proj-acts">' +
                '<button class="btn small" data-prename="' + esc(p.id) + '" data-ptitle="' + esc(p.title) + '">名称変更</button>' +
                '<button class="btn small danger" data-pdel="' + esc(p.id) + '" data-ptitle="' + esc(p.title) + '">削除</button>' +
              '</div>' +
            '</div>';
          grid.appendChild(card);
        }
      }

      $('btnLogin').onclick = doLogin;
      $('loginPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
      $('btnLogout').onclick = () => logout(true);
      $('btnRefresh').onclick = () => loadAll().then(() => toast('最新状態に更新しました')).catch((e) => toast(e.message));
      $('btnCopyUrl').onclick = async () => {
        try { await navigator.clipboard.writeText(BASE); toast('サーバー URL をコピーしました'); }
        catch { toast(BASE); }
      };

      document.querySelectorAll('.nav-tab').forEach((btn) => {
        btn.onclick = () => {
          activeTab = btn.dataset.tab;
          document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b === btn));
          $('tabAccounts').hidden = activeTab !== 'accounts';
          $('tabInvites').hidden = activeTab !== 'invites';
          $('tabSessions').hidden = activeTab !== 'sessions';
          $('tabProjects').hidden = activeTab !== 'projects';
        };
      });

      $('btnCreateInvite').onclick = async () => {
        const serverUrl = $('invUrlSel').value || BASE;
        const label = $('invLabelIn').value.trim();
        const ttlHours = Number($('invTtlSel').value || 24);
        $('btnCreateInvite').disabled = true;
        try {
          const data = await api('/api/admin/invites', {
            method: 'POST',
            body: JSON.stringify({ serverUrl, label, ttlHours }),
          });
          $('invLabelIn').value = '';
          downloadBase64File(data.filename || 'invite.sbsx', data.sbsxBase64);
          await loadAll();
          toast('1回限りの招待ファイル「' + data.filename + '」を生成しました', 3500);
        } catch (err) {
          toast(err.message || String(err));
        } finally {
          $('btnCreateInvite').disabled = false;
        }
      };

      $('invTableBody').addEventListener('click', async (e) => {
        const btn = e.target.closest('button[data-invdel]');
        if (!btn) return;
        try {
          await api('/api/admin/invites/' + encodeURIComponent(btn.dataset.invdel), { method: 'DELETE' });
          await loadAll();
          toast('招待を無効化しました');
        } catch (err) { toast(err.message); }
      });

      $('btnRevokeOthers').onclick = async () => {
        const ok = await openConfirm(
          'セッションの一括無効化',
          '現在の管理画面以外の有効セッションをすべて無効化しますか？',
          '一括無効化',
          true
        );
        if (!ok) return;
        try {
          const res = await api('/api/admin/sessions?exceptCurrent=1', { method: 'DELETE' });
          await loadAll();
          toast((res.removed || 0) + ' 件のセッションを無効化しました');
        } catch (err) { toast(err.message); }
      };

      $('sessTableBody').addEventListener('click', async (e) => {
        const delBtn = e.target.closest('button[data-sdel]');
        if (!delBtn) return;
        const isCur = delBtn.dataset.scur === '1';
        if (isCur) {
          logout(true);
          return;
        }
        try {
          await api('/api/admin/sessions/' + encodeURIComponent(delBtn.dataset.sdel), { method: 'DELETE' });
          await loadAll();
          toast('セッションを無効化しました');
        } catch (err) { toast(err.message); }
      });

      $('btnCreateAcc').onclick = async () => {
        const name = $('newAccName').value.trim();
        const password = $('newAccPass').value;
        const isAdmin = $('newAccAdmin').checked;
        if (!name || password.length < 4) {
          toast('アカウント名と 4 文字以上のパスワードを入力してください');
          return;
        }
        try {
          await api('/api/admin/accounts', { method: 'POST', body: JSON.stringify({ name, password, isAdmin }) });
          $('newAccName').value = '';
          $('newAccPass').value = '';
          $('newAccAdmin').checked = false;
          await loadAll();
          toast('アカウント「' + name + '」を追加しました');
        } catch (err) {
          toast(err.message || String(err));
        }
      };

      $('accTableBody').addEventListener('click', async (e) => {
        const roleBtn = e.target.closest('button[data-role]');
        if (roleBtn) {
          const nextAdmin = roleBtn.dataset.nextAdmin === '1';
          try {
            await api('/api/admin/accounts/' + encodeURIComponent(roleBtn.dataset.role) + '/admin', {
              method: 'PATCH',
              body: JSON.stringify({ isAdmin: nextAdmin }),
            });
            await loadAll();
            toast('「' + roleBtn.dataset.name + '」を' + (nextAdmin ? '管理者に指定しました' : '一般アカウントに変更しました'));
          } catch (err) { toast(err.message); }
          return;
        }
        const passBtn = e.target.closest('button[data-pass]');
        if (passBtn) {
          const next = await openModal('「' + passBtn.dataset.name + '」の新しいパスワード（4文字以上）', '', true);
          if (!next) return;
          try {
            await api('/api/admin/accounts/' + encodeURIComponent(passBtn.dataset.pass) + '/password', {
              method: 'PATCH',
              body: JSON.stringify({ password: next }),
            });
            toast('パスワードを変更しました');
          } catch (err) { toast(err.message); }
          return;
        }
        const delBtn = e.target.closest('button[data-del]');
        if (delBtn) {
          const ok = await openConfirm(
            'アカウントの削除',
            'アカウント「' + delBtn.dataset.name + '」を削除しますか？このアカウントの有効セッションもすべて無効化されます。',
            '削除する',
            true
          );
          if (!ok) return;
          try {
            await api('/api/admin/accounts/' + encodeURIComponent(delBtn.dataset.del), { method: 'DELETE' });
            await loadAll();
            toast('アカウントを削除しました');
          } catch (err) { toast(err.message); }
        }
      });

      $('projGrid').addEventListener('click', async (e) => {
        const renBtn = e.target.closest('button[data-prename]');
        if (renBtn) {
          const next = await openModal('新しいプロジェクト名', renBtn.dataset.ptitle || '', false);
          if (!next || !next.trim()) return;
          try {
            await api('/api/projects/' + encodeURIComponent(renBtn.dataset.prename), {
              method: 'PATCH',
              body: JSON.stringify({ title: next.trim() }),
            });
            await loadAll();
            toast('プロジェクト名を変更しました');
          } catch (err) { toast(err.message); }
          return;
        }
        const delBtn = e.target.closest('button[data-pdel]');
        if (delBtn) {
          const ok = await openConfirm(
            'プロジェクトの削除',
            'プロジェクト「' + delBtn.dataset.ptitle + '」をサーバーから完全に削除しますか？この操作は取り消せません。',
            '削除する',
            true
          );
          if (!ok) return;
          try {
            await api('/api/projects/' + encodeURIComponent(delBtn.dataset.pdel), { method: 'DELETE' });
            await loadAll();
            toast('プロジェクトを削除しました');
          } catch (err) { toast(err.message); }
        }
      });

      if (token) {
        loadAll()
          .then(() => {
            $('loginView').hidden = true;
            $('appView').hidden = false;
          })
          .catch(() => logout());
      } else {
        setTimeout(() => $('loginName').focus(), 20);
      }
    </script>
  </body>
</html>`;
}

module.exports = { renderAdminHtml };
