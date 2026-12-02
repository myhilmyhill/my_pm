-- Cloudflare D1 schema for Petit MIRRY Collection Rankings & Anti-Spoofing Sessions
CREATE TABLE IF NOT EXISTS rankings (
  board TEXT NOT NULL,
  rank_pos INTEGER NOT NULL,
  name TEXT NOT NULL,
  score INTEGER NOT NULL,
  stage INTEGER NOT NULL,
  ver INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (board, rank_pos)
);

CREATE INDEX IF NOT EXISTS idx_rankings_board ON rankings(board, rank_pos);

CREATE TABLE IF NOT EXISTS play_sessions (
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
);

CREATE INDEX IF NOT EXISTS idx_play_sessions_expires ON play_sessions(expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
