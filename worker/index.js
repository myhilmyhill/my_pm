// Cloudflare Worker — Static Assets (public/) + Hardened D1 Persistent Ranking API
// 100% API-compatible with local server.py
// Multi-layer anti-spoofing defense:
//   1. Strict Same-Origin / Fetch-Metadata / X-Requested-With checks
//   2. Server-issued stateful Play Sessions bound to HttpOnly SameSite=Strict cookie + IP/UA hash
//   3. Chained HMAC-SHA256 gameplay heartbeats + monotonic sequence enforcement
//   4. Proof-of-Work challenge + atomic single-use submission consumption
//   5. Per-game score/stage bounds, server wall-clock elapsed time, score-rate & trusted-input checks
//   6. Persistent D1 rate limiting per IP hash + optional Cloudflare Turnstile verification

const BOARD_MAX_LEN = {
  pm2: 40,
  pm3_mod1: 50,
  pm3_mod2: 50,
  pmt4_total: 100,
};
for (let i = 0; i < 10; i++) BOARD_MAX_LEN[`pmt4_stg_${i}`] = 10;

const VALID_TOTAL_BOARDS = new Set(['pm2', 'pm3_mod1', 'pm3_mod2', 'pmt4_total']);
const VALID_GAMES = new Set(['pm2', 'pm3', 'pmt4']);
const BOARD_TO_GAME = {
  pm2: 'pm2',
  pm3_mod1: 'pm3',
  pm3_mod2: 'pm3',
  pmt4_total: 'pmt4',
};

// Realistic per-game bounds & anti-cheat tolerances (generous enough for skilled human players,
// tight enough to reject impossible/forged scores and instant submissions).
const GAME_LIMITS = {
  pm2: {
    maxScore: 200_000,
    maxStage: 8,
    minPlayMs: 4_000,
    minInputs: 3,
    minFrames: 20,
    baseBonus: 6_000,
    maxScorePerSec: 1_800,
    burstAllowance: 12_000,
    heartbeatThreshold: 4_000,
    finalDeltaAllowance: 15_000,
  },
  pm3: {
    maxScore: 500_000,
    maxStage: 16,
    minPlayMs: 4_000,
    minInputs: 3,
    minFrames: 20,
    baseBonus: 8_000,
    maxScorePerSec: 2_500,
    burstAllowance: 20_000,
    heartbeatThreshold: 5_000,
    finalDeltaAllowance: 25_000,
  },
  pmt4: {
    maxScore: 500_000,
    maxStage: 10,
    maxStageScore: 50_000,
    minPlayMs: 4_000,
    minInputs: 3,
    minFrames: 20,
    baseBonus: 8_000,
    maxScorePerSec: 2_500,
    burstAllowance: 20_000,
    heartbeatThreshold: 5_000,
    finalDeltaAllowance: 25_000,
  },
};

const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const POW_HEX_PREFIX = '000'; // 12 leading zero bits (~4096 hashes avg, ~10ms in browser)
const POW_BITS = 12;
const COOKIE_NAME = 'pm_sid';
const RUNTIME_HEADER = 'PetitMirryRuntime';

const RATE_LIMITS = {
  start: { windowMs: 10 * 60 * 1000, max: 40 },
  heartbeat: { windowMs: 10 * 60 * 1000, max: 240 },
  submit: { windowMs: 10 * 60 * 1000, max: 20 },
};

const encoder = new TextEncoder();

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function randomHex(numBytes) {
  const buf = new Uint8Array(numBytes);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return bytesToHex(new Uint8Array(digest));
}

async function hmacSha256Hex(keyHex, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(keyHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function sanitizeName(raw) {
  const s = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f/]/g, '')
    .trim()
    .slice(0, 16);
  return s || 'PLAYER';
}

function parseStrictInt(raw) {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) ? raw : null;
  }
  if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
    const n = Number.parseInt(raw.trim(), 10);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

function parseCookies(cookieHeader) {
  const map = new Map();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map.set(k, v);
  }
  return map;
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

async function getClientHashes(request) {
  const ip = getClientIp(request);
  const ua = request.headers.get('User-Agent') || '';
  const ipHash = await sha256Hex(`ip|${ip}`);
  const clientHash = await sha256Hex(`cli|${ip}|${ua}`);
  return { ip, ipHash, clientHash };
}

function verifyBrowserOrigin(request, url) {
  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    return 'Content-Type must be application/json';
  }
  if (request.headers.get('X-Requested-With') !== RUNTIME_HEADER) {
    return 'Missing or invalid runtime header';
  }
  const origin = request.headers.get('Origin');
  if (!origin || origin !== url.origin) {
    return 'Cross-origin or missing Origin header';
  }
  const secSite = request.headers.get('Sec-Fetch-Site');
  if (secSite && secSite !== 'same-origin') {
    return 'Invalid Sec-Fetch-Site';
  }
  const secMode = request.headers.get('Sec-Fetch-Mode');
  if (secMode && secMode !== 'cors' && secMode !== 'same-origin') {
    return 'Invalid Sec-Fetch-Mode';
  }
  return null;
}

async function verifyTurnstile(secretKey, token, remoteIp) {
  if (!secretKey) return { ok: true };
  if (!token || typeof token !== 'string') {
    return { ok: false, error: 'Turnstile verification token is required' };
  }
  const form = new URLSearchParams();
  form.set('secret', secretKey);
  form.set('response', token);
  if (remoteIp && remoteIp !== 'unknown') form.set('remoteip', remoteIp);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  if (!res.ok) return { ok: false, error: 'Turnstile verification service error' };
  const data = await res.json().catch(() => null);
  if (!data || !data.success) {
    return { ok: false, error: 'Turnstile verification failed' };
  }
  return { ok: true };
}

function defaultBoardRows(board) {
  if (board === 'pmt4_total') {
    const rows = [{ name: 'La Tache', score: 20000, stage: 6, ver: 1 }];
    for (let i = 1; i < 100; i++) {
      rows.push({ name: 'NO ENTRY', score: 20000 - i * 100, stage: 6, ver: 1 });
    }
    return rows;
  }
  if (board.startsWith('pmt4_stg_')) {
    const stg = Number.parseInt(board.split('_').pop(), 10);
    return Array.from({ length: 10 }, (_, i) => ({
      name: 'La Tache',
      score: 3000 - i * 100,
      stage: stg,
      ver: 1,
    }));
  }
  if (board === 'pm3_mod1' || board === 'pm3_mod2') {
    const rows = [
      { name: 'LA TACHE', score: 30000, stage: 8, ver: 1 },
      { name: 'MAGIN', score: 25000, stage: 8, ver: 1 },
    ];
    for (let i = 2; i < 50; i++) {
      rows.push({ name: 'NO ENTRY', score: Math.max(1000, 20000 - i * 400), stage: 1, ver: 1 });
    }
    return rows;
  }
  if (board === 'pm2') {
    return Array.from({ length: 40 }, (_, i) => ({
      name: 'Unknown',
      score: 1000 + (39 - i) * 100,
      stage: 2,
      ver: 1,
    }));
  }
  throw new Error(`Unknown board: ${board}`);
}

let schemaReady = false;

async function ensureInitialized(db) {
  if (!schemaReady) {
    await db.batch([
      db.prepare(
        `CREATE TABLE IF NOT EXISTS rankings (
          board TEXT NOT NULL,
          rank_pos INTEGER NOT NULL,
          name TEXT NOT NULL,
          score INTEGER NOT NULL,
          stage INTEGER NOT NULL,
          ver INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (board, rank_pos)
        )`
      ),
      db.prepare(
        `CREATE TABLE IF NOT EXISTS play_sessions (
          session_id TEXT PRIMARY KEY,
          game_id TEXT NOT NULL,
          session_key TEXT NOT NULL,
          cookie_hash TEXT NOT NULL,
          client_hash TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          last_beat_at INTEGER NOT NULL,
          seq INTEGER NOT NULL DEFAULT 0,
          beat_count INTEGER NOT NULL DEFAULT 0,
          max_score INTEGER NOT NULL DEFAULT 0,
          max_stage INTEGER NOT NULL DEFAULT 0,
          total_inputs INTEGER NOT NULL DEFAULT 0,
          total_frames INTEGER NOT NULL DEFAULT 0,
          chain_hash TEXT NOT NULL,
          total_submitted INTEGER NOT NULL DEFAULT 0,
          stages_submitted INTEGER NOT NULL DEFAULT 0,
          expires_at INTEGER NOT NULL
        )`
      ),
      db.prepare(
        `CREATE TABLE IF NOT EXISTS rate_limits (
          bucket_key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          count INTEGER NOT NULL
        )`
      ),
    ]);
    schemaReady = true;
  }

  const { results } = await db
    .prepare('SELECT board, COUNT(*) AS cnt FROM rankings GROUP BY board')
    .all();
  const counts = new Map(results.map((r) => [r.board, Number(r.cnt)]));
  const now = utcNow();

  for (const board of Object.keys(BOARD_MAX_LEN)) {
    if (!counts.get(board)) {
      await writeBoardRows(db, board, defaultBoardRows(board), now);
    }
  }
}

async function checkRateLimit(db, action, ipHash, nowMs) {
  const cfg = RATE_LIMITS[action];
  if (!cfg) return true;
  const key = `${action}:${ipHash}`;
  const row = await db
    .prepare('SELECT window_start, count FROM rate_limits WHERE bucket_key = ?')
    .bind(key)
    .first();

  if (!row || nowMs - Number(row.window_start) >= cfg.windowMs) {
    await db
      .prepare('INSERT OR REPLACE INTO rate_limits (bucket_key, window_start, count) VALUES (?, ?, 1)')
      .bind(key, nowMs)
      .run();
    return true;
  }

  const nextCount = Number(row.count) + 1;
  if (nextCount > cfg.max) {
    return false;
  }
  await db
    .prepare('UPDATE rate_limits SET count = ? WHERE bucket_key = ?')
    .bind(nextCount, key)
    .run();
  return true;
}

async function cleanupExpired(db, nowMs) {
  if (Math.random() > 0.05) return; // Opportunistic lightweight cleanup
  await db.batch([
    db.prepare('DELETE FROM play_sessions WHERE expires_at < ?').bind(nowMs),
    db.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(nowMs - 30 * 60 * 1000),
  ]);
}

async function readBoardRows(db, board) {
  const { results } = await db
    .prepare('SELECT name, score, stage, ver, updated_at FROM rankings WHERE board = ? ORDER BY rank_pos ASC')
    .bind(board)
    .all();
  return results.map((r) => ({
    name: r.name,
    score: Number(r.score),
    stage: Number(r.stage),
    ver: Number(r.ver),
    updated_at: r.updated_at,
  }));
}

async function writeBoardRows(db, board, rows, now) {
  const stmts = [db.prepare('DELETE FROM rankings WHERE board = ?').bind(board)];
  const ins = db.prepare(
    'INSERT INTO rankings (board, rank_pos, name, score, stage, ver, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    stmts.push(ins.bind(board, i, r.name, r.score | 0, r.stage | 0, (r.ver || 1) | 0, r.updated_at || now));
  }
  await db.batch(stmts);
}

async function getAllRankings(db) {
  const { results } = await db
    .prepare('SELECT board, name, score, stage, ver, updated_at FROM rankings ORDER BY board ASC, rank_pos ASC')
    .all();

  const grouped = new Map();
  for (const r of results) {
    if (!grouped.has(r.board)) grouped.set(r.board, []);
    grouped.get(r.board).push({
      name: r.name,
      score: Number(r.score),
      stage: Number(r.stage),
      ver: Number(r.ver),
      updated_at: r.updated_at,
    });
  }

  return {
    pm2: grouped.get('pm2') || [],
    pm3_mod1: grouped.get('pm3_mod1') || [],
    pm3_mod2: grouped.get('pm3_mod2') || [],
    pmt4_total: grouped.get('pmt4_total') || [],
    pmt4_stg: Array.from({ length: 10 }, (_, i) => grouped.get(`pmt4_stg_${i}`) || []),
  };
}

function applyInsert(rows, maxLen, name, score, stage, now) {
  const list = rows.slice();
  let sameIdx = -1;
  let sameScore = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i].name === name) {
      sameIdx = i;
      sameScore = Number(list[i].score);
    }
  }

  let newRank = 200;
  for (let i = list.length - 1; i >= 0; i--) {
    if (score >= Number(list[i].score)) newRank = i;
  }

  if (newRank === 200) return { rank: 200, rows: list, changed: false };

  const entry = { name, score, stage, ver: 1, updated_at: now };
  if (sameIdx !== -1) {
    if (sameScore >= score) return { rank: -1, rows: list, changed: false };
    list.splice(sameIdx, 1);
    list.splice(newRank, 0, entry);
  } else {
    list.splice(newRank, 0, entry);
    if (list.length > maxLen) list.length = maxLen;
  }
  return { rank: newRank, rows: list, changed: true };
}

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'same-origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResp(payload, status = 200, extraHeaders = null) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

async function loadValidatedSession(db, request, sessionId, clientHash, nowMs) {
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{32}$/.test(sessionId)) {
    return { error: 'Invalid session ID', status: 403 };
  }
  const cookies = parseCookies(request.headers.get('Cookie') || '');
  const cookieSecret = cookies.get(COOKIE_NAME) || '';
  if (!/^[0-9a-f]{64}$/.test(cookieSecret)) {
    return { error: 'Missing play session cookie', status: 403 };
  }
  const session = await db
    .prepare('SELECT * FROM play_sessions WHERE session_id = ?')
    .bind(sessionId)
    .first();
  if (!session) {
    return { error: 'Unknown play session', status: 403 };
  }
  if (Number(session.expires_at) < nowMs) {
    return { error: 'Play session expired', status: 403 };
  }
  const cookieHash = await sha256Hex(`ck|${cookieSecret}`);
  if (!timingSafeEqual(cookieHash, String(session.cookie_hash))) {
    return { error: 'Session cookie mismatch', status: 403 };
  }
  if (!timingSafeEqual(clientHash, String(session.client_hash))) {
    return { error: 'Session client mismatch', status: 403 };
  }
  return { session };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Serve unmodified .jar archives from private R2 bucket (fallback to static ASSETS if present)
    if (path.startsWith('/jars/') && path.endsWith('.jar')) {
      const filename = path.slice('/jars/'.length);
      if (/^[A-Za-z0-9_.-]+\.jar$/.test(filename) && env.JARS) {
        const obj = await env.JARS.get(filename);
        if (obj) {
          const headers = new Headers();
          headers.set('Content-Type', 'application/java-archive');
          headers.set('Cache-Control', 'public, max-age=86400');
          headers.set('X-Content-Type-Options', 'nosniff');
          if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
          return new Response(obj.body, { status: 200, headers });
        }
      }
      if (env.ASSETS) {
        return withSecurityHeaders(await env.ASSETS.fetch(request));
      }
      return new Response('JAR not found. Upload the .jar file to the R2 bucket.', { status: 404 });
    }

    if (!path.startsWith('/api/')) {
      return withSecurityHeaders(await env.ASSETS.fetch(request));
    }

    if (!env.DB) {
      return jsonResp({ ok: false, error: 'D1 database binding "DB" is not configured' }, 503);
    }

    try {
      await ensureInitialized(env.DB);
      const allowReset = String(env.ALLOW_RESET || 'false').toLowerCase() === 'true';
      const adminToken = env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : '';
      const turnstileSiteKey = env.TURNSTILE_SITE_KEY ? String(env.TURNSTILE_SITE_KEY) : '';
      const turnstileSecretKey = env.TURNSTILE_SECRET_KEY ? String(env.TURNSTILE_SECRET_KEY) : '';

      if (request.method === 'GET' && path === '/api/health') {
        return jsonResp({
          ok: true,
          mode: 'server',
          platform: 'cloudflare-d1',
          resetAllowed: allowReset && !adminToken,
          sessionRequired: true,
          turnstileSiteKey: turnstileSiteKey && turnstileSecretKey ? turnstileSiteKey : '',
        });
      }

      if (request.method === 'GET' && path === '/api/rankings') {
        const rankings = await getAllRankings(env.DB);
        return jsonResp({ ok: true, rankings });
      }

      if (request.method === 'GET' && path.startsWith('/api/rankings/')) {
        const board = path.slice('/api/rankings/'.length).replace(/\/+$/, '');
        if (board === 'pmt4_stg') {
          const stages = [];
          for (let i = 0; i < 10; i++) stages.push(await readBoardRows(env.DB, `pmt4_stg_${i}`));
          return jsonResp({ ok: true, board, stages });
        }
        if (BOARD_MAX_LEN[board]) {
          const entries = await readBoardRows(env.DB, board);
          return jsonResp({ ok: true, board, entries });
        }
        return jsonResp({ ok: false, error: `Unknown board: ${board}` }, 404);
      }

      const nowMs = Date.now();
      await cleanupExpired(env.DB, nowMs);

      // --- 1. Start Play Session ---
      if (request.method === 'POST' && path === '/api/session/start') {
        const originErr = verifyBrowserOrigin(request, url);
        if (originErr) return jsonResp({ ok: false, error: originErr }, 403);

        const { ip, ipHash, clientHash } = await getClientHashes(request);
        if (!(await checkRateLimit(env.DB, 'start', ipHash, nowMs))) {
          return jsonResp({ ok: false, error: 'Too many session requests' }, 429);
        }

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return jsonResp({ ok: false, error: 'Invalid JSON' }, 400);
        }
        const gameId = String(body.gameId || '');
        if (!VALID_GAMES.has(gameId)) {
          return jsonResp({ ok: false, error: 'Invalid gameId' }, 400);
        }

        if (turnstileSecretKey) {
          const ts = await verifyTurnstile(turnstileSecretKey, body.turnstileToken, ip);
          if (!ts.ok) return jsonResp({ ok: false, error: ts.error }, 403);
        }

        const sessionId = randomHex(16);
        const sessionKey = randomHex(32);
        const cookieSecret = randomHex(32);
        const cookieHash = await sha256Hex(`ck|${cookieSecret}`);
        const chainHash = await sha256Hex(`init|${sessionId}|${gameId}`);
        const expiresAt = nowMs + SESSION_TTL_MS;

        await env.DB.prepare(
          `INSERT INTO play_sessions (
            session_id, game_id, session_key, cookie_hash, client_hash,
            started_at, last_beat_at, seq, beat_count, max_score, max_stage,
            total_inputs, total_frames, chain_hash, total_submitted, stages_submitted, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, 0, 0, ?)`
        )
          .bind(sessionId, gameId, sessionKey, cookieHash, clientHash, nowMs, nowMs, chainHash, expiresAt)
          .run();

        const isHttps = url.protocol === 'https:';
        const cookieParts = [
          `${COOKIE_NAME}=${cookieSecret}`,
          'HttpOnly',
          'SameSite=Strict',
          'Path=/api',
          `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
        ];
        if (isHttps) cookieParts.push('Secure');

        return jsonResp(
          { ok: true, sessionId, sessionKey, chainHash, powBits: POW_BITS, expiresAt },
          200,
          { 'Set-Cookie': cookieParts.join('; ') }
        );
      }

      // --- 2. Gameplay Heartbeat (Chained HMAC + Score Progression Validation) ---
      if (request.method === 'POST' && path === '/api/session/heartbeat') {
        const originErr = verifyBrowserOrigin(request, url);
        if (originErr) return jsonResp({ ok: false, error: originErr }, 403);

        const { ipHash, clientHash } = await getClientHashes(request);
        if (!(await checkRateLimit(env.DB, 'heartbeat', ipHash, nowMs))) {
          return jsonResp({ ok: false, error: 'Too many heartbeat requests' }, 429);
        }

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return jsonResp({ ok: false, error: 'Invalid JSON' }, 400);
        }

        const loaded = await loadValidatedSession(env.DB, request, body.sessionId, clientHash, nowMs);
        if (loaded.error) return jsonResp({ ok: false, error: loaded.error }, loaded.status);
        const s = loaded.session;

        const gameId = String(s.game_id);
        const limits = GAME_LIMITS[gameId];
        if (Number(s.total_submitted) !== 0 && !(gameId === 'pmt4' && Number(s.stages_submitted) === 0)) {
          return jsonResp({ ok: false, error: 'Session already consumed' }, 403);
        }

        const seq = parseStrictInt(body.seq);
        const score = parseStrictInt(body.score);
        const stage = parseStrictInt(body.stage);
        const inputs = parseStrictInt(body.inputs);
        const frames = parseStrictInt(body.frames);
        const sig = typeof body.sig === 'string' ? body.sig : '';

        if (seq === null || score === null || stage === null || inputs === null || frames === null) {
          return jsonResp({ ok: false, error: 'Invalid numeric fields' }, 400);
        }
        if (seq !== Number(s.seq) + 1) {
          return jsonResp({ ok: false, error: 'Invalid sequence number' }, 403);
        }
        if (score < 0 || score > limits.maxScore || stage < 0 || stage > limits.maxStage) {
          return jsonResp({ ok: false, error: 'Score or stage out of bounds' }, 400);
        }
        if (inputs < Number(s.total_inputs) || frames < Number(s.total_frames)) {
          return jsonResp({ ok: false, error: 'Non-monotonic telemetry' }, 403);
        }
        if (score > 0 && (inputs < 1 || frames < 5)) {
          return jsonResp({ ok: false, error: 'Score recorded without gameplay activity' }, 403);
        }

        const prevChain = String(s.chain_hash);
        const canonical = `hb|${s.session_id}|${prevChain}|${seq}|${score}|${stage}|${inputs}|${frames}`;
        const expectedSig = await hmacSha256Hex(String(s.session_key), canonical);
        if (!timingSafeEqual(sig, expectedSig)) {
          return jsonResp({ ok: false, error: 'Invalid heartbeat signature' }, 403);
        }

        const elapsedSec = Math.max(0.5, (nowMs - Number(s.started_at)) / 1000);
        const beatDeltaSec = Math.max(0.5, (nowMs - Number(s.last_beat_at)) / 1000);
        const maxAllowedByTime = limits.baseBonus + elapsedSec * limits.maxScorePerSec;
        const deltaScore = Math.max(0, score - Number(s.max_score));
        const maxAllowedDelta = limits.burstAllowance + beatDeltaSec * limits.maxScorePerSec;
        if (score > maxAllowedByTime || deltaScore > maxAllowedDelta) {
          return jsonResp({ ok: false, error: 'Score progression rate exceeded limits' }, 403);
        }

        const newChain = await sha256Hex(`ch|${prevChain}|${sig}`);
        const newMaxScore = Math.max(Number(s.max_score), score);
        const newMaxStage = Math.max(Number(s.max_stage), stage);

        const res = await env.DB.prepare(
          `UPDATE play_sessions
             SET seq = ?, beat_count = beat_count + 1, max_score = ?, max_stage = ?,
                 total_inputs = ?, total_frames = ?, chain_hash = ?, last_beat_at = ?
           WHERE session_id = ? AND seq = ?`
        )
          .bind(seq, newMaxScore, newMaxStage, inputs, frames, newChain, nowMs, s.session_id, Number(s.seq))
          .run();

        if (!res.meta || res.meta.changes !== 1) {
          return jsonResp({ ok: false, error: 'Concurrent session update rejected' }, 409);
        }

        return jsonResp({ ok: true, seq, chainHash: newChain });
      }

      // --- 3. Submit Total Ranking (Verified Session + HMAC + PoW + Anti-Cheat + Atomic Single-Use) ---
      if (request.method === 'POST' && path === '/api/rankings/submit') {
        const originErr = verifyBrowserOrigin(request, url);
        if (originErr) return jsonResp({ ok: false, error: originErr }, 403);

        const { ipHash, clientHash } = await getClientHashes(request);
        if (!(await checkRateLimit(env.DB, 'submit', ipHash, nowMs))) {
          return jsonResp({ ok: false, error: 'Too many ranking submissions' }, 429);
        }

        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return jsonResp({ ok: false, error: 'Invalid JSON' }, 400);
        }

        const board = String(body.board || '');
        if (!VALID_TOTAL_BOARDS.has(board)) {
          return jsonResp({ ok: false, error: `Invalid board: ${board}` }, 400);
        }
        const expectedGame = BOARD_TO_GAME[board];
        const limits = GAME_LIMITS[expectedGame];

        const loaded = await loadValidatedSession(env.DB, request, body.sessionId, clientHash, nowMs);
        if (loaded.error) return jsonResp({ ok: false, error: loaded.error }, loaded.status);
        const s = loaded.session;

        if (String(s.game_id) !== expectedGame) {
          return jsonResp({ ok: false, error: 'Session game mismatch' }, 403);
        }
        if (Number(s.total_submitted) !== 0) {
          return jsonResp({ ok: false, error: 'Session already submitted' }, 403);
        }

        const name = sanitizeName(body.name);
        const score = parseStrictInt(body.score);
        const stage = parseStrictInt(body.stage);
        const seq = parseStrictInt(body.seq);
        const inputs = parseStrictInt(body.inputs);
        const frames = parseStrictInt(body.frames);
        const powNonce = typeof body.powNonce === 'string' ? body.powNonce : '';
        const sig = typeof body.sig === 'string' ? body.sig : '';

        if (score === null || stage === null || seq === null || inputs === null || frames === null) {
          return jsonResp({ ok: false, error: 'Invalid numeric submission fields' }, 400);
        }
        if (score < 1 || score > limits.maxScore || stage < 0 || stage > limits.maxStage) {
          return jsonResp({ ok: false, error: 'Submitted score or stage out of valid bounds' }, 400);
        }
        if (seq !== Number(s.seq) + 1) {
          return jsonResp({ ok: false, error: 'Invalid submission sequence' }, 403);
        }
        if (inputs < Number(s.total_inputs) || frames < Number(s.total_frames)) {
          return jsonResp({ ok: false, error: 'Non-monotonic gameplay counters' }, 403);
        }

        const prevChain = String(s.chain_hash);
        const powHash = await sha256Hex(`pow|${s.session_id}|${prevChain}|${powNonce}`);
        if (!powHash.startsWith(POW_HEX_PREFIX)) {
          return jsonResp({ ok: false, error: 'Invalid proof-of-work' }, 403);
        }

        const canonical = `sub|${s.session_id}|${prevChain}|${seq}|${board}|${name}|${score}|${stage}|${inputs}|${frames}|${powNonce}`;
        const expectedSig = await hmacSha256Hex(String(s.session_key), canonical);
        if (!timingSafeEqual(sig, expectedSig)) {
          return jsonResp({ ok: false, error: 'Invalid submission signature' }, 403);
        }

        // Gameplay plausibility checks (server wall-clock time, trusted inputs, progression)
        const elapsedMs = nowMs - Number(s.started_at);
        if (elapsedMs < limits.minPlayMs) {
          return jsonResp({ ok: false, error: 'Play duration too short' }, 403);
        }
        if (inputs < limits.minInputs || frames < limits.minFrames) {
          return jsonResp({ ok: false, error: 'Insufficient gameplay activity' }, 403);
        }
        const maxScoreByTime = limits.baseBonus + (elapsedMs / 1000) * limits.maxScorePerSec;
        if (score > maxScoreByTime) {
          return jsonResp({ ok: false, error: 'Score exceeds plausible rate for elapsed play time' }, 403);
        }
        if (score > limits.heartbeatThreshold && Number(s.beat_count) < 1) {
          return jsonResp({ ok: false, error: 'Missing gameplay progression heartbeats' }, 403);
        }
        if (score - Number(s.max_score) > limits.finalDeltaAllowance) {
          return jsonResp({ ok: false, error: 'Score jump inconsistent with recorded gameplay' }, 403);
        }

        const newChain = await sha256Hex(`ch|${prevChain}|${sig}`);
        const consume = await env.DB.prepare(
          `UPDATE play_sessions
             SET total_submitted = 1, seq = ?, chain_hash = ?,
                 max_score = ?, max_stage = ?, total_inputs = ?, total_frames = ?, last_beat_at = ?
           WHERE session_id = ? AND total_submitted = 0 AND seq = ?`
        )
          .bind(
            seq,
            newChain,
            Math.max(Number(s.max_score), score),
            Math.max(Number(s.max_stage), stage),
            inputs,
            frames,
            nowMs,
            s.session_id,
            Number(s.seq)
          )
          .run();

        if (!consume.meta || consume.meta.changes !== 1) {
          return jsonResp({ ok: false, error: 'Submission replay rejected' }, 409);
        }

        const now = utcNow();
        const current = await readBoardRows(env.DB, board);
        const { rank, rows, changed } = applyInsert(current, BOARD_MAX_LEN[board], name, score, stage, now);
        if (changed) {
          await writeBoardRows(env.DB, board, rows, now);
        }
        return jsonResp({ ok: true, board, rank, entries: rows, seq, chainHash: newChain });
      }

      // --- 4. Submit PMT4 Stage Rankings ---
      if (request.method === 'POST' && path === '/api/rankings/submit-stages') {
        const originErr = verifyBrowserOrigin(request, url);
        if (originErr) return jsonResp({ ok: false, error: originErr }, 403);

        const { ipHash, clientHash } = await getClientHashes(request);
        if (!(await checkRateLimit(env.DB, 'submit', ipHash, nowMs))) {
          return jsonResp({ ok: false, error: 'Too many ranking submissions' }, 429);
        }

        const body = await request.json().catch(() => null);
        if (!body || !Array.isArray(body.scores) || body.scores.length !== 10) {
          return jsonResp({ ok: false, error: 'scores must be a 10-element array' }, 400);
        }

        const loaded = await loadValidatedSession(env.DB, request, body.sessionId, clientHash, nowMs);
        if (loaded.error) return jsonResp({ ok: false, error: loaded.error }, loaded.status);
        const s = loaded.session;

        if (String(s.game_id) !== 'pmt4') {
          return jsonResp({ ok: false, error: 'Session game mismatch' }, 403);
        }
        if (Number(s.stages_submitted) !== 0) {
          return jsonResp({ ok: false, error: 'Stage scores already submitted for this session' }, 403);
        }

        const limits = GAME_LIMITS.pmt4;
        const name = sanitizeName(body.name);
        const seq = parseStrictInt(body.seq);
        const inputs = parseStrictInt(body.inputs);
        const frames = parseStrictInt(body.frames);
        const powNonce = typeof body.powNonce === 'string' ? body.powNonce : '';
        const sig = typeof body.sig === 'string' ? body.sig : '';

        if (seq === null || inputs === null || frames === null) {
          return jsonResp({ ok: false, error: 'Invalid numeric fields' }, 400);
        }
        if (seq !== Number(s.seq) + 1) {
          return jsonResp({ ok: false, error: 'Invalid submission sequence' }, 403);
        }
        if (inputs < Number(s.total_inputs) || frames < Number(s.total_frames)) {
          return jsonResp({ ok: false, error: 'Non-monotonic gameplay counters' }, 403);
        }

        const parsedScores = [];
        for (let i = 0; i < 10; i++) {
          const sc = parseStrictInt(body.scores[i]);
          if (sc === null || sc < 0 || sc > limits.maxStageScore) {
            return jsonResp({ ok: false, error: `Stage ${i} score out of valid bounds` }, 400);
          }
          parsedScores.push(sc);
        }

        const prevChain = String(s.chain_hash);
        const powHash = await sha256Hex(`pow|${s.session_id}|${prevChain}|${powNonce}`);
        if (!powHash.startsWith(POW_HEX_PREFIX)) {
          return jsonResp({ ok: false, error: 'Invalid proof-of-work' }, 403);
        }

        const canonical = `stg|${s.session_id}|${prevChain}|${seq}|${name}|${parsedScores.join(',')}|${inputs}|${frames}|${powNonce}`;
        const expectedSig = await hmacSha256Hex(String(s.session_key), canonical);
        if (!timingSafeEqual(sig, expectedSig)) {
          return jsonResp({ ok: false, error: 'Invalid stage submission signature' }, 403);
        }

        const elapsedMs = nowMs - Number(s.started_at);
        if (elapsedMs < limits.minPlayMs) {
          return jsonResp({ ok: false, error: 'Play duration too short' }, 403);
        }
        if (inputs < limits.minInputs || frames < limits.minFrames) {
          return jsonResp({ ok: false, error: 'Insufficient gameplay activity' }, 403);
        }

        const newChain = await sha256Hex(`ch|${prevChain}|${sig}`);
        const consume = await env.DB.prepare(
          `UPDATE play_sessions
             SET stages_submitted = 1, seq = ?, chain_hash = ?,
                 total_inputs = ?, total_frames = ?, last_beat_at = ?
           WHERE session_id = ? AND stages_submitted = 0 AND seq = ?`
        )
          .bind(seq, newChain, inputs, frames, nowMs, s.session_id, Number(s.seq))
          .run();

        if (!consume.meta || consume.meta.changes !== 1) {
          return jsonResp({ ok: false, error: 'Stage submission replay rejected' }, 409);
        }

        const now = utcNow();
        const stages = [];
        for (let idx = 0; idx < 10; idx++) {
          const board = `pmt4_stg_${idx}`;
          const current = await readBoardRows(env.DB, board);
          const { rows, changed } = applyInsert(current, 10, name, parsedScores[idx], idx, now);
          if (changed) {
            await writeBoardRows(env.DB, board, rows, now);
          }
          stages.push(rows);
        }
        return jsonResp({ ok: true, board: 'pmt4_stg', stages, seq, chainHash: newChain });
      }

      // --- 5. Reset Rankings ---
      if (request.method === 'POST' && path === '/api/rankings/reset') {
        if (!allowReset && !adminToken) {
          return jsonResp({ ok: false, error: 'Ranking reset is disabled on this deployment' }, 403);
        }
        if (adminToken) {
          const provided = request.headers.get('X-Admin-Token') || '';
          if (!timingSafeEqual(provided, adminToken)) {
            return jsonResp({ ok: false, error: 'Invalid admin token' }, 403);
          }
        } else {
          const originErr = verifyBrowserOrigin(request, url);
          if (originErr) return jsonResp({ ok: false, error: originErr }, 403);
        }
        const now = utcNow();
        for (const board of Object.keys(BOARD_MAX_LEN)) {
          await writeBoardRows(env.DB, board, defaultBoardRows(board), now);
        }
        const rankings = await getAllRankings(env.DB);
        return jsonResp({ ok: true, rankings });
      }

      return jsonResp({ ok: false, error: 'Not found' }, 404);
    } catch (err) {
      return jsonResp({ ok: false, error: err?.message || 'Internal Server Error' }, 500);
    }
  },
};
