import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

// A throwaway database, set before anything opens it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liftlog-test-"));
process.env.DB_PATH = path.join(dir, "test.db");

const { createUser, startAuthSession, SESSION_COOKIE } = await import("../lib/server/auth");
const { createApiToken, listApiTokens, revokeApiToken, userForApiToken } = await import("../lib/server/tokens");
const { startSession, saveSession, finishSession } = await import("../lib/server/repo");
const summary = await import("../app/api/summary/route");
const sessions = await import("../app/api/sessions/route");
const bootstrap = await import("../app/api/bootstrap/route");

let lian: { id: string }, other: { id: string };
let readToken = "", writeToken = "", otherToken = "";

before(async () => {
  lian = await createUser("lian", "password-lian", true);
  other = await createUser("someone", "password-someone", false);
  readToken = createApiToken(lian.id, "lduan-platform", "read").token;
  writeToken = createApiToken(lian.id, "sordin", "write").token;
  otherToken = createApiToken(other.id, "theirs", "read").token;
  // One finished workout for the other account only.
  const s = startSession(other.id, null, "Their workout");
  saveSession(other.id, s.id, { exercises: [{ exerciseId: "barbell-bench-press", sets: [{ reps: 5, weightKg: 60, done: true }] }] } as never);
  finishSession(other.id, s.id);
});

const req = (url: string, token?: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(new URL(url, "http://liftlog.test"), {
    method: init.method,
    body: init.body,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
  });

test("a read token gets its own account's summary, and only that", async () => {
  const r = await summary.GET(req("/api/summary", readToken));
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.metrics.workoutsThisWeek, 0, "the other account's workout isn't counted");
  assert.equal(body.metrics.lastWorkoutDate, null);
  const theirs = await (await summary.GET(req("/api/summary?user=lian", otherToken))).json();
  assert.equal(theirs.metrics.lastWorkoutDate !== null, true, "their token sees their own workout; no parameter changes whose");
});

test("no token, a wrong token, a write token or a cookie can't read the summary", async () => {
  assert.equal((await summary.GET(req("/api/summary"))).status, 401);
  assert.equal((await summary.GET(req("/api/summary", "llt_" + "x".repeat(43)))).status, 401);
  assert.equal((await summary.GET(req("/api/summary", writeToken))).status, 401);
  const cookie = startAuthSession(lian.id);
  assert.equal((await summary.GET(req("/api/summary", undefined, { headers: { cookie: `${SESSION_COOKIE}=${cookie}` } }))).status, 401);
});

test("a token can't use any cookie route: no reads, no writes", async () => {
  assert.equal((await bootstrap.GET(req("/api/bootstrap", readToken))).status, 403);
  assert.equal((await bootstrap.GET(req("/api/bootstrap", writeToken))).status, 403);
  const post = req("/api/sessions", readToken, { method: "POST", body: JSON.stringify({ name: "x" }), headers: { "content-type": "application/json" } });
  assert.equal((await sessions.POST(post)).status, 401, "a read token can't write");
  assert.equal((await sessions.POST(req("/api/sessions", writeToken, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }))).status, 400, "a write token can't start a live workout");
});

test("tokens are stored hashed, can be listed and revoked", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const raw = new DatabaseSync(process.env.DB_PATH!, { readOnly: true });
  const rows = raw.prepare("SELECT token_hash FROM api_tokens").all() as { token_hash: string }[];
  assert.ok(rows.every((r) => !r.token_hash.includes("llt_") && r.token_hash.length === 64));
  assert.ok(!rows.some((r) => r.token_hash === readToken));
  const mine = listApiTokens(lian.id);
  assert.deepEqual(mine.map((t) => t.scope).sort(), ["read", "write"]);
  assert.ok(userForApiToken(readToken, "read"));
  const id = mine.find((t) => t.scope === "read")!.id;
  assert.equal(revokeApiToken(other.id, id), false, "another account can't revoke it");
  assert.equal(revokeApiToken(lian.id, id), true);
  assert.equal(userForApiToken(readToken, "read"), null);
});
