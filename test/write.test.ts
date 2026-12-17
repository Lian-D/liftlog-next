import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

// A throwaway database, set before anything opens it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liftlog-write-"));
process.env.DB_PATH = path.join(dir, "test.db");

const { createUser, startAuthSession, SESSION_COOKIE } = await import("../lib/server/auth");
const { createApiToken } = await import("../lib/server/tokens");
const { startSession, getActiveSession } = await import("../lib/server/repo");
const { db } = await import("../lib/server/db");
const activities = await import("../app/api/activities/route");
const bodyweight = await import("../app/api/bodyweight/[date]/route");
const sessions = await import("../app/api/sessions/route");
const sessionById = await import("../app/api/sessions/[id]/route");
const exportRoute = await import("../app/api/export/route");
const adminUsers = await import("../app/api/admin/users/route");
const settings = await import("../app/api/settings/route");
const bootstrap = await import("../app/api/bootstrap/route");

let lian: { id: string }, other: { id: string };
let write = "", read = "", otherWrite = "";

before(async () => {
  lian = await createUser("lian", "password-lian", true);
  other = await createUser("someone", "password-someone", false);
  write = createApiToken(lian.id, "sordin", "write").token;
  read = createApiToken(lian.id, "lduan-platform", "read").token;
  otherWrite = createApiToken(other.id, "theirs", "write").token;
});

const J = { "content-type": "application/json" };
const req = (url: string, token: string | undefined, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(url, "http://liftlog.test"), {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : J), ...headers },
  });
const count = (table: string, uid: string) => (db().prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id = ?`).get(uid) as { n: number }).n;
const at = Date.now() - 3 * 3600_000;
const run = { sport: "running", startedAt: at, durationSec: 1800, distanceKm: 5, client_ref: "sordin:run-0001" };

test("log-activity: a write token saves to its own account; the same client_ref saves once", async () => {
  const a = await activities.POST(req("/api/activities", write, "POST", run));
  assert.equal(a.status, 201);
  const first = await a.json();
  assert.equal(first.duplicate, false);
  const b = await activities.POST(req("/api/activities", write, "POST", run));
  assert.equal(b.status, 200);
  const again = await b.json();
  assert.equal(again.duplicate, true);
  assert.equal(again.id, first.id);
  assert.equal(count("activities", lian.id), 1);
  assert.equal(count("activities", other.id), 0);
  // Two retries at the same moment still save one.
  await Promise.all([1, 2, 3].map(() => activities.POST(req("/api/activities", write, "POST", { ...run, client_ref: "sordin:run-0002" }))));
  assert.equal(count("activities", lian.id), 2);
});

test("client_ref is per account: another account's token with the same ref saves its own", async () => {
  const r = await activities.POST(req("/api/activities", otherWrite, "POST", run));
  assert.equal(r.status, 201);
  assert.equal(count("activities", other.id), 1);
  assert.equal(count("activities", lian.id), 2, "Lian's are untouched");
});

test("bodyweight: a write token sets one day and reads nothing back but that day", async () => {
  const r = await bodyweight.PUT(req("/api/bodyweight/2026-12-16", write, "PUT", { kg: 70.5 }), { params: Promise.resolve({ date: "2026-12-16" }) });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { date: "2026-12-16", kg: 70.5, note: "", saved: true });
  await bodyweight.PUT(req("/api/bodyweight/2026-12-16", write, "PUT", { kg: 70.5 }), { params: Promise.resolve({ date: "2026-12-16" }) });
  assert.equal(count("body_weights", lian.id), 1, "one value per date");
  assert.equal(count("body_weights", other.id), 0);
});

test("log-workout: finished in one call, exercises by exact name, a live workout untouched, retried once", async () => {
  const live = startSession(lian.id, null, "In progress");
  const body = {
    at, pastMin: 45, name: "Push", client_ref: "sordin:wk-0001",
    exercises: [{ exercise: "barbell bench press", sets: [{ reps: 5, weightKg: 60 }, { reps: 5, weightKg: 60 }] }],
  };
  const r = await sessions.POST(req("/api/sessions", write, "POST", body));
  assert.equal(r.status, 201);
  const s = await r.json();
  assert.notEqual(s.id, live.id, "not the workout in progress");
  assert.equal(s.finishedAt, at + 45 * 60_000);
  assert.equal(s.exercises[0].exerciseId, "bench-press");
  assert.ok(s.exercises[0].sets.every((x: { done: boolean }) => x.done));
  assert.equal(getActiveSession(lian.id)!.id, live.id, "the live one is still in progress");
  const again = await sessions.POST(req("/api/sessions", write, "POST", body));
  assert.equal(again.status, 200);
  assert.equal((await again.json()).id, s.id);
  assert.equal(count("sessions", lian.id), 2);
  const bad = (b: object) => sessions.POST(req("/api/sessions", write, "POST", { at, pastMin: 30, ...b }));
  assert.equal((await bad({ exercises: [{ exercise: "bench", sets: [{ reps: 5 }] }] })).status, 400, "no near matches");
  assert.equal((await bad({ exercises: [] })).status, 400, "no empty workouts");
  assert.equal((await bad({ routineId: "x", exercises: body.exercises })).status, 400, "only the logging fields");
  assert.equal((await sessions.POST(req("/api/sessions", write, "POST", { name: "now" }))).status, 400, "no live workouts");
});

test("a write token gets 403 on admin, export, delete, settings and other cookie routes; no token or a read token gets 401", async () => {
  const sid = (db().prepare("SELECT id FROM sessions WHERE user_id = ? LIMIT 1").get(other.id) as { id: string } | undefined)?.id ?? "x";
  const ctx = { params: Promise.resolve({ id: sid }) };
  assert.equal((await adminUsers.GET(req("/api/admin/users", write))).status, 403);
  assert.equal((await exportRoute.GET(req("/api/export", write))).status, 403);
  assert.equal((await sessionById.DELETE(req(`/api/sessions/${sid}`, write, "DELETE"), ctx)).status, 403);
  assert.equal((await sessionById.GET(req(`/api/sessions/${sid}`, write), ctx)).status, 403);
  assert.equal((await activities.GET(req("/api/activities", write))).status, 403, "can't read activities back");
  assert.equal((await bootstrap.GET(req("/api/bootstrap", write))).status, 403);
  assert.equal((await settings.PUT(req("/api/settings", write, "PUT", { unit: "lb" }))).status, 403);
  assert.equal((await activities.POST(req("/api/activities", undefined, "POST", run))).status, 401);
  assert.equal((await activities.POST(req("/api/activities", read, "POST", run))).status, 401);
  assert.equal((await activities.POST(req("/api/activities", "llt_" + "x".repeat(43), "POST", run))).status, 401);
});

test("the cookie still works on the logging routes, without a client_ref", async () => {
  const cookie = startAuthSession(lian.id);
  const r = await activities.POST(req("/api/activities", undefined, "POST", { sport: "hiking", startedAt: at, durationSec: 3600 }, { cookie: `${SESSION_COOKIE}=${cookie}` }));
  assert.equal(r.status, 201);
  const live = await sessions.POST(req("/api/sessions", undefined, "POST", {}, { cookie: `${SESSION_COOKIE}=${cookie}` }));
  assert.equal(live.status, 201);
  assert.equal((await live.json()).name, "In progress", "a cookie still gets the workout in progress back");
});
