const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { renderAdminHtml } = require('./admin-ui.cjs');
const SERVER_VERSION = require('../package.json').version || '0.2.1';

const USER_COLORS = ['#279af1', '#5cc28a', '#e8914a', '#b07be8', '#e8574a', '#4fd2c8', '#e8b84a', '#e87fb8'];

function getDefaultDataDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const dir = path.join(base, 'Storyboard Studio Server');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function generateSaltHex(len = 16) {
  return crypto.randomBytes(len).toString('hex');
}

function hashPassword(password, saltHex) {
  return crypto.pbkdf2Sync(String(password), Buffer.from(saltHex, 'hex'), 100_000, 32, 'sha256').toString('hex');
}

function sha256Hex(str) {
  return crypto.createHash('sha256').update(String(str || ''), 'utf8').digest('hex');
}

function sessionIdOf(token) {
  return sha256Hex(token).slice(0, 16);
}

// Minimal spec-compliant uncompressed ZIP (STORE) builder for single-file .sbsx generation
const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildSingleFileZip(filename, contentBuf) {
  const nameBuf = Buffer.from(filename, 'utf8');
  const crc = crc32Buf(contentBuf);
  const size = contentBuf.length;

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(size, 18);
  localHeader.writeUInt32LE(size, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);
  localHeader.writeUInt16LE(0, 28);

  const centralOffset = localHeader.length + nameBuf.length + contentBuf.length;
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(size, 20);
  centralHeader.writeUInt32LE(size, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(0, 42);

  const centralSize = centralHeader.length + nameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, nameBuf, contentBuf, centralHeader, nameBuf, eocd]);
}

function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function isCgnatIpv4(ip) {
  const parts = String(ip).split('.').map(Number);
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
}

function isLinkLocalIpv4(ip) {
  return String(ip).startsWith('169.254.');
}

function classifyNetworkInterface(ifaceName, info) {
  const name = String(ifaceName || '');
  const addr = String(info.address || '');
  const mask = String(info.netmask || '');
  const mac = String(info.mac || '').toLowerCase();

  // 1. Known VPN providers by interface name
  const vpnProviders = [
    [/tailscale/i, 'Tailscale'],
    [/zerotier|\bzt[a-z0-9]*/i, 'ZeroTier'],
    [/wireguard|\bwg\d*/i, 'WireGuard'],
    [/openvpn|\bwintun|\btap\b|\btun\d*/i, 'OpenVPN / TUN'],
    [/nordlynx|nordvpn/i, 'NordVPN'],
    [/mullvad/i, 'Mullvad'],
    [/cloudflare|warp/i, 'Cloudflare WARP'],
    [/softether/i, 'SoftEther'],
    [/hamachi/i, 'Hamachi'],
    [/anyconnect|cisco/i, 'Cisco VPN'],
    [/globalprotect|paloalto/i, 'GlobalProtect'],
    [/fortinet|fortissl/i, 'FortiClient'],
    [/utun\d*|ppp\d*|vpn/i, 'VPN'],
  ];
  for (const [re, provider] of vpnProviders) {
    if (re.test(name)) {
      return { kind: 'vpn', label: 'VPN 接続用', detail: provider };
    }
  }

  // 2. Virtual / container adapters (WSL, Docker, Hyper-V, VMware, VirtualBox)
  if (/vethernet|wsl|docker|vmware|virtualbox|vbox|hyper-v|virbr|br-/i.test(name)) {
    return { kind: 'virtual', label: '仮想ネットワーク', detail: name };
  }

  // 3. Universal VPN heuristics (CGNAT 100.64.0.0/10, /32 host mask, or zero MAC Layer-3 tunnel)
  if (isCgnatIpv4(addr)) {
    return { kind: 'vpn', label: 'VPN 接続用', detail: name || 'CGNAT VPN' };
  }
  if (mask === '255.255.255.255' || mac === '00:00:00:00:00:00') {
    return { kind: 'vpn', label: 'VPN 接続用', detail: name || 'Tunnel VPN' };
  }

  // 4. Standard LAN (Wi-Fi / Ethernet)
  return { kind: 'lan', label: 'LAN 接続用', detail: name || 'LAN' };
}

function getNetworkEndpoints(port) {
  const endpoints = [];
  const seen = new Set();
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (isLinkLocalIpv4(info.address)) continue;
      const url = `http://${info.address}:${port}`;
      if (seen.has(url)) continue;
      seen.add(url);
      const cls = classifyNetworkInterface(name, info);
      endpoints.push({
        url,
        kind: cls.kind,
        label: cls.label,
        detail: cls.detail,
        iface: name,
      });
    }
  }
  const order = { lan: 0, vpn: 1, virtual: 2 };
  endpoints.sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9));
  return endpoints;
}

function renumberProject(proj) {
  proj.scenes = (proj.scenes || []).filter((s) => Array.isArray(s.cuts) && s.cuts.length > 0);
  proj.scenes.forEach((sc, sIdx) => {
    sc.name = `S${sIdx + 1}`;
    sc.cuts.forEach((c, cIdx) => {
      c.cutNumber = `C${String(cIdx + 1).padStart(2, '0')}`;
    });
  });
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function sendJson(res, data, status = 200) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders(),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function startLocalServer(opts = {}) {
  const port = Number(opts.port || process.env.PORT || 8765);
  const dataDir = opts.dataDir || getDefaultDataDir();
  const projectsDir = path.join(dataDir, 'projects');
  fs.mkdirSync(projectsDir, { recursive: true });
  const dbPath = path.join(dataDir, 'server-db.json');

  // Load or initialize persistent server DB (accounts, sessions, projects, invites)
  let db = { accounts: [], sessions: [], projects: [], invites: [] };
  if (fs.existsSync(dbPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        db = {
          accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
          sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
          projects: Array.isArray(parsed.projects) ? parsed.projects : [],
          invites: Array.isArray(parsed.invites) ? parsed.invites : [],
        };
      }
    } catch {
      // start fresh if corrupted
    }
  }

  function saveDb() {
    fs.writeFileSync(dbPath, JSON.stringify(db, null, 2), 'utf8');
  }

  // First-boot seed: admin / admin (salted PBKDF2-SHA256)
  if (db.accounts.length === 0) {
    const salt = generateSaltHex();
    const hash = hashPassword('admin', salt);
    db.accounts.push({
      id: 'user_admin',
      name: 'admin',
      color: USER_COLORS[0],
      isAdmin: true,
      passwordHash: hash,
      passwordSalt: salt,
      createdAt: Date.now(),
    });
    saveDb();
  } else {
    // Ensure built-in admin always has isAdmin = true
    let dirty = false;
    for (const a of db.accounts) {
      if (a.name === 'admin' && !a.isAdmin) {
        a.isAdmin = true;
        dirty = true;
      } else if (typeof a.isAdmin !== 'boolean') {
        a.isAdmin = false;
        dirty = true;
      }
    }
    if (dirty) saveDb();
  }

  function projectFilePath(projectId) {
    const safe = String(projectId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(projectsDir, `${safe}.json`);
  }

  function loadRoomData(projectId) {
    const fp = projectFilePath(projectId);
    if (!fs.existsSync(fp)) return null;
    try {
      return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {
      return null;
    }
  }

  function saveRoomData(projectId, roomData) {
    fs.writeFileSync(projectFilePath(projectId), JSON.stringify(roomData), 'utf8');
    syncProjectIndex(projectId, roomData);
  }

  function extractSummary(roomData) {
    const proj = roomData.project || { scenes: [] };
    const thumbs = roomData.thumbs || {};
    const scenes = Array.isArray(proj.scenes) ? proj.scenes : [];
    let cutCount = 0;
    let firstThumb = null;
    for (const sc of scenes) {
      const cuts = Array.isArray(sc.cuts) ? sc.cuts : [];
      cutCount += cuts.length;
      if (!firstThumb) {
        for (const c of cuts) {
          if (thumbs[c.id]) {
            firstThumb = thumbs[c.id];
            break;
          }
        }
      }
    }
    return {
      title: proj.title,
      sceneCount: scenes.length,
      cutCount,
      thumbnailBase64: firstThumb,
    };
  }

  function syncProjectIndex(projectId, roomData) {
    const meta = db.projects.find((p) => p.id === projectId);
    if (!meta) return;
    const sum = extractSummary(roomData);
    if (sum.title) meta.title = sum.title;
    meta.sceneCount = sum.sceneCount;
    meta.cutCount = sum.cutCount;
    meta.thumbnailBase64 = sum.thumbnailBase64;
    meta.updatedAt = Date.now();
    saveDb();
  }

  function buildFullPayload(roomData) {
    const proj = roomData.project;
    const thumbs = roomData.thumbs || {};
    return {
      version: proj.version || 2,
      title: proj.title || '無題の絵コンテプロジェクト',
      scenes: (proj.scenes || []).map((sc) => ({
        ...sc,
        cuts: (sc.cuts || []).map((c) => ({
          ...c,
          thumbnailBase64: thumbs[c.id] || null,
        })),
      })),
    };
  }

  function verifyToken(token) {
    if (!token) return null;
    const now = Date.now();
    const sess = db.sessions.find((s) => s.token === token);
    if (!sess) return null;
    if (sess.expiresAt < now) {
      db.sessions = db.sessions.filter((s) => s.token !== token);
      saveDb();
      return null;
    }
    const acc = db.accounts.find((a) => a.id === sess.accountId);
    if (!acc) return null;
    return { id: acc.id, name: acc.name, color: acc.color, isAdmin: Boolean(acc.isAdmin || acc.name === 'admin') };
  }

  function extractToken(req, urlObj) {
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Bearer ')) {
      const t = auth.slice(7).trim();
      if (t) return t;
    }
    const q = urlObj.searchParams.get('token');
    return q ? q.trim() : null;
  }

  // Active WebSocket rooms: projectId -> { sockets: Map<ws, userMeta>, locks: Map<cutId, lock> }
  const liveRooms = new Map();

  function getLiveRoom(projectId) {
    let r = liveRooms.get(projectId);
    if (!r) {
      r = { sockets: new Map(), locks: new Map() };
      liveRooms.set(projectId, r);
    }
    return r;
  }

  function getOnlineUsers(room) {
    const map = new Map();
    for (const u of room.sockets.values()) {
      map.set(u.userId, u);
    }
    return Array.from(map.values());
  }

  function getLocksObj(room) {
    const out = {};
    for (const [k, v] of room.locks.entries()) out[k] = v;
    return out;
  }

  function broadcastRoom(room, payload, excludeWs = null) {
    const text = JSON.stringify(payload);
    for (const ws of room.sockets.keys()) {
      if (excludeWs && ws === excludeWs) continue;
      if (ws.readyState === 1) {
        try { ws.send(text); } catch {}
      }
    }
  }

  function findCut(proj, cutId) {
    for (let sIdx = 0; sIdx < proj.scenes.length; sIdx++) {
      const scene = proj.scenes[sIdx];
      for (let cIdx = 0; cIdx < scene.cuts.length; cIdx++) {
        if (scene.cuts[cIdx].id === cutId) {
          return { sIdx, cIdx, scene, cut: scene.cuts[cIdx] };
        }
      }
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders());
        res.end();
        return;
      }

      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const p = urlObj.pathname;

      if ((p === '/' || p === '/admin') && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderAdminHtml(SERVER_VERSION));
        return;
      }

      if (p === '/api/health' && req.method === 'GET') {
        return sendJson(res, { ok: true, service: 'storyboard-studio-server', version: SERVER_VERSION, mode: 'standalone' });
      }

      if (p === '/api/auth/login' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const password = String(body.password ?? '');
        const adminOnly = Boolean(body.adminOnly);
        const clientId = typeof body.clientId === 'string' ? body.clientId.trim().slice(0, 80) : '';
        const authErr = 'ユーザー名またはパスワードが正しくありません';
        if (!name || !password) {
          return sendJson(res, { error: authErr }, 401);
        }
        const acc = db.accounts.find((a) => a.name === name);
        if (!acc) {
          // Dummy PBKDF2 to keep response timing consistent
          hashPassword(password, '00112233445566778899aabbccddeeff');
          return sendJson(res, { error: authErr }, 401);
        }
        const passOk = safeEqualHex(hashPassword(password, acc.passwordSalt), acc.passwordHash);
        const isAdmin = Boolean(acc.isAdmin || acc.name === 'admin');
        if (!passOk || (adminOnly && !isAdmin)) {
          return sendJson(res, { error: authErr }, 401);
        }
        const now = Date.now();
        // Prevent session accumulation: replace existing session for the same (accountId, clientId) or admin scope
        if (clientId) {
          db.sessions = db.sessions.filter(
            (s) => !(s.accountId === acc.id && s.clientId === clientId)
          );
        } else if (adminOnly) {
          db.sessions = db.sessions.filter(
            (s) => !(s.accountId === acc.id && s.scope === 'admin')
          );
        }
        const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
        db.sessions.push({
          token,
          accountId: acc.id,
          clientId: clientId || undefined,
          scope: adminOnly ? 'admin' : 'studio',
          createdAt: now,
          expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        });
        saveDb();
        return sendJson(res, {
          token,
          account: { id: acc.id, name: acc.name, color: acc.color, isAdmin },
        });
      }

      // Public one-time invite endpoints (verify & redeem)
      if (p === '/api/invites/verify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const rawTok = String(body.inviteToken || '').trim();
        if (!rawTok) return sendJson(res, { error: '招待トークンが無効です' }, 400);
        const th = sha256Hex(rawTok);
        const inv = db.invites.find((x) => x.tokenHash === th);
        if (!inv) {
          return sendJson(res, { error: 'この招待ファイルは無効または取り消されています' }, 404);
        }
        if (inv.usedAt) {
          return sendJson(
            res,
            { error: 'この招待ファイルは既に使用済みです。ユーザー名とパスワードでログインしてください。' },
            410
          );
        }
        if (inv.expiresAt < Date.now()) {
          return sendJson(res, { error: 'この招待ファイルは有効期限切れです' }, 410);
        }
        return sendJson(res, {
          ok: true,
          invite: { id: inv.id, label: inv.label || '', expiresAt: inv.expiresAt },
        });
      }

      if (p === '/api/invites/redeem' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const rawTok = String(body.inviteToken || '').trim();
        const name = String(body.name || '').trim();
        const password = String(body.password ?? '');
        const clientId = typeof body.clientId === 'string' ? body.clientId.trim().slice(0, 80) : '';

        if (!rawTok) return sendJson(res, { error: '招待トークンが無効です' }, 400);
        if (!name) return sendJson(res, { error: 'ユーザー名を入力してください' }, 400);
        if (password.length < 4) return sendJson(res, { error: 'パスワードは4文字以上にしてください' }, 400);

        const th = sha256Hex(rawTok);
        const inv = db.invites.find((x) => x.tokenHash === th);
        if (!inv) {
          return sendJson(res, { error: 'この招待ファイルは無効または取り消されています' }, 404);
        }
        if (inv.usedAt) {
          return sendJson(
            res,
            { error: 'この招待ファイルは既に使用済みです。ユーザー名とパスワードでログインしてください。' },
            410
          );
        }
        if (inv.expiresAt < Date.now()) {
          return sendJson(res, { error: 'この招待ファイルは有効期限切れです' }, 410);
        }
        if (db.accounts.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
          return sendJson(res, { error: 'このユーザー名は既に使用されています。別のユーザー名を指定してください。' }, 409);
        }

        // Atomically mark invite as used and create non-admin user account + session
        const now = Date.now();
        inv.usedAt = now;
        inv.usedByName = name;

        const accId = 'user_' + crypto.randomUUID().slice(0, 8);
        const color = USER_COLORS[db.accounts.length % USER_COLORS.length];
        const salt = generateSaltHex();
        const hash = hashPassword(password, salt);
        db.accounts.push({
          id: accId,
          name,
          color,
          isAdmin: false,
          passwordHash: hash,
          passwordSalt: salt,
          createdAt: now,
        });

        const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
        db.sessions.push({
          token,
          accountId: accId,
          clientId: clientId || undefined,
          scope: 'studio',
          createdAt: now,
          expiresAt: now + 30 * 24 * 60 * 60 * 1000,
        });
        saveDb();

        return sendJson(
          res,
          {
            token,
            account: { id: accId, name, color, isAdmin: false },
          },
          201
        );
      }

      // Authenticated routes
      const reqToken = extractToken(req, urlObj);
      const authed = verifyToken(reqToken);
      if (!authed) {
        return sendJson(res, { error: '認証が必要です（ログインしてください）' }, 401);
      }

      if (p === '/api/auth/logout' && req.method === 'POST') {
        db.sessions = db.sessions.filter((s) => s.token !== reqToken);
        saveDb();
        return sendJson(res, { ok: true });
      }

      // Admin APIs (require isAdmin)
      if (p.startsWith('/api/admin/') && !authed.isAdmin) {
        return sendJson(res, { error: '管理者権限が必要です' }, 403);
      }

      if (p === '/api/admin/overview' && req.method === 'GET') {
        const now = Date.now();
        const activeSessions = db.sessions.filter((s) => s.expiresAt > now).length;
        const networkUrls = getNetworkEndpoints(port);
        return sendJson(res, {
          accountCount: db.accounts.length,
          projectCount: db.projects.length,
          sessionCount: activeSessions,
          me: authed,
          networkUrls,
          lanUrls: networkUrls.map((e) => e.url),
          dataDir,
        });
      }

      if (p === '/api/admin/accounts' && req.method === 'GET') {
        const now = Date.now();
        const accounts = db.accounts.map((a) => ({
          id: a.id,
          name: a.name,
          color: a.color,
          isAdmin: Boolean(a.isAdmin || a.name === 'admin'),
          createdAt: a.createdAt,
          sessionCount: db.sessions.filter((s) => s.accountId === a.id && s.expiresAt > now).length,
        }));
        return sendJson(res, { accounts });
      }

      if (p === '/api/admin/accounts' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const name = String(body.name || '').trim();
        const password = String(body.password ?? '');
        const isAdmin = Boolean(body.isAdmin);
        if (!name) return sendJson(res, { error: 'アカウント名を入力してください' }, 400);
        if (password.length < 4) return sendJson(res, { error: 'パスワードは4文字以上にしてください' }, 400);
        if (db.accounts.some((a) => a.name === name)) {
          return sendJson(res, { error: '同じ名前のアカウントが既に存在します' }, 409);
        }
        const id = 'user_' + crypto.randomUUID().slice(0, 8);
        const color = USER_COLORS[db.accounts.length % USER_COLORS.length];
        const salt = generateSaltHex();
        const hash = hashPassword(password, salt);
        db.accounts.push({
          id,
          name,
          color,
          isAdmin,
          passwordHash: hash,
          passwordSalt: salt,
          createdAt: Date.now(),
        });
        saveDb();
        return sendJson(res, { account: { id, name, color, isAdmin } }, 201);
      }

      const adminRoleMatch = p.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)\/admin$/);
      if (adminRoleMatch && req.method === 'PATCH') {
        const targetId = adminRoleMatch[1];
        const body = await readJsonBody(req);
        const nextAdmin = Boolean(body.isAdmin);
        const acc = db.accounts.find((a) => a.id === targetId);
        if (!acc) return sendJson(res, { error: 'アカウントが見つかりません' }, 404);
        if (acc.name === 'admin' && !nextAdmin) {
          return sendJson(res, { error: 'admin アカウントの管理者権限は解除できません' }, 400);
        }
        if (acc.id === authed.id && !nextAdmin) {
          return sendJson(res, { error: 'ログイン中の自身の管理者権限は解除できません' }, 400);
        }
        acc.isAdmin = nextAdmin;
        saveDb();
        return sendJson(res, { ok: true, id: acc.id, isAdmin: acc.isAdmin });
      }

      const passMatch = p.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)\/password$/);
      if (passMatch && req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const password = String(body.password ?? '');
        if (password.length < 4) return sendJson(res, { error: 'パスワードは4文字以上にしてください' }, 400);
        const acc = db.accounts.find((a) => a.id === passMatch[1]);
        if (!acc) return sendJson(res, { error: 'アカウントが見つかりません' }, 404);
        acc.passwordSalt = generateSaltHex();
        acc.passwordHash = hashPassword(password, acc.passwordSalt);
        saveDb();
        return sendJson(res, { ok: true });
      }

      const accDelMatch = p.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)$/);
      if (accDelMatch && req.method === 'DELETE') {
        const targetId = accDelMatch[1];
        if (targetId === authed.id) {
          return sendJson(res, { error: 'ログイン中のアカウント自身は削除できません' }, 400);
        }
        if (db.accounts.length <= 1) {
          return sendJson(res, { error: '最後のアカウントは削除できません' }, 400);
        }
        db.accounts = db.accounts.filter((a) => a.id !== targetId);
        db.sessions = db.sessions.filter((s) => s.accountId !== targetId);
        saveDb();
        return sendJson(res, { ok: true });
      }

      // Admin Session Management APIs
      if (p === '/api/admin/sessions' && req.method === 'GET') {
        const now = Date.now();
        const curSid = sessionIdOf(reqToken);
        const beforeLen = db.sessions.length;
        db.sessions = db.sessions.filter((s) => s.expiresAt > now);
        if (db.sessions.length !== beforeLen) saveDb();

        const sessions = db.sessions
          .map((s) => {
            const acc = db.accounts.find((a) => a.id === s.accountId);
            const sid = sessionIdOf(s.token);
            return {
              sessionId: sid,
              accountId: s.accountId,
              accountName: acc ? acc.name : '(削除済み)',
              accountColor: acc ? acc.color : '#989ca8',
              createdAt: s.createdAt,
              expiresAt: s.expiresAt,
              isCurrent: sid === curSid,
            };
          })
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        return sendJson(res, { sessions });
      }

      if (p === '/api/admin/sessions' && req.method === 'DELETE') {
        const exceptCurrent = urlObj.searchParams.get('exceptCurrent') === '1';
        const accountId = urlObj.searchParams.get('accountId');
        const curSid = sessionIdOf(reqToken);
        let removed = 0;
        db.sessions = db.sessions.filter((s) => {
          if (exceptCurrent && sessionIdOf(s.token) === curSid) return true;
          if (accountId && s.accountId !== accountId) return true;
          removed++;
          return false;
        });
        saveDb();
        return sendJson(res, { ok: true, removed });
      }

      const sessDelMatch = p.match(/^\/api\/admin\/sessions\/([a-f0-9]+)$/);
      if (sessDelMatch && req.method === 'DELETE') {
        const targetSid = sessDelMatch[1];
        const beforeLen = db.sessions.length;
        db.sessions = db.sessions.filter((s) => sessionIdOf(s.token) !== targetSid);
        if (db.sessions.length !== beforeLen) saveDb();
        return sendJson(res, { ok: true });
      }

      // Admin One-Time Invite (.sbsx) Management APIs
      if (p === '/api/admin/invites' && req.method === 'GET') {
        const invites = [...db.invites]
          .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          .map((x) => ({
            id: x.id,
            label: x.label || '',
            serverUrl: x.serverUrl || '',
            createdAt: x.createdAt,
            expiresAt: x.expiresAt,
            usedAt: x.usedAt || null,
            usedByName: x.usedByName || null,
          }));
        return sendJson(res, { invites });
      }

      if (p === '/api/admin/invites' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const label = String(body.label || '').trim().slice(0, 60);
        const serverUrl = String(body.serverUrl || `http://127.0.0.1:${port}`).trim().replace(/\/+$/, '');
        const ttlHours = Math.max(1, Math.min(720, Number(body.ttlHours || 24)));
        const now = Date.now();
        const expiresAt = now + ttlHours * 60 * 60 * 1000;

        const inviteId = 'inv_' + crypto.randomUUID().slice(0, 8);
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = sha256Hex(rawToken);

        db.invites.push({
          id: inviteId,
          tokenHash,
          label,
          serverUrl,
          createdBy: authed.id,
          createdAt: now,
          expiresAt,
          usedAt: null,
          usedByName: null,
        });
        saveDb();

        const invitePayload = {
          format: 'sbsx',
          kind: 'server-invite',
          version: 3,
          serverUrl,
          inviteToken: rawToken,
          label,
          createdAt: now,
          expiresAt,
        };
        const zipBuf = buildSingleFileZip('project.json', Buffer.from(JSON.stringify(invitePayload, null, 2), 'utf8'));
        const safeLabel = (label || 'server').replace(/[\\/:*?"<>|\s]+/g, '_');
        return sendJson(
          res,
          {
            invite: { id: inviteId, label, serverUrl, createdAt: now, expiresAt },
            filename: `invite_${safeLabel}.sbsx`,
            sbsxBase64: zipBuf.toString('base64'),
          },
          201
        );
      }

      const invDelMatch = p.match(/^\/api\/admin\/invites\/([a-zA-Z0-9_-]+)$/);
      if (invDelMatch && req.method === 'DELETE') {
        db.invites = db.invites.filter((x) => x.id !== invDelMatch[1]);
        saveDb();
        return sendJson(res, { ok: true });
      }

      // Projects APIs
      if (p === '/api/projects' && req.method === 'GET') {
        const projects = [...db.projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        return sendJson(res, { projects });
      }

      if (p === '/api/projects' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const projectId = 'proj_' + crypto.randomUUID().slice(0, 8);
        const title = String(body.title || '新規クラウドプロジェクト').trim();
        const proj = body.initialProject
          ? JSON.parse(JSON.stringify(body.initialProject))
          : { version: 2, title, scenes: [] };
        proj.title = title;
        const thumbs = {};
        for (const sc of proj.scenes || []) {
          for (const c of sc.cuts || []) {
            if (c.thumbnailBase64) {
              thumbs[c.id] = c.thumbnailBase64;
            }
            delete c.thumbnailBase64;
          }
        }
        renumberProject(proj);
        const roomData = { project: proj, thumbs };
        const sum = extractSummary(roomData);
        const now = Date.now();
        const meta = {
          id: projectId,
          title,
          ownerId: authed.id,
          ownerName: authed.name,
          sceneCount: sum.sceneCount,
          cutCount: sum.cutCount,
          thumbnailBase64: sum.thumbnailBase64,
          updatedAt: now,
        };
        db.projects.unshift(meta);
        saveRoomData(projectId, roomData);
        return sendJson(res, { project: meta });
      }

      const snapMatch = p.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)\/snapshot$/);
      if (snapMatch && req.method === 'GET') {
        const roomData = loadRoomData(snapMatch[1]);
        if (!roomData) return sendJson(res, { error: 'Project not found' }, 404);
        return sendJson(res, { project: buildFullPayload(roomData) });
      }

      const projMatch = p.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)$/);
      if (projMatch && req.method === 'PATCH') {
        const pid = projMatch[1];
        const body = await readJsonBody(req);
        const title = String(body.title || '').trim();
        if (!title) return sendJson(res, { error: 'プロジェクト名を入力してください' }, 400);
        const meta = db.projects.find((x) => x.id === pid);
        if (meta) {
          meta.title = title;
          meta.updatedAt = Date.now();
          saveDb();
        }
        const roomData = loadRoomData(pid);
        if (roomData && roomData.project) {
          roomData.project.title = title;
          saveRoomData(pid, roomData);
        }
        const live = liveRooms.get(pid);
        if (live) {
          broadcastRoom(live, { type: 'title_updated', title, byUserId: authed.id });
        }
        return sendJson(res, { ok: true, id: pid, title });
      }

      if (projMatch && req.method === 'DELETE') {
        const pid = projMatch[1];
        db.projects = db.projects.filter((x) => x.id !== pid);
        saveDb();
        const fp = projectFilePath(pid);
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
        liveRooms.delete(pid);
        return sendJson(res, { ok: true });
      }

      return sendJson(res, { error: 'Not found' }, 404);
    } catch (err) {
      return sendJson(res, { error: err instanceof Error ? err.message : String(err) }, 500);
    }
  });

  // WebSocket collaboration rooms
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const m = urlObj.pathname.match(/^\/ws\/projects\/([a-zA-Z0-9_-]+)$/);
    if (!m) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const authed = verifyToken(extractToken(req, urlObj));
    if (!authed) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const projectId = m[1];
    wss.handleUpgrade(req, socket, head, (ws) => {
      const live = getLiveRoom(projectId);
      const user = { userId: authed.id, userName: authed.name, color: authed.color };
      live.sockets.set(ws, user);

      const roomData = loadRoomData(projectId);
      if (roomData) {
        syncProjectIndex(projectId, roomData);
      }
      ws.send(
        JSON.stringify({
          type: 'init',
          project: roomData ? buildFullPayload(roomData) : null,
          locks: getLocksObj(live),
          users: getOnlineUsers(live),
        })
      );
      broadcastRoom(live, { type: 'presence', users: getOnlineUsers(live) }, ws);

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        const type = String(msg.type || '');
        if (type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
          return;
        }
        if (type === 'seed_project') {
          if (!loadRoomData(projectId) && msg.project) {
            const proj = msg.project;
            const thumbs = {};
            for (const sc of proj.scenes || []) {
              for (const c of sc.cuts || []) {
                if (c.thumbnailBase64) thumbs[c.id] = c.thumbnailBase64;
                delete c.thumbnailBase64;
              }
            }
            renumberProject(proj);
            const rd = { project: proj, thumbs };
            saveRoomData(projectId, rd);
            broadcastRoom(live, { type: 'project_replaced', project: buildFullPayload(rd) });
          }
          return;
        }
        if (type === 'lock_cut') {
          const cutId = String(msg.cutId || '');
          if (!cutId) return;
          const cur = live.locks.get(cutId);
          if (cur && cur.userId !== user.userId) {
            ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: cur }));
            return;
          }
          live.locks.set(cutId, { cutId, userId: user.userId, userName: user.userName, color: user.color });
          broadcastRoom(live, { type: 'locks_updated', locks: getLocksObj(live) });
          return;
        }
        if (type === 'unlock_cut') {
          const cutId = String(msg.cutId || '');
          const cur = live.locks.get(cutId);
          if (cur && cur.userId === user.userId) {
            live.locks.delete(cutId);
            broadcastRoom(live, { type: 'locks_updated', locks: getLocksObj(live) });
          }
          return;
        }

        const rd = loadRoomData(projectId);
        if (!rd || !rd.project) return;
        const proj = rd.project;

        if (type === 'update_cut_text') {
          const cutId = String(msg.cutId || '');
          const lock = live.locks.get(cutId);
          if (lock && lock.userId !== user.userId) {
            ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: lock }));
            return;
          }
          const found = findCut(proj, cutId);
          if (!found) return;
          if (typeof msg.detail === 'string') found.cut.detail = msg.detail;
          if (typeof msg.dialogue === 'string') found.cut.dialogue = msg.dialogue;
          saveRoomData(projectId, rd);
          broadcastRoom(
            live,
            {
              type: 'cut_text_updated',
              cutId,
              detail: found.cut.detail,
              dialogue: found.cut.dialogue,
              byUserId: user.userId,
            },
            ws
          );
          return;
        }

        if (type === 'update_cut_3d') {
          const cutId = String(msg.cutId || '');
          const lock = live.locks.get(cutId);
          if (lock && lock.userId !== user.userId) {
            ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: lock }));
            return;
          }
          const found = findCut(proj, cutId);
          if (!found) return;
          if (msg.cameraId !== undefined) found.cut.cameraId = msg.cameraId;
          if (msg.sceneState !== undefined) found.cut.sceneState = msg.sceneState;
          if (typeof msg.renderStyle === 'string') found.scene.renderStyle = msg.renderStyle;
          if (typeof msg.renderWidth === 'number') found.scene.renderWidth = msg.renderWidth;
          if (typeof msg.renderHeight === 'number') found.scene.renderHeight = msg.renderHeight;
          if (typeof msg.thumbnailBase64 === 'string' && msg.thumbnailBase64.length > 0) {
            rd.thumbs[cutId] = msg.thumbnailBase64;
          }
          saveRoomData(projectId, rd);
          broadcastRoom(
            live,
            {
              type: 'cut_3d_updated',
              cutId,
              cameraId: found.cut.cameraId,
              sceneState: found.cut.sceneState,
              renderStyle: found.scene.renderStyle,
              renderWidth: found.scene.renderWidth,
              renderHeight: found.scene.renderHeight,
              thumbnailBase64: typeof msg.thumbnailBase64 === 'string' ? msg.thumbnailBase64 : undefined,
              byUserId: user.userId,
            },
            ws
          );
          return;
        }

        if (type === 'update_title') {
          proj.title = String(msg.title || '').trim() || '無題の絵コンテプロジェクト';
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'title_updated', title: proj.title, byUserId: user.userId }, ws);
          return;
        }

        if (type === 'add_scene') {
          const sc = msg.scene;
          if (!sc || !sc.id) return;
          proj.scenes.push(sc);
          renumberProject(proj);
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'structure_updated', byUserId: user.userId, project: buildFullPayload(rd) });
          return;
        }

        if (type === 'delete_scene') {
          const sceneId = String(msg.sceneId || '');
          if (proj.scenes.length <= 1) return;
          const target = proj.scenes.find((s) => s.id === sceneId);
          if (!target) return;
          const lockedByOther = target.cuts.some((c) => {
            const lk = live.locks.get(c.id);
            return lk && lk.userId !== user.userId;
          });
          if (lockedByOther) {
            ws.send(JSON.stringify({ type: 'error', message: '他メンバーが編集中のカットを含むシーンは削除できません' }));
            return;
          }
          proj.scenes = proj.scenes.filter((s) => s.id !== sceneId);
          renumberProject(proj);
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'structure_updated', byUserId: user.userId, project: buildFullPayload(rd) });
          return;
        }

        if (type === 'add_cut') {
          const sceneId = String(msg.sceneId || '');
          const cut = msg.cut;
          const target = proj.scenes.find((s) => s.id === sceneId);
          if (!target || !cut || !cut.id) return;
          if (cut.thumbnailBase64) rd.thumbs[cut.id] = cut.thumbnailBase64;
          delete cut.thumbnailBase64;
          const idx = typeof msg.insertIndex === 'number' ? Math.max(0, Math.min(target.cuts.length, msg.insertIndex)) : target.cuts.length;
          target.cuts.splice(idx, 0, cut);
          renumberProject(proj);
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'structure_updated', byUserId: user.userId, project: buildFullPayload(rd) });
          return;
        }

        if (type === 'delete_cut') {
          const cutId = String(msg.cutId || '');
          const lk = live.locks.get(cutId);
          if (lk && lk.userId !== user.userId) {
            ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: lk }));
            return;
          }
          const totalCuts = proj.scenes.reduce((sum, s) => sum + s.cuts.length, 0);
          if (totalCuts <= 1) return;
          const found = findCut(proj, cutId);
          if (!found) return;
          found.scene.cuts.splice(found.cIdx, 1);
          live.locks.delete(cutId);
          renumberProject(proj);
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'structure_updated', byUserId: user.userId, project: buildFullPayload(rd) });
          broadcastRoom(live, { type: 'locks_updated', locks: getLocksObj(live) });
          return;
        }

        if (type === 'move_cut') {
          const cutId = String(msg.cutId || '');
          const toSceneId = String(msg.toSceneId || '');
          const toIndex = Number(msg.toIndex ?? 0);
          const found = findCut(proj, cutId);
          const dstScene = proj.scenes.find((s) => s.id === toSceneId);
          if (!found || !dstScene) return;
          const [moved] = found.scene.cuts.splice(found.cIdx, 1);
          let insertIdx = toIndex;
          if (found.scene.id === dstScene.id && found.cIdx < toIndex) insertIdx -= 1;
          insertIdx = Math.max(0, Math.min(dstScene.cuts.length, insertIdx));
          dstScene.cuts.splice(insertIdx, 0, moved);
          renumberProject(proj);
          saveRoomData(projectId, rd);
          broadcastRoom(live, { type: 'structure_updated', byUserId: user.userId, project: buildFullPayload(rd) });
        }
      });

      ws.on('close', () => {
        live.sockets.delete(ws);
        const stillOnline = Array.from(live.sockets.values()).some((u) => u.userId === user.userId);
        if (!stillOnline) {
          let released = false;
          for (const [cid, lk] of live.locks.entries()) {
            if (lk.userId === user.userId) {
              live.locks.delete(cid);
              released = true;
            }
          }
          if (released) broadcastRoom(live, { type: 'locks_updated', locks: getLocksObj(live) });
        }
        broadcastRoom(live, { type: 'presence', users: getOnlineUsers(live) });
      });
    });
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, '0.0.0.0', () => {
      resolve({
        port,
        dataDir,
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            for (const client of wss.clients) {
              try {
                client.terminate();
              } catch {}
            }
            wss.close(() => {
              if (typeof server.closeAllConnections === 'function') {
                server.closeAllConnections();
              }
              server.close(() => done());
            });
          }),
      });
    });
  });
}

module.exports = { startLocalServer };

if (require.main === module) {
  startLocalServer()
    .then((info) => {
      console.log(`Storyboard Studio Server listening on ${info.url} (data: ${info.dataDir})`);
    })
    .catch((err) => {
      console.error('Failed to start Storyboard Studio Server:', err);
      process.exit(1);
    });
}
