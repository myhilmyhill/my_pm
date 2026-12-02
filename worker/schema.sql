-- Cloudflare D1 schema for Petit MIRRY Collection Rankings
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
