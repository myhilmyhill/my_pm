// Cloudflare Worker — Static Assets (public/) + D1 Persistent Ranking API
// 100% API-compatible with local server.py

const BOARD_MAX_LEN = {
  pm2: 40,
  pm3_mod1: 50,
  pm3_mod2: 50,
  pmt4_total: 100,
};
for (let i = 0; i < 10; i++) BOARD_MAX_LEN[`pmt4_stg_${i}`] = 10;

const VALID_TOTAL_BOARDS = new Set(['pm2', 'pm3_mod1', 'pm3_mod2', 'pmt4_total']);

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function sanitizeName(raw) {
  const s = String(raw ?? '')
    .replace(/[\x00-\x1f\x7f/]/g, '')
    .trim()
    .slice(0, 16);
  return s || 'PLAYER';
}

function clampInt(raw, lo, hi, defVal = 0) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (Number.isNaN(n)) return defVal;
  return Math.max(lo, Math.min(hi, n));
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
    await db
      .prepare(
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
      )
      .run();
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

function jsonResp(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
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
          if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
          return new Response(obj.body, { status: 200, headers });
        }
      }
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response('JAR not found. Upload the .jar file to the R2 bucket.', { status: 404 });
    }

    if (!path.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    if (!env.DB) {
      return jsonResp({ ok: false, error: 'D1 database binding "DB" is not configured' }, 503);
    }

    try {
      await ensureInitialized(env.DB);
      const allowReset = String(env.ALLOW_RESET || 'false').toLowerCase() === 'true';
      const adminToken = env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN) : '';

      if (request.method === 'GET' && path === '/api/health') {
        return jsonResp({
          ok: true,
          mode: 'server',
          platform: 'cloudflare-d1',
          resetAllowed: allowReset && !adminToken,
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

      if (request.method === 'POST' && path === '/api/rankings/submit') {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== 'object') {
          return jsonResp({ ok: false, error: 'Invalid JSON' }, 400);
        }
        const board = String(body.board || '');
        if (!VALID_TOTAL_BOARDS.has(board)) {
          return jsonResp({ ok: false, error: `Invalid board: ${board}` }, 400);
        }
        const name = sanitizeName(body.name);
        const score = clampInt(body.score, 0, 99_999_999, 0);
        const stage = clampInt(body.stage, 0, 99, 0);
        const now = utcNow();

        const current = await readBoardRows(env.DB, board);
        const { rank, rows, changed } = applyInsert(current, BOARD_MAX_LEN[board], name, score, stage, now);
        if (changed) {
          await writeBoardRows(env.DB, board, rows, now);
        }
        return jsonResp({ ok: true, board, rank, entries: rows });
      }

      if (request.method === 'POST' && path === '/api/rankings/submit-stages') {
        const body = await request.json().catch(() => null);
        if (!body || !Array.isArray(body.scores)) {
          return jsonResp({ ok: false, error: 'scores must be an array' }, 400);
        }
        const name = sanitizeName(body.name);
        const now = utcNow();
        const stages = [];
        for (let s = 0; s < 10; s++) {
          const board = `pmt4_stg_${s}`;
          const sc = clampInt(body.scores[s], 0, 99_999_999, 0);
          const current = await readBoardRows(env.DB, board);
          const { rows, changed } = applyInsert(current, 10, name, sc, s, now);
          if (changed) {
            await writeBoardRows(env.DB, board, rows, now);
          }
          stages.push(rows);
        }
        return jsonResp({ ok: true, board: 'pmt4_stg', stages });
      }

      if (request.method === 'POST' && path === '/api/rankings/reset') {
        if (!allowReset && !adminToken) {
          return jsonResp({ ok: false, error: 'Ranking reset is disabled on this deployment' }, 403);
        }
        if (adminToken) {
          const provided = request.headers.get('X-Admin-Token') || '';
          if (provided !== adminToken) {
            return jsonResp({ ok: false, error: 'Invalid admin token' }, 403);
          }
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
