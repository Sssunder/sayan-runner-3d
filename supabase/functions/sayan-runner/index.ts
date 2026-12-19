// Sayan Runner 3D Supabase Edge Function "sayan-runner".
// Routes: GET /api/health, GET /api/leaderboard, POST /api/score.
// Deploy: npx supabase functions deploy sayan-runner --project-ref ngsonqwylcwcziwxurkc --no-verify-jwt

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const APP_ORIGINS = (
  Deno.env.get("APP_ORIGINS") ||
  "https://sssunder.github.io,http://127.0.0.1:8769,http://localhost:8769"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const AVATARS = [
  "🐱","🐈","🐈‍⬛","🦁","🐯","🦊","🐺","🐻","🐼",
  "🐨","🐰","🦄","🐲","🐾","⚡","🔥","👑",
];

const DEVICE_RE = /^[A-Za-z0-9_-]{16,64}$/;
const GHOST_RLE_RE = /^[0-5x;]*$/;

function db() {
  return createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false },
  });
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = origin && APP_ORIGINS.includes(origin) ? origin : APP_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, X-Runner-Device",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders(origin) },
  });
}

function err(code: string, status: number, origin: string | null = null) {
  return json({ ok: false, error: code }, status, origin);
}

const enc = new TextEncoder();
async function sha256hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function serverDailySeed(): number {
  const shifted = new Date(Date.now() + 3 * 3600 * 1000);
  return (
    shifted.getUTCFullYear() * 10000 +
    (shifted.getUTCMonth() + 1) * 100 +
    shifted.getUTCDate()
  );
}

function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, "").trim();
  const chars = [...cleaned];
  if (chars.length < 1 || chars.length > 14) return null;
  return chars.join("");
}

function isValidDailySeed(n: unknown): n is number {
  if (typeof n !== "number" || !Number.isInteger(n)) return false;
  return n >= 20240101 && n <= 20991231;
}

async function rateCheck(
  client: ReturnType<typeof db>,
  action: string,
  key: string,
  max: number,
  windowS: number,
): Promise<boolean> {
  const lkey = `${action}:${key}`;
  const now = new Date().toISOString();
  const { data } = await client
    .from("sayan_runner_limiter")
    .select("key,window_started_at,attempt_count")
    .eq("key", lkey)
    .limit(1);
  const row = data?.[0];
  if (!row) {
    await client
      .from("sayan_runner_limiter")
      .insert({ key: lkey, window_started_at: now, attempt_count: 1 });
    return true;
  }
  const age = (Date.now() - new Date(row.window_started_at).getTime()) / 1000;
  if (age > windowS) {
    await client
      .from("sayan_runner_limiter")
      .update({ window_started_at: now, attempt_count: 1 })
      .eq("key", lkey);
    return true;
  }
  if (row.attempt_count >= max) return false;
  await client
    .from("sayan_runner_limiter")
    .update({ attempt_count: row.attempt_count + 1 })
    .eq("key", lkey);
  return true;
}

type ScoreRow = {
  device_hash: string;
  mode: "all" | "daily";
  grade: number;
  daily_seed: number;
  player_name: string;
  avatar: string;
  score: number;
  max_pack: number;
  correct_gates: number;
  run_time: number;
  seed: number;
  ghost_rle: string;
};

async function upsertBest(
  client: ReturnType<typeof db>,
  row: ScoreRow,
): Promise<{ improved: boolean; bestScore: number }> {
  const now = new Date().toISOString();
  const { data } = await client
    .from("sayan_runner_scores")
    .select("id,score")
    .eq("device_hash", row.device_hash)
    .eq("mode", row.mode)
    .eq("grade", row.grade)
    .eq("daily_seed", row.daily_seed)
    .limit(1);
  const existing = data?.[0];
  if (existing && existing.score >= row.score) {
    await client
      .from("sayan_runner_scores")
      .update({
        player_name: row.player_name,
        avatar: row.avatar,
        updated_at: now,
      })
      .eq("id", existing.id);
    return { improved: false, bestScore: existing.score };
  }
  if (existing) {
    await client
      .from("sayan_runner_scores")
      .update({
        player_name: row.player_name,
        avatar: row.avatar,
        score: row.score,
        max_pack: row.max_pack,
        correct_gates: row.correct_gates,
        run_time: row.run_time,
        seed: row.seed,
        ghost_rle: row.ghost_rle,
        updated_at: now,
      })
      .eq("id", existing.id);
    return { improved: true, bestScore: row.score };
  }
  await client.from("sayan_runner_scores").insert({
    ...row,
    created_at: now,
    updated_at: now,
  });
  return { improved: true, bestScore: row.score };
}

async function handleLeaderboard(
  client: ReturnType<typeof db>,
  req: Request,
  url: URL,
  origin: string | null,
) {
  const modeRaw = url.searchParams.get("mode") || "all";
  const mode = modeRaw === "daily" ? "daily" : "all";
  const gradeRaw = url.searchParams.get("grade") || "all";
  const gradeFilter = ["1", "2", "3", "4"].includes(gradeRaw) ? Number(gradeRaw) : null;
  const seedRaw = Number(url.searchParams.get("seed") || 0);
  const dailySeed = mode === "daily"
    ? (isValidDailySeed(seedRaw) ? seedRaw : serverDailySeed())
    : 0;
  const limitRaw = Number(url.searchParams.get("limit") || 30);
  const limit = Math.max(1, Math.min(50, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 30));

  const rawDevice = req.headers.get("x-runner-device") || "";
  const myHash = DEVICE_RE.test(rawDevice) ? await sha256hex(rawDevice) : "";

  let q = client
    .from("sayan_runner_scores")
    .select(
      "id,device_hash,mode,grade,daily_seed,player_name,avatar,score,max_pack,correct_gates,run_time,seed,ghost_rle,updated_at",
    )
    .eq("mode", mode)
    .eq("daily_seed", dailySeed);
  if (gradeFilter !== null) q = q.eq("grade", gradeFilter);

  const { data, error } = await q
    .order("score", { ascending: false })
    .order("max_pack", { ascending: false })
    .order("updated_at", { ascending: true })
    .limit(limit);

  if (error) return err("db_error", 500, origin);

  const entries = (data || []).map((r) => ({
    id: r.id,
    name: r.player_name,
    avatar: r.avatar,
    grade: r.grade,
    mode: r.mode,
    dailySeed: r.daily_seed,
    seed: r.seed,
    score: r.score,
    maxPack: r.max_pack,
    correctGates: r.correct_gates,
    runTime: r.run_time,
    ghostRle: r.ghost_rle || "",
    isMe: Boolean(myHash && r.device_hash === myHash),
    updatedAt: r.updated_at,
  }));

  return json({ ok: true, mode, dailySeed, entries }, 200, origin);
}

async function handleScore(
  client: ReturnType<typeof db>,
  body: unknown,
  origin: string | null,
) {
  if (!body || typeof body !== "object") return err("invalid_input", 400, origin);
  const b = body as Record<string, unknown>;

  if (typeof b.deviceId !== "string" || !DEVICE_RE.test(b.deviceId)) {
    return err("invalid_device", 400, origin);
  }
  const playerName = cleanName(b.playerName);
  if (!playerName) return err("invalid_name", 400, origin);
  if (typeof b.avatar !== "string" || !AVATARS.includes(b.avatar)) {
    return err("invalid_avatar", 400, origin);
  }
  const mode = b.mode === "daily" ? "daily" : b.mode === "all" ? "all" : null;
  if (!mode) return err("invalid_mode", 400, origin);
  const grade = Number(b.grade);
  if (!Number.isInteger(grade) || grade < 1 || grade > 4) {
    return err("invalid_grade", 400, origin);
  }
  const dailySeed = mode === "daily" ? Number(b.dailySeed) : 0;
  if (mode === "daily" && !isValidDailySeed(dailySeed)) {
    return err("invalid_daily_seed", 400, origin);
  }
  const seed = Number(b.seed);
  if (!Number.isSafeInteger(seed) || seed <= 0) {
    return err("invalid_seed", 400, origin);
  }
  const score = Number(b.score);
  if (!Number.isInteger(score) || score < 1 || score > 5000000) {
    return err("invalid_score", 400, origin);
  }
  const maxPack = Number(b.maxPack);
  if (!Number.isInteger(maxPack) || maxPack < 1 || maxPack > 99) {
    return err("invalid_pack", 400, origin);
  }
  const correctGates = Number(b.correctGates);
  if (!Number.isInteger(correctGates) || correctGates < 0 || correctGates > 5000) {
    return err("invalid_gates", 400, origin);
  }
  const runTime = Number(b.runTime);
  if (!Number.isFinite(runTime) || runTime < 0.2 || runTime > 7200) {
    return err("invalid_runtime", 400, origin);
  }
  if (score > Math.max(3000, Math.ceil(runTime * 5000))) {
    return err("score_implausible", 400, origin);
  }
  const ghostRle = typeof b.ghostRle === "string" ? b.ghostRle : "";
  if (ghostRle.length > 1600 || !GHOST_RLE_RE.test(ghostRle)) {
    return err("invalid_ghost", 400, origin);
  }

  const deviceHash = await sha256hex(b.deviceId);
  if (!(await rateCheck(client, "score", deviceHash, 25, 600))) {
    return err("rate_limited", 429, origin);
  }

  const baseRow: ScoreRow = {
    device_hash: deviceHash,
    mode,
    grade,
    daily_seed: dailySeed,
    player_name: playerName,
    avatar: b.avatar,
    score,
    max_pack: maxPack,
    correct_gates: correctGates,
    run_time: Number(runTime.toFixed(1)),
    seed,
    ghost_rle: ghostRle,
  };

  const result = await upsertBest(client, baseRow);
  if (mode === "daily") {
    await upsertBest(client, { ...baseRow, mode: "all", daily_seed: 0 });
  }

  return json({ ok: true, improved: result.improved, bestScore: result.bestScore }, 200, origin);
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const url = new URL(req.url);
  const apiIdx = url.pathname.indexOf("/api/");
  const path = apiIdx >= 0 ? url.pathname.slice(apiIdx) : url.pathname;

  if (path === "/api/health" && req.method === "GET") {
    return json({ ok: true, service: "sayan-runner" }, 200, origin);
  }

  const client = db();

  if (path === "/api/leaderboard" && req.method === "GET") {
    return handleLeaderboard(client, req, url, origin);
  }
  if (path === "/api/score" && req.method === "POST") {
    let body: unknown = null;
    try {
      body = await req.json();
    } catch {
      return err("invalid_input", 400, origin);
    }
    return handleScore(client, body, origin);
  }

  return err("not_found", 404, origin);
});
