import { DurableObject } from 'cloudflare:workers';
import { renderAdminHtml } from './adminUi';
import pkg from '../package.json';

const SERVER_VERSION = pkg.version || '0.2.1';

export interface Env {
  PROJECT_INDEX: DurableObjectNamespace<ProjectIndexDO>;
  PROJECT_ROOM: DurableObjectNamespace<ProjectRoomDO>;
}

interface UserMeta {
  userId: string;
  userName: string;
  color: string;
}

interface CutLock {
  cutId: string;
  userId: string;
  userName: string;
  color: string;
}

interface StoredCut {
  id: string;
  cutNumber: string;
  cameraId: string | null;
  sceneState: unknown;
  detail: string;
  dialogue: string;
}

interface StoredScene {
  id: string;
  name: string;
  renderStyle: string;
  renderWidth: number;
  renderHeight: number;
  cuts: StoredCut[];
}

interface StoredProject {
  version: number;
  title: string;
  scenes: StoredScene[];
}

const USER_COLORS = ['#279af1', '#5cc28a', '#e8914a', '#b07be8', '#e8574a', '#4fd2c8', '#e8b84a', '#e87fb8'];

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function generateSaltHex(byteLen = 16): string {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: hexToBytes(saltHex),
      iterations: 100_000,
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derived));
}

async function sha256Hex(str: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return bytesToHex(new Uint8Array(digest));
}

async function sessionIdOf(token: string): Promise<string> {
  return (await sha256Hex(token)).slice(0, 16);
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32Bytes(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildSingleFileZipBytes(filename: string, contentBytes: Uint8Array): Uint8Array {
  const nameBytes = new TextEncoder().encode(filename);
  const crc = crc32Bytes(contentBytes);
  const size = contentBytes.length;

  const localHeader = new Uint8Array(30);
  const lv = new DataView(localHeader.buffer);
  lv.setUint32(0, 0x04034b50, true);
  lv.setUint16(4, 20, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, size, true);
  lv.setUint32(22, size, true);
  lv.setUint16(26, nameBytes.length, true);

  const centralOffset = localHeader.length + nameBytes.length + contentBytes.length;
  const centralHeader = new Uint8Array(46);
  const cv = new DataView(centralHeader.buffer);
  cv.setUint32(0, 0x02014b50, true);
  cv.setUint16(4, 20, true);
  cv.setUint16(6, 20, true);
  cv.setUint32(16, crc, true);
  cv.setUint32(20, size, true);
  cv.setUint32(24, size, true);
  cv.setUint16(28, nameBytes.length, true);

  const centralSize = centralHeader.length + nameBytes.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true);
  ev.setUint16(10, 1, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);

  const out = new Uint8Array(centralOffset + centralSize + eocd.length);
  let pos = 0;
  for (const part of [localHeader, nameBytes, contentBytes, centralHeader, nameBytes, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function extractBearerToken(request: Request, url: URL): string | null {
  const auth = request.headers.get('Authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  const q = url.searchParams.get('token');
  return q ? q.trim() : null;
}

async function verifySessionToken(
  idxStub: DurableObjectStub<ProjectIndexDO>,
  token: string | null
): Promise<{ id: string; name: string; color: string; isAdmin: boolean } | null> {
  if (!token) return null;
  const res = await idxStub.fetch('https://do.internal/internal/verify-token', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { account?: { id: string; name: string; color: string; isAdmin: boolean } };
  return data.account || null;
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() },
  });
}

function renumberProject(proj: StoredProject): void {
  proj.scenes = proj.scenes.filter((s) => Array.isArray(s.cuts) && s.cuts.length > 0);
  proj.scenes.forEach((sc, sIdx) => {
    sc.name = `S${sIdx + 1}`;
    sc.cuts.forEach((c, cIdx) => {
      c.cutNumber = `C${String(cIdx + 1).padStart(2, '0')}`;
    });
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // Storyboard Studio Server Management UI (served at / and /admin)
    if ((path === '/' || path === '/admin') && request.method === 'GET') {
      return new Response(renderAdminHtml(SERVER_VERSION), {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    // Health check
    if (path === '/api/health') {
      return jsonResp({ ok: true, service: 'storyboard-studio-server', version: SERVER_VERSION });
    }

    const idxId = env.PROJECT_INDEX.idFromName('global');
    const idxStub = env.PROJECT_INDEX.get(idxId);

    // Login & public one-time invite endpoints
    if (
      (path === '/api/auth/login' || path === '/api/invites/verify' || path === '/api/invites/redeem') &&
      request.method === 'POST'
    ) {
      const forwardUrl = new URL(request.url);
      forwardUrl.hostname = 'do.internal';
      forwardUrl.protocol = 'https:';
      const res = await idxStub.fetch(new Request(forwardUrl.toString(), request));
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() },
      });
    }

    // All other /api/* and /ws/* endpoints require a valid session token
    const token = extractBearerToken(request, url);
    const authedUser = await verifySessionToken(idxStub, token);
    if (!authedUser) {
      return jsonResp({ error: '認証が必要です（ログインしてください）' }, 401);
    }

    // Revoke current session token without deleting the account
    if (path === '/api/auth/logout' && request.method === 'POST') {
      await idxStub.fetch('https://do.internal/internal/revoke-token', {
        method: 'POST',
        body: JSON.stringify({ token }),
      });
      return jsonResp({ ok: true });
    }

    // Rename project (updates both ProjectIndexDO and ProjectRoomDO)
    const renameMatch = path.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)$/);
    if (renameMatch && request.method === 'PATCH') {
      const pid = renameMatch[1];
      const body = (await request.json()) as { title?: string };
      const title = (body.title || '').trim();
      if (!title) return jsonResp({ error: 'プロジェクト名を入力してください' }, 400);

      await idxStub.fetch(`https://do.internal/api/projects/${pid}`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      });

      const roomId = env.PROJECT_ROOM.idFromName(pid);
      const roomStub = env.PROJECT_ROOM.get(roomId);
      await roomStub.fetch('https://do.internal/rename', {
        method: 'POST',
        body: JSON.stringify({ title }),
      });

      return jsonResp({ ok: true, id: pid, title });
    }

    // Export full project snapshot from ProjectRoomDO for .sbsx packaging
    const expMatch = path.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)\/snapshot$/);
    if (expMatch && request.method === 'GET') {
      const roomId = env.PROJECT_ROOM.idFromName(expMatch[1]);
      const roomStub = env.PROJECT_ROOM.get(roomId);
      const res = await roomStub.fetch('https://do.internal/snapshot');
      return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', ...corsHeaders() } });
    }

    // Admin endpoints -> ProjectIndexDO (require isAdmin)
    if (path.startsWith('/api/admin/')) {
      if (!authedUser.isAdmin) {
        return jsonResp({ error: '管理者権限が必要です' }, 403);
      }
      const forwardUrl = new URL(request.url);
      forwardUrl.hostname = 'do.internal';
      forwardUrl.protocol = 'https:';
      const fwdHeaders = new Headers(request.headers);
      fwdHeaders.set('X-Authed-User-Id', authedUser.id);
      fwdHeaders.set('X-Authed-User-Name', encodeURIComponent(authedUser.name));
      fwdHeaders.set('X-Authed-User-Color', authedUser.color);
      if (token) fwdHeaders.set('X-Authed-Token', token);
      const res = await idxStub.fetch(
        new Request(forwardUrl.toString(), {
          method: request.method,
          headers: fwdHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
        })
      );
      return new Response(res.body, {
        status: res.status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() },
      });
    }

    // Project List & CRUD -> ProjectIndexDO (singleton)
    if (path === '/api/projects' || path.startsWith('/api/projects/')) {
      // Creating a project also seeds ProjectRoomDO
      if (path === '/api/projects' && request.method === 'POST') {
        const body = (await request.json()) as {
          title?: string;
          initialProject?: StoredProject;
        };
        const projectId = 'proj_' + crypto.randomUUID().slice(0, 8);
        const title = (body.title || '新規クラウドプロジェクト').trim();

        const roomId = env.PROJECT_ROOM.idFromName(projectId);
        const roomStub = env.PROJECT_ROOM.get(roomId);
        const initRes = await roomStub.fetch('https://do.internal/init', {
          method: 'POST',
          body: JSON.stringify({ projectId, title, initialProject: body.initialProject }),
        });
        const initMeta = (await initRes.json()) as {
          sceneCount?: number;
          cutCount?: number;
          thumbnailBase64?: string | null;
        };

        const res = await idxStub.fetch('https://do.internal/projects', {
          method: 'POST',
          body: JSON.stringify({
            id: projectId,
            title,
            ownerId: authedUser.id,
            ownerName: authedUser.name,
            sceneCount: initMeta.sceneCount ?? 1,
            cutCount: initMeta.cutCount ?? 1,
            thumbnailBase64: initMeta.thumbnailBase64 ?? null,
          }),
        });
        return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', ...corsHeaders() } });
      }

      const forwardUrl = new URL(request.url);
      forwardUrl.hostname = 'do.internal';
      forwardUrl.protocol = 'https:';
      const res = await idxStub.fetch(new Request(forwardUrl.toString(), request));
      return new Response(res.body, { status: res.status, headers: { 'Content-Type': 'application/json', ...corsHeaders() } });
    }

    // WebSocket room connection: /ws/projects/:projectId
    const wsMatch = path.match(/^\/ws\/projects\/([a-zA-Z0-9_-]+)$/);
    if (wsMatch) {
      const projectId = wsMatch[1];
      const roomId = env.PROJECT_ROOM.idFromName(projectId);
      const roomStub = env.PROJECT_ROOM.get(roomId);
      const roomUrl = new URL(request.url);
      roomUrl.searchParams.set('projectId', projectId);
      roomUrl.searchParams.set('userId', authedUser.id);
      roomUrl.searchParams.set('userName', authedUser.name);
      roomUrl.searchParams.set('color', authedUser.color);
      return roomStub.fetch(new Request(roomUrl.toString(), request));
    }

    return jsonResp({ error: 'Not found' }, 404);
  },
};

/**
 * Singleton SQLite Durable Object holding accounts (salted PBKDF2 hashes), sessions, and cloud project registry.
 */
export class ProjectIndexDO extends DurableObject<Env> {
  private seeded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT NOT NULL DEFAULT '',
        password_salt TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        client_id TEXT NOT NULL DEFAULT '',
        scope TEXT NOT NULL DEFAULT 'studio',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        owner_name TEXT NOT NULL,
        scene_count INTEGER NOT NULL DEFAULT 1,
        cut_count INTEGER NOT NULL DEFAULT 1,
        thumbnail_base64 TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS invites (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        label TEXT NOT NULL DEFAULT '',
        server_url TEXT NOT NULL DEFAULT '',
        created_by TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        used_by_name TEXT
      );
    `);

    // Safe schema migration for existing SQLite tables
    const accCols = new Set(sql.exec('PRAGMA table_info(accounts)').toArray().map((r) => String(r.name)));
    if (!accCols.has('is_admin')) {
      sql.exec('ALTER TABLE accounts ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
    }
    if (!accCols.has('password_hash')) {
      sql.exec("ALTER TABLE accounts ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''");
    }
    if (!accCols.has('password_salt')) {
      sql.exec("ALTER TABLE accounts ADD COLUMN password_salt TEXT NOT NULL DEFAULT ''");
    }
    sql.exec("UPDATE accounts SET is_admin = 1 WHERE name = 'admin'");

    const sessCols = new Set(sql.exec('PRAGMA table_info(sessions)').toArray().map((r) => String(r.name)));
    if (!sessCols.has('client_id')) {
      sql.exec("ALTER TABLE sessions ADD COLUMN client_id TEXT NOT NULL DEFAULT ''");
    }
    if (!sessCols.has('scope')) {
      sql.exec("ALTER TABLE sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'studio'");
    }

    const projCols = new Set(sql.exec('PRAGMA table_info(projects)').toArray().map((r) => String(r.name)));
    if (!projCols.has('scene_count')) {
      sql.exec('ALTER TABLE projects ADD COLUMN scene_count INTEGER NOT NULL DEFAULT 1');
    }
    if (!projCols.has('cut_count')) {
      sql.exec('ALTER TABLE projects ADD COLUMN cut_count INTEGER NOT NULL DEFAULT 1');
    }
    if (!projCols.has('thumbnail_base64')) {
      sql.exec('ALTER TABLE projects ADD COLUMN thumbnail_base64 TEXT');
    }
  }

  private async ensureSeeded(): Promise<void> {
    if (this.seeded) return;
    const sql = this.ctx.storage.sql;
    const adminRows = sql.exec('SELECT id, password_hash FROM accounts WHERE name = ?', 'admin').toArray();
    if (adminRows.length === 0) {
      const salt = generateSaltHex();
      const hash = await hashPassword('admin', salt);
      sql.exec(
        'INSERT INTO accounts (id, name, color, is_admin, password_hash, password_salt, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)',
        'user_admin',
        'admin',
        USER_COLORS[0],
        hash,
        salt,
        Date.now()
      );
    } else if (!adminRows[0].password_hash) {
      const salt = generateSaltHex();
      const hash = await hashPassword('admin', salt);
      sql.exec(
        'UPDATE accounts SET is_admin = 1, password_hash = ?, password_salt = ? WHERE id = ?',
        hash,
        salt,
        String(adminRows[0].id)
      );
    }
    this.seeded = true;
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureSeeded();
    const url = new URL(request.url);
    const path = url.pathname;
    const sql = this.ctx.storage.sql;

    if (path === '/api/invites/verify' && request.method === 'POST') {
      const body = (await request.json()) as { inviteToken?: string };
      const rawTok = String(body.inviteToken || '').trim();
      if (!rawTok) return jsonResp({ error: '招待トークンが無効です' }, 400);
      const th = await sha256Hex(rawTok);
      const rows = sql
        .exec('SELECT id, label, expires_at, used_at FROM invites WHERE token_hash = ?', th)
        .toArray();
      if (!rows.length) {
        return jsonResp({ error: 'この招待ファイルは無効または取り消されています' }, 404);
      }
      const inv = rows[0];
      if (inv.used_at) {
        return jsonResp(
          { error: 'この招待ファイルは既に使用済みです。ユーザー名とパスワードでログインしてください。' },
          410
        );
      }
      if (Number(inv.expires_at) < Date.now()) {
        return jsonResp({ error: 'この招待ファイルは有効期限切れです' }, 410);
      }
      return jsonResp({
        ok: true,
        invite: { id: String(inv.id), label: String(inv.label || ''), expiresAt: Number(inv.expires_at) },
      });
    }

    if (path === '/api/invites/redeem' && request.method === 'POST') {
      const body = (await request.json()) as {
        inviteToken?: string;
        name?: string;
        password?: string;
        clientId?: string;
      };
      const rawTok = String(body.inviteToken || '').trim();
      const name = String(body.name || '').trim();
      const password = String(body.password ?? '');
      const clientId = typeof body.clientId === 'string' ? body.clientId.trim().slice(0, 80) : '';

      if (!rawTok) return jsonResp({ error: '招待トークンが無効です' }, 400);
      if (!name) return jsonResp({ error: 'ユーザー名を入力してください' }, 400);
      if (password.length < 4) return jsonResp({ error: 'パスワードは4文字以上にしてください' }, 400);

      const th = await sha256Hex(rawTok);
      const rows = sql
        .exec('SELECT id, expires_at, used_at FROM invites WHERE token_hash = ?', th)
        .toArray();
      if (!rows.length) {
        return jsonResp({ error: 'この招待ファイルは無効または取り消されています' }, 404);
      }
      const inv = rows[0];
      if (inv.used_at) {
        return jsonResp(
          { error: 'この招待ファイルは既に使用済みです。ユーザー名とパスワードでログインしてください。' },
          410
        );
      }
      if (Number(inv.expires_at) < Date.now()) {
        return jsonResp({ error: 'この招待ファイルは有効期限切れです' }, 410);
      }

      const dup = sql.exec('SELECT id FROM accounts WHERE LOWER(name) = LOWER(?)', name).toArray();
      if (dup.length > 0) {
        return jsonResp({ error: 'このユーザー名は既に使用されています。別のユーザー名を指定してください。' }, 409);
      }

      const now = Date.now();
      const upd = sql.exec(
        'UPDATE invites SET used_at = ?, used_by_name = ? WHERE token_hash = ? AND used_at IS NULL',
        now,
        name,
        th
      );
      if (upd.rowsWritten === 0) {
        return jsonResp(
          { error: 'この招待ファイルは既に使用済みです。ユーザー名とパスワードでログインしてください。' },
          410
        );
      }

      const countRow = sql.exec('SELECT COUNT(*) as c FROM accounts').one();
      const idx = Number(countRow?.c || 0);
      const accId = 'user_' + crypto.randomUUID().slice(0, 8);
      const color = USER_COLORS[idx % USER_COLORS.length];
      const salt = generateSaltHex();
      const hash = await hashPassword(password, salt);

      sql.exec(
        'INSERT INTO accounts (id, name, color, is_admin, password_hash, password_salt, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)',
        accId,
        name,
        color,
        hash,
        salt,
        now
      );

      const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
      const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
      sql.exec(
        'INSERT INTO sessions (token, account_id, client_id, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        token,
        accId,
        clientId,
        'studio',
        now,
        expiresAt
      );

      return jsonResp(
        {
          token,
          account: { id: accId, name, color, isAdmin: false },
        },
        201
      );
    }

    if (path === '/api/auth/login' && request.method === 'POST') {
      const body = (await request.json()) as {
        name?: string;
        password?: string;
        adminOnly?: boolean;
        clientId?: string;
      };
      const name = (body.name || '').trim();
      const password = String(body.password ?? '');
      const adminOnly = Boolean(body.adminOnly);
      const clientId = typeof body.clientId === 'string' ? body.clientId.trim().slice(0, 80) : '';
      const authErr = 'ユーザー名またはパスワードが正しくありません';
      if (!name || !password) {
        return jsonResp({ error: authErr }, 401);
      }
      const rows = sql
        .exec('SELECT id, name, color, is_admin, password_hash, password_salt FROM accounts WHERE name = ?', name)
        .toArray();
      if (!rows.length) {
        await hashPassword(password, '00112233445566778899aabbccddeeff');
        return jsonResp({ error: authErr }, 401);
      }
      const acc = rows[0];
      const expectedHash = String(acc.password_hash || '');
      const salt = String(acc.password_salt || '');
      if (!expectedHash || !salt) {
        await hashPassword(password, '00112233445566778899aabbccddeeff');
        return jsonResp({ error: authErr }, 401);
      }
      const actualHash = await hashPassword(password, salt);
      const passOk = constantTimeEqual(actualHash, expectedHash);
      const isAdmin = Number(acc.is_admin) === 1 || String(acc.name) === 'admin';
      if (!passOk || (adminOnly && !isAdmin)) {
        return jsonResp({ error: authErr }, 401);
      }

      if (clientId) {
        sql.exec('DELETE FROM sessions WHERE account_id = ? AND client_id = ?', String(acc.id), clientId);
      } else if (adminOnly) {
        sql.exec("DELETE FROM sessions WHERE account_id = ? AND scope = 'admin'", String(acc.id));
      }

      const token = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '');
      const now = Date.now();
      const expiresAt = now + 30 * 24 * 60 * 60 * 1000;
      sql.exec(
        'INSERT INTO sessions (token, account_id, client_id, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
        token,
        String(acc.id),
        clientId,
        adminOnly ? 'admin' : 'studio',
        now,
        expiresAt
      );
      return jsonResp({
        token,
        account: { id: String(acc.id), name: String(acc.name), color: String(acc.color), isAdmin },
      });
    }

    if (path === '/internal/verify-token' && request.method === 'POST') {
      const body = (await request.json()) as { token?: string };
      const token = (body.token || '').trim();
      if (!token) return jsonResp({ error: 'Missing token' }, 401);
      const rows = sql
        .exec(
          `SELECT a.id, a.name, a.color, a.is_admin, s.expires_at
           FROM sessions s
           JOIN accounts a ON a.id = s.account_id
           WHERE s.token = ?`,
          token
        )
        .toArray();
      if (!rows.length) return jsonResp({ error: 'Invalid token' }, 401);
      const row = rows[0];
      if (Number(row.expires_at) < Date.now()) {
        sql.exec('DELETE FROM sessions WHERE token = ?', token);
        return jsonResp({ error: 'Token expired' }, 401);
      }
      const isAdmin = Number(row.is_admin) === 1 || String(row.name) === 'admin';
      return jsonResp({
        account: { id: String(row.id), name: String(row.name), color: String(row.color), isAdmin },
      });
    }

    if (path === '/internal/revoke-token' && request.method === 'POST') {
      const body = (await request.json()) as { token?: string };
      const t = (body.token || '').trim();
      if (t) {
        sql.exec('DELETE FROM sessions WHERE token = ?', t);
      }
      return jsonResp({ ok: true });
    }

    if (path === '/api/admin/overview' && request.method === 'GET') {
      const accCount = Number(sql.exec('SELECT COUNT(*) as c FROM accounts').one()?.c || 0);
      const projCount = Number(sql.exec('SELECT COUNT(*) as c FROM projects').one()?.c || 0);
      const sessCount = Number(sql.exec('SELECT COUNT(*) as c FROM sessions WHERE expires_at > ?', Date.now()).one()?.c || 0);
      const meId = request.headers.get('X-Authed-User-Id') || '';
      const meName = decodeURIComponent(request.headers.get('X-Authed-User-Name') || '');
      const meColor = request.headers.get('X-Authed-User-Color') || USER_COLORS[0];
      return jsonResp({
        accountCount: accCount,
        projectCount: projCount,
        sessionCount: sessCount,
        me: meId ? { id: meId, name: meName, color: meColor } : null,
      });
    }

    if (path === '/api/admin/accounts' && request.method === 'GET') {
      const now = Date.now();
      const rows = sql
        .exec(
          `SELECT a.id, a.name, a.color, a.is_admin as isAdmin, a.created_at as createdAt,
                  (SELECT COUNT(*) FROM sessions s WHERE s.account_id = a.id AND s.expires_at > ?) as sessionCount
           FROM accounts a
           ORDER BY a.created_at ASC`,
          now
        )
        .toArray()
        .map((r) => ({
          ...r,
          isAdmin: Number(r.isAdmin) === 1 || String(r.name) === 'admin',
        }));
      return jsonResp({ accounts: rows });
    }

    if (path === '/api/admin/accounts' && request.method === 'POST') {
      const body = (await request.json()) as { name?: string; password?: string; isAdmin?: boolean };
      const name = (body.name || '').trim();
      const password = String(body.password ?? '');
      const isAdmin = Boolean(body.isAdmin);
      if (!name) return jsonResp({ error: 'アカウント名を入力してください' }, 400);
      if (password.length < 4) return jsonResp({ error: 'パスワードは4文字以上にしてください' }, 400);

      const exists = sql.exec('SELECT id FROM accounts WHERE name = ?', name).toArray();
      if (exists.length > 0) return jsonResp({ error: '同じ名前のアカウントが既に存在します' }, 409);

      const countRow = sql.exec('SELECT COUNT(*) as c FROM accounts').one();
      const idx = Number(countRow?.c || 0);
      const id = 'user_' + crypto.randomUUID().slice(0, 8);
      const color = USER_COLORS[idx % USER_COLORS.length];
      const salt = generateSaltHex();
      const hash = await hashPassword(password, salt);
      sql.exec(
        'INSERT INTO accounts (id, name, color, is_admin, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id,
        name,
        color,
        isAdmin ? 1 : 0,
        hash,
        salt,
        Date.now()
      );
      return jsonResp({ account: { id, name, color, isAdmin } }, 201);
    }

    const adminRoleMatch = path.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)\/admin$/);
    if (adminRoleMatch && request.method === 'PATCH') {
      const targetId = adminRoleMatch[1];
      const meId = request.headers.get('X-Authed-User-Id') || '';
      const body = (await request.json()) as { isAdmin?: boolean };
      const nextAdmin = Boolean(body.isAdmin);
      const rows = sql.exec('SELECT id, name FROM accounts WHERE id = ?', targetId).toArray();
      if (!rows.length) return jsonResp({ error: 'アカウントが見つかりません' }, 404);
      if (String(rows[0].name) === 'admin' && !nextAdmin) {
        return jsonResp({ error: 'admin アカウントの管理者権限は解除できません' }, 400);
      }
      if (targetId === meId && !nextAdmin) {
        return jsonResp({ error: 'ログイン中の自身の管理者権限は解除できません' }, 400);
      }
      sql.exec('UPDATE accounts SET is_admin = ? WHERE id = ?', nextAdmin ? 1 : 0, targetId);
      return jsonResp({ ok: true, id: targetId, isAdmin: nextAdmin });
    }

    const passMatch = path.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)\/password$/);
    if (passMatch && request.method === 'PATCH') {
      const body = (await request.json()) as { password?: string };
      const password = String(body.password ?? '');
      if (password.length < 4) return jsonResp({ error: 'パスワードは4文字以上にしてください' }, 400);
      const salt = generateSaltHex();
      const hash = await hashPassword(password, salt);
      sql.exec('UPDATE accounts SET password_hash = ?, password_salt = ? WHERE id = ?', hash, salt, passMatch[1]);
      return jsonResp({ ok: true });
    }

    const accDelMatch = path.match(/^\/api\/admin\/accounts\/([a-zA-Z0-9_-]+)$/);
    if (accDelMatch && request.method === 'DELETE') {
      const targetId = accDelMatch[1];
      const meId = request.headers.get('X-Authed-User-Id') || '';
      if (targetId === meId) {
        return jsonResp({ error: 'ログイン中のアカウント自身は削除できません' }, 400);
      }
      const total = Number(sql.exec('SELECT COUNT(*) as c FROM accounts').one()?.c || 0);
      if (total <= 1) {
        return jsonResp({ error: '最後のアカウントは削除できません' }, 400);
      }
      sql.exec('DELETE FROM sessions WHERE account_id = ?', targetId);
      sql.exec('DELETE FROM accounts WHERE id = ?', targetId);
      return jsonResp({ ok: true });
    }

    // Admin Session Management APIs
    if (path === '/api/admin/sessions' && request.method === 'GET') {
      const now = Date.now();
      sql.exec('DELETE FROM sessions WHERE expires_at <= ?', now);
      const curTok = request.headers.get('X-Authed-Token') || '';
      const curSid = curTok ? await sessionIdOf(curTok) : '';
      const rows = sql
        .exec(
          `SELECT s.token, s.account_id as accountId, s.created_at as createdAt, s.expires_at as expiresAt,
                  a.name as accountName, a.color as accountColor
           FROM sessions s
           LEFT JOIN accounts a ON a.id = s.account_id
           ORDER BY s.created_at DESC`
        )
        .toArray();
      const sessions = [];
      for (const r of rows) {
        const sid = await sessionIdOf(String(r.token));
        sessions.push({
          sessionId: sid,
          accountId: String(r.accountId),
          accountName: r.accountName ? String(r.accountName) : '(削除済み)',
          accountColor: r.accountColor ? String(r.accountColor) : '#989ca8',
          createdAt: Number(r.createdAt),
          expiresAt: Number(r.expiresAt),
          isCurrent: sid === curSid,
        });
      }
      return jsonResp({ sessions });
    }

    if (path === '/api/admin/sessions' && request.method === 'DELETE') {
      const exceptCurrent = url.searchParams.get('exceptCurrent') === '1';
      const curTok = request.headers.get('X-Authed-Token') || '';
      const rows = sql.exec('SELECT token FROM sessions').toArray();
      let removed = 0;
      for (const r of rows) {
        const t = String(r.token);
        if (exceptCurrent && t === curTok) continue;
        sql.exec('DELETE FROM sessions WHERE token = ?', t);
        removed++;
      }
      return jsonResp({ ok: true, removed });
    }

    const sessDelMatch = path.match(/^\/api\/admin\/sessions\/([a-f0-9]+)$/);
    if (sessDelMatch && request.method === 'DELETE') {
      const targetSid = sessDelMatch[1];
      const rows = sql.exec('SELECT token FROM sessions').toArray();
      for (const r of rows) {
        const t = String(r.token);
        if ((await sessionIdOf(t)) === targetSid) {
          sql.exec('DELETE FROM sessions WHERE token = ?', t);
          break;
        }
      }
      return jsonResp({ ok: true });
    }

    // Admin One-Time Invite (.sbsx) Management APIs
    if (path === '/api/admin/invites' && request.method === 'GET') {
      const rows = sql
        .exec(
          `SELECT id, label, server_url as serverUrl, created_at as createdAt,
                  expires_at as expiresAt, used_at as usedAt, used_by_name as usedByName
           FROM invites
           ORDER BY created_at DESC`
        )
        .toArray();
      return jsonResp({ invites: rows });
    }

    if (path === '/api/admin/invites' && request.method === 'POST') {
      const body = (await request.json()) as { label?: string; serverUrl?: string; ttlHours?: number };
      const label = String(body.label || '').trim().slice(0, 60);
      const serverUrl = String(body.serverUrl || '').trim().replace(/\/+$/, '');
      if (!serverUrl) return jsonResp({ error: 'サーバー URL を指定してください' }, 400);
      const ttlHours = Math.max(1, Math.min(720, Number(body.ttlHours || 24)));
      const now = Date.now();
      const expiresAt = now + ttlHours * 60 * 60 * 1000;

      const inviteId = 'inv_' + crypto.randomUUID().slice(0, 8);
      const rawToken = generateSaltHex(32);
      const tokenHash = await sha256Hex(rawToken);
      const meId = request.headers.get('X-Authed-User-Id') || '';

      sql.exec(
        'INSERT INTO invites (id, token_hash, label, server_url, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        inviteId,
        tokenHash,
        label,
        serverUrl,
        meId,
        now,
        expiresAt
      );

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
      const jsonBytes = new TextEncoder().encode(JSON.stringify(invitePayload, null, 2));
      const zipBytes = buildSingleFileZipBytes('project.json', jsonBytes);
      const safeLabel = (label || 'server').replace(/[\\/:*?"<>|\s]+/g, '_');

      return jsonResp(
        {
          invite: { id: inviteId, label, serverUrl, createdAt: now, expiresAt },
          filename: `invite_${safeLabel}.sbsx`,
          sbsxBase64: uint8ToBase64(zipBytes),
        },
        201
      );
    }

    const invDelMatch = path.match(/^\/api\/admin\/invites\/([a-zA-Z0-9_-]+)$/);
    if (invDelMatch && request.method === 'DELETE') {
      sql.exec('DELETE FROM invites WHERE id = ?', invDelMatch[1]);
      return jsonResp({ ok: true });
    }

    if (path === '/internal/project-meta' && request.method === 'POST') {
      const body = (await request.json()) as {
        projectId: string;
        title?: string;
        sceneCount?: number;
        cutCount?: number;
        thumbnailBase64?: string | null;
      };
      if (!body.projectId) return jsonResp({ error: 'Missing projectId' }, 400);
      sql.exec(
        `UPDATE projects
         SET title = COALESCE(?, title),
             scene_count = COALESCE(?, scene_count),
             cut_count = COALESCE(?, cut_count),
             thumbnail_base64 = ?,
             updated_at = ?
         WHERE id = ?`,
        body.title ?? null,
        body.sceneCount ?? null,
        body.cutCount ?? null,
        body.thumbnailBase64 ?? null,
        Date.now(),
        body.projectId
      );
      return jsonResp({ ok: true });
    }

    if ((path === '/api/projects' || path === '/projects') && request.method === 'GET') {
      const rows = sql
        .exec(
          `SELECT id, title, owner_id as ownerId, owner_name as ownerName,
                  scene_count as sceneCount, cut_count as cutCount,
                  thumbnail_base64 as thumbnailBase64, updated_at as updatedAt
           FROM projects
           ORDER BY updated_at DESC`
        )
        .toArray();
      return jsonResp({ projects: rows });
    }

    if ((path === '/api/projects' || path === '/projects') && request.method === 'POST') {
      const body = (await request.json()) as {
        id: string;
        title: string;
        ownerId: string;
        ownerName: string;
        sceneCount?: number;
        cutCount?: number;
        thumbnailBase64?: string | null;
      };
      const now = Date.now();
      const sceneCount = body.sceneCount ?? 1;
      const cutCount = body.cutCount ?? 1;
      const thumbnailBase64 = body.thumbnailBase64 ?? null;
      sql.exec(
        'INSERT OR REPLACE INTO projects (id, title, owner_id, owner_name, scene_count, cut_count, thumbnail_base64, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        body.id,
        body.title,
        body.ownerId,
        body.ownerName,
        sceneCount,
        cutCount,
        thumbnailBase64,
        now
      );
      return jsonResp({
        project: {
          id: body.id,
          title: body.title,
          ownerId: body.ownerId,
          ownerName: body.ownerName,
          sceneCount,
          cutCount,
          thumbnailBase64,
          updatedAt: now,
        },
      });
    }

    const delMatch = path.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)$/);
    if (delMatch && request.method === 'PATCH') {
      const body = (await request.json()) as { title?: string };
      const title = (body.title || '').trim();
      if (title) {
        sql.exec('UPDATE projects SET title = ?, updated_at = ? WHERE id = ?', title, Date.now(), delMatch[1]);
      }
      return jsonResp({ ok: true });
    }
    if (delMatch && request.method === 'DELETE') {
      sql.exec('DELETE FROM projects WHERE id = ?', delMatch[1]);
      return jsonResp({ ok: true });
    }

    return jsonResp({ error: 'Not found' }, 404);
  }
}

/**
 * Per-project SQLite Durable Object using WebSocket Hibernation API.
 * - Zero idle CPU/duration billing when connected users are quiet.
 * - Persists project JSON & cut thumbnails in SQLite.
 * - Enforces per-cut exclusive locks for content edits, while keeping structural moves/inserts unlocked.
 */
export class ProjectRoomDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS thumbs (
        cut_id TEXT PRIMARY KEY,
        b64 TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS locks (
        cut_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        color TEXT NOT NULL
      );
    `);
  }

  private getProjectId(): string | null {
    const rows = this.ctx.storage.sql.exec("SELECT value FROM kv WHERE key = 'projectId'").toArray();
    return rows.length ? String(rows[0].value) : null;
  }

  private setProjectId(projectId: string): void {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO kv (key, value) VALUES ('projectId', ?)", projectId);
  }

  private extractSummaryMeta(proj: StoredProject): { sceneCount: number; cutCount: number; thumbnailBase64: string | null } {
    const thumbs = this.getThumbsMap();
    const scenes = Array.isArray(proj.scenes) ? proj.scenes : [];
    let cutCount = 0;
    let firstThumb: string | null = null;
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
    return { sceneCount: scenes.length, cutCount, thumbnailBase64: firstThumb };
  }

  private async syncIndexMeta(proj: StoredProject): Promise<void> {
    const projectId = this.getProjectId();
    if (!projectId) return;
    const summary = this.extractSummaryMeta(proj);
    const idxId = this.env.PROJECT_INDEX.idFromName('global');
    const idxStub = this.env.PROJECT_INDEX.get(idxId);
    await idxStub.fetch('https://do.internal/internal/project-meta', {
      method: 'POST',
      body: JSON.stringify({
        projectId,
        title: proj.title,
        sceneCount: summary.sceneCount,
        cutCount: summary.cutCount,
        thumbnailBase64: summary.thumbnailBase64,
      }),
    });
  }

  private getProject(): StoredProject | null {
    const rows = this.ctx.storage.sql.exec("SELECT value FROM kv WHERE key = 'project'").toArray();
    if (!rows.length) return null;
    return JSON.parse(String(rows[0].value)) as StoredProject;
  }

  private saveProject(proj: StoredProject): void {
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO kv (key, value) VALUES ('project', ?)",
      JSON.stringify(proj)
    );
  }

  private getThumbsMap(): Record<string, string> {
    const rows = this.ctx.storage.sql.exec('SELECT cut_id, b64 FROM thumbs').toArray();
    const out: Record<string, string> = {};
    for (const r of rows) {
      out[String(r.cut_id)] = String(r.b64);
    }
    return out;
  }

  private getLocksMap(): Record<string, CutLock> {
    const rows = this.ctx.storage.sql.exec('SELECT cut_id, user_id, user_name, color FROM locks').toArray();
    const out: Record<string, CutLock> = {};
    for (const r of rows) {
      const cutId = String(r.cut_id);
      out[cutId] = {
        cutId,
        userId: String(r.user_id),
        userName: String(r.user_name),
        color: String(r.color),
      };
    }
    return out;
  }

  private getOnlineUsers(): UserMeta[] {
    const map = new Map<string, UserMeta>();
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as UserMeta | null;
      if (att && att.userId) {
        map.set(att.userId, att);
      }
    }
    return Array.from(map.values());
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (exclude && ws === exclude) continue;
      try {
        ws.send(msg);
      } catch {
        // Ignore broken sockets
      }
    }
  }

  private buildFullProjectPayload(proj: StoredProject): unknown {
    const thumbs = this.getThumbsMap();
    return {
      version: proj.version,
      title: proj.title,
      scenes: proj.scenes.map((sc) => ({
        ...sc,
        cuts: sc.cuts.map((c) => ({
          ...c,
          thumbnailBase64: thumbs[c.id] || null,
        })),
      })),
    };
  }

  private findCut(proj: StoredProject, cutId: string): { sIdx: number; cIdx: number; scene: StoredScene; cut: StoredCut } | null {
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

  private releaseLocksForUser(userId: string): boolean {
    // Only release if the user has no remaining open sockets in this room
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as UserMeta | null;
      if (att?.userId === userId) return false;
    }
    const existing = this.ctx.storage.sql.exec('SELECT cut_id FROM locks WHERE user_id = ?', userId).toArray();
    if (!existing.length) return false;
    this.ctx.storage.sql.exec('DELETE FROM locks WHERE user_id = ?', userId);
    return true;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/rename' && request.method === 'POST') {
      const body = (await request.json()) as { title?: string };
      const proj = this.getProject();
      if (proj && body.title) {
        proj.title = body.title.trim();
        this.saveProject(proj);
        this.broadcast({ type: 'title_updated', title: proj.title, byUserId: 'system' });
      }
      return jsonResp({ ok: true });
    }

    if (url.pathname === '/snapshot' && request.method === 'GET') {
      const proj = this.getProject();
      if (!proj) return jsonResp({ error: 'Project not found' }, 404);
      return jsonResp({ project: this.buildFullProjectPayload(proj) });
    }

    if (url.pathname === '/init' && request.method === 'POST') {
      const body = (await request.json()) as {
        projectId?: string;
        title?: string;
        initialProject?: StoredProject;
      };
      if (body.projectId) this.setProjectId(body.projectId);
      const proj: StoredProject = body.initialProject || {
        version: 2,
        title: body.title || '無題の絵コンテプロジェクト',
        scenes: [],
      };
      if (body.title) proj.title = body.title;
      // Strip embedded thumbnails from JSON and store in thumbs table
      for (const sc of proj.scenes || []) {
        for (const c of sc.cuts || []) {
          const anyCut = c as StoredCut & { thumbnailBase64?: string | null };
          if (anyCut.thumbnailBase64) {
            this.ctx.storage.sql.exec(
              'INSERT OR REPLACE INTO thumbs (cut_id, b64) VALUES (?, ?)',
              c.id,
              anyCut.thumbnailBase64
            );
          }
          delete anyCut.thumbnailBase64;
        }
      }
      renumberProject(proj);
      this.saveProject(proj);
      const summary = this.extractSummaryMeta(proj);
      return jsonResp({ ok: true, ...summary });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const reqProjectId = url.searchParams.get('projectId');
    if (reqProjectId) this.setProjectId(reqProjectId);
    const userId = url.searchParams.get('userId') || 'anon_' + crypto.randomUUID().slice(0, 6);
    const userName = url.searchParams.get('userName') || 'Guest';
    const color = url.searchParams.get('color') || USER_COLORS[0];

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ userId, userName, color } satisfies UserMeta);

    // Send initial snapshot + locks + online users
    const proj = this.getProject();
    if (proj) {
      await this.syncIndexMeta(proj);
    }
    server.send(
      JSON.stringify({
        type: 'init',
        project: proj ? this.buildFullProjectPayload(proj) : null,
        locks: this.getLocksMap(),
        users: this.getOnlineUsers(),
      })
    );

    this.broadcast({ type: 'presence', users: this.getOnlineUsers() }, server);

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    const user = ws.deserializeAttachment() as UserMeta | null;
    if (!user) return;

    let msg: Record<string, unknown>;
    try {
      const text = typeof rawMessage === 'string' ? rawMessage : new TextDecoder().decode(rawMessage);
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');

    if (type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    // Seed empty project if first client uploads one
    if (type === 'seed_project') {
      if (!this.getProject() && msg.project) {
        const proj = msg.project as StoredProject;
        renumberProject(proj);
        this.saveProject(proj);
        await this.syncIndexMeta(proj);
        this.broadcast({ type: 'project_replaced', project: this.buildFullProjectPayload(proj) });
      }
      return;
    }

    // Lock management (per-cut exclusive lock)
    if (type === 'lock_cut') {
      const cutId = String(msg.cutId || '');
      if (!cutId) return;
      const locks = this.getLocksMap();
      const current = locks[cutId];
      if (current && current.userId !== user.userId) {
        ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: current }));
        return;
      }
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO locks (cut_id, user_id, user_name, color) VALUES (?, ?, ?, ?)',
        cutId,
        user.userId,
        user.userName,
        user.color
      );
      this.broadcast({ type: 'locks_updated', locks: this.getLocksMap() });
      return;
    }

    if (type === 'unlock_cut') {
      const cutId = String(msg.cutId || '');
      if (!cutId) return;
      this.ctx.storage.sql.exec('DELETE FROM locks WHERE cut_id = ? AND user_id = ?', cutId, user.userId);
      this.broadcast({ type: 'locks_updated', locks: this.getLocksMap() });
      return;
    }

    const proj = this.getProject();
    if (!proj) return;

    // 1) Content edits (Require exclusive lock on cutId)
    if (type === 'update_cut_text') {
      const cutId = String(msg.cutId || '');
      const lock = this.getLocksMap()[cutId];
      if (lock && lock.userId !== user.userId) {
        ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: lock }));
        return;
      }
      const found = this.findCut(proj, cutId);
      if (!found) return;
      if (typeof msg.detail === 'string') found.cut.detail = msg.detail;
      if (typeof msg.dialogue === 'string') found.cut.dialogue = msg.dialogue;
      this.saveProject(proj);
      this.broadcast(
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
      const lock = this.getLocksMap()[cutId];
      if (lock && lock.userId !== user.userId) {
        ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: lock }));
        return;
      }
      const found = this.findCut(proj, cutId);
      if (!found) return;
      if (msg.cameraId !== undefined) found.cut.cameraId = msg.cameraId as string | null;
      if (msg.sceneState !== undefined) found.cut.sceneState = msg.sceneState;
      if (typeof msg.renderStyle === 'string') found.scene.renderStyle = msg.renderStyle;
      if (typeof msg.renderWidth === 'number') found.scene.renderWidth = msg.renderWidth;
      if (typeof msg.renderHeight === 'number') found.scene.renderHeight = msg.renderHeight;
      if (typeof msg.thumbnailBase64 === 'string' && msg.thumbnailBase64.length > 0) {
        this.ctx.storage.sql.exec(
          'INSERT OR REPLACE INTO thumbs (cut_id, b64) VALUES (?, ?)',
          cutId,
          msg.thumbnailBase64
        );
      }
      this.saveProject(proj);
      await this.syncIndexMeta(proj);
      this.broadcast(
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

    // 2) Structural edits (Unlocked — orthogonal to cut content edits!)
    if (type === 'update_title') {
      proj.title = String(msg.title || '').trim() || '無題の絵コンテプロジェクト';
      this.saveProject(proj);
      await this.syncIndexMeta(proj);
      this.broadcast({ type: 'title_updated', title: proj.title, byUserId: user.userId }, ws);
      return;
    }

    if (type === 'add_scene') {
      const sc = msg.scene as StoredScene;
      if (!sc || !sc.id) return;
      proj.scenes.push(sc);
      renumberProject(proj);
      this.saveProject(proj);
      this.broadcastStructure(proj, user.userId);
      return;
    }

    if (type === 'delete_scene') {
      const sceneId = String(msg.sceneId || '');
      if (proj.scenes.length <= 1) return;
      const target = proj.scenes.find((s) => s.id === sceneId);
      if (!target) return;
      const locks = this.getLocksMap();
      const lockedByOther = target.cuts.some((c) => locks[c.id] && locks[c.id].userId !== user.userId);
      if (lockedByOther) {
        ws.send(JSON.stringify({ type: 'error', message: '他メンバーが編集中のカットを含むシーンは削除できません' }));
        return;
      }
      proj.scenes = proj.scenes.filter((s) => s.id !== sceneId);
      renumberProject(proj);
      this.saveProject(proj);
      this.broadcastStructure(proj, user.userId);
      return;
    }

    if (type === 'add_cut') {
      const sceneId = String(msg.sceneId || '');
      const cut = msg.cut as StoredCut & { thumbnailBase64?: string | null };
      const target = proj.scenes.find((s) => s.id === sceneId);
      if (!target || !cut || !cut.id) return;
      if (cut.thumbnailBase64) {
        this.ctx.storage.sql.exec('INSERT OR REPLACE INTO thumbs (cut_id, b64) VALUES (?, ?)', cut.id, cut.thumbnailBase64);
      }
      delete cut.thumbnailBase64;
      const idx = typeof msg.insertIndex === 'number' ? Math.max(0, Math.min(target.cuts.length, msg.insertIndex)) : target.cuts.length;
      target.cuts.splice(idx, 0, cut);
      renumberProject(proj);
      this.saveProject(proj);
      this.broadcastStructure(proj, user.userId);
      return;
    }

    if (type === 'delete_cut') {
      const cutId = String(msg.cutId || '');
      const locks = this.getLocksMap();
      if (locks[cutId] && locks[cutId].userId !== user.userId) {
        ws.send(JSON.stringify({ type: 'lock_denied', cutId, holder: locks[cutId] }));
        return;
      }
      const totalCuts = proj.scenes.reduce((sum, s) => sum + s.cuts.length, 0);
      if (totalCuts <= 1) return;
      const found = this.findCut(proj, cutId);
      if (!found) return;
      found.scene.cuts.splice(found.cIdx, 1);
      this.ctx.storage.sql.exec('DELETE FROM locks WHERE cut_id = ?', cutId);
      renumberProject(proj);
      this.saveProject(proj);
      this.broadcastStructure(proj, user.userId);
      this.broadcast({ type: 'locks_updated', locks: this.getLocksMap() });
      return;
    }

    if (type === 'move_cut') {
      const cutId = String(msg.cutId || '');
      const toSceneId = String(msg.toSceneId || '');
      const toIndex = Number(msg.toIndex ?? 0);
      const found = this.findCut(proj, cutId);
      const dstScene = proj.scenes.find((s) => s.id === toSceneId);
      if (!found || !dstScene) return;

      const [moved] = found.scene.cuts.splice(found.cIdx, 1);
      let insertIdx = toIndex;
      if (found.scene.id === dstScene.id && found.cIdx < toIndex) {
        insertIdx -= 1;
      }
      insertIdx = Math.max(0, Math.min(dstScene.cuts.length, insertIdx));
      dstScene.cuts.splice(insertIdx, 0, moved);

      renumberProject(proj);
      this.saveProject(proj);
      this.broadcastStructure(proj, user.userId);
      return;
    }
  }

  private broadcastStructure(proj: StoredProject, byUserId: string): void {
    // Send lightweight structural layout + any newly added cuts without touching locked content in clients
    this.ctx.waitUntil(this.syncIndexMeta(proj));
    this.broadcast({
      type: 'structure_updated',
      byUserId,
      project: this.buildFullProjectPayload(proj),
    });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const user = ws.deserializeAttachment() as UserMeta | null;
    if (user) {
      if (this.releaseLocksForUser(user.userId)) {
        this.broadcast({ type: 'locks_updated', locks: this.getLocksMap() });
      }
      this.broadcast({ type: 'presence', users: this.getOnlineUsers() });
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}
