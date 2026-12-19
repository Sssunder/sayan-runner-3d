-- Sayan Runner 3D leaderboard schema for Supabase (Postgres + RLS).
-- Separate tables prefixed sayan_runner_ (no collision with Sayan Clicker).
-- Run once in Supabase SQL Editor.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS sayan_runner_scores (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_hash   text NOT NULL,
  mode          text NOT NULL CHECK (mode IN ('all', 'daily')),
  grade         smallint NOT NULL CHECK (grade BETWEEN 1 AND 4),
  daily_seed    integer NOT NULL DEFAULT 0,
  player_name   text NOT NULL,
  avatar        text NOT NULL DEFAULT '🐱',
  score         integer NOT NULL DEFAULT 0,
  max_pack      smallint NOT NULL DEFAULT 1,
  correct_gates integer NOT NULL DEFAULT 0,
  run_time      real NOT NULL DEFAULT 0,
  seed          integer NOT NULL DEFAULT 0,
  ghost_rle     text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (device_hash, mode, grade, daily_seed)
);

CREATE INDEX IF NOT EXISTS sayan_runner_scores_all_idx
  ON sayan_runner_scores (mode, grade, score DESC);

CREATE INDEX IF NOT EXISTS sayan_runner_scores_daily_idx
  ON sayan_runner_scores (mode, daily_seed, score DESC);

CREATE TABLE IF NOT EXISTS sayan_runner_limiter (
  key               text PRIMARY KEY,
  window_started_at timestamptz NOT NULL,
  attempt_count     integer NOT NULL DEFAULT 0
);

ALTER TABLE sayan_runner_scores  ENABLE ROW LEVEL SECURITY;
ALTER TABLE sayan_runner_limiter ENABLE ROW LEVEL SECURITY;
-- service_role bypasses RLS by default; anon key gets no direct table access.
