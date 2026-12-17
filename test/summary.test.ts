import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog } from "../lib/catalog";
import { summarize } from "../lib/summary";
import type { HistoryRow } from "../lib/types";

const catalog = buildCatalog([]);
const bench = catalog.all.find((e) => e.measure === "weight" && /bench press/i.test(e.name))!;
const squat = catalog.all.find((e) => e.measure === "weight" && /squat/i.test(e.name) && e.id !== bench.id)!;
const TODAY = "2026-12-17"; // a Thursday; the week starts Monday 2026-12-14

test("this week's workouts, days since the last one, new PRs and sets per muscle", () => {
  const history: HistoryRow[] = [
    ["w1", "2026-12-08", bench.id, 5, 80],
    ["w1", "2026-12-08", squat.id, 5, 100],
    ["w2", "2026-12-14", bench.id, 5, 85], // beats 80x5: a PR this week
    ["w2", "2026-12-14", bench.id, 5, 82.5],
    ["w3", "2026-12-16", squat.id, 5, 95], // below 100x5: no PR
  ];
  const s = summarize({
    history,
    sessions: [{ id: "w1", date: "2026-12-08" }, { id: "w2", date: "2026-12-14" }, { id: "w3", date: "2026-12-16" }],
    activities: [{ date: "2026-12-15" }, { date: "2026-12-01" }],
    catalog,
    today: TODAY,
    now: new Date("2026-12-17T18:00:00Z"),
  });
  assert.equal(s.metrics.weekStarts, "2026-12-14");
  assert.equal(s.metrics.workoutsThisWeek, 2);
  assert.equal(s.metrics.activitiesThisWeek, 1);
  assert.equal(s.metrics.lastWorkoutDate, "2026-12-16");
  assert.equal(s.metrics.daysSinceLastWorkout, 1);
  assert.deepEqual(s.metrics.newPrsThisWeek.map((p) => p.exercise), [bench.name]);
  assert.equal(s.metrics.newPrsThisWeek[0].e1rmKg, Math.round(85 * (1 + 5 / 30) * 10) / 10);
  for (const m of bench.primary) assert.ok((s.metrics.setsPerMuscleThisWeek[m] ?? 0) >= 2, `${m} counted`);
  assert.equal(s.headline, `2 workouts this week, 1 sport, last one 1 day ago, 1 new PR (${bench.name})`);
});

test("a first lift isn't a PR, and an empty account says so", () => {
  const first = summarize({
    history: [["w1", "2026-12-15", bench.id, 5, 60]],
    sessions: [{ id: "w1", date: "2026-12-15" }],
    activities: [],
    catalog,
    today: TODAY,
  });
  assert.deepEqual(first.metrics.newPrsThisWeek, []);
  const none = summarize({ history: [], sessions: [], activities: [], catalog, today: TODAY });
  assert.equal(none.metrics.daysSinceLastWorkout, null);
  assert.equal(none.headline, "0 workouts this week, no workouts yet");
});
