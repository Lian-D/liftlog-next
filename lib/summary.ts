import type { Catalog } from "./catalog";
import { e1rm, muscleSets } from "./stats";
import { addDays, daysBetween, dateToUtcNoon } from "./time";
import type { Activity, HistoryRow, SessionSummary } from "./types";

/** The shape every app's summary uses (lduan-platform phase 4). */
export type Summary = {
  asOf: string;
  headline: string;
  metrics: {
    workoutsThisWeek: number;
    activitiesThisWeek: number;
    lastWorkoutDate: string | null;
    daysSinceLastWorkout: number | null;
    newPrsThisWeek: { exercise: string; e1rmKg: number }[];
    setsPerMuscleThisWeek: Record<string, number>;
    weekStarts: string;
  };
};

/** Monday-based, like the Train tab's "This week". */
const mondayOf = (d: string) => addDays(d, -((new Date(dateToUtcNoon(d)).getUTCDay() + 6) % 7));

/**
 * This week's numbers for one account: workouts, sports, days since the last workout,
 * new personal bests (the same test as the end-of-workout card: best estimated 1RM in a
 * workout above everything before it) and sets per muscle. Read only, pure.
 * `history` is the account's finished sets oldest first; `sessions` its finished workouts.
 */
export function summarize(input: {
  history: HistoryRow[];
  sessions: Pick<SessionSummary, "id" | "date">[];
  activities: Pick<Activity, "date">[];
  catalog: Catalog;
  today: string;
  now?: Date;
}): Summary {
  const { history, sessions, activities, catalog, today } = input;
  const monday = mondayOf(today);
  const week = sessions.filter((s) => s.date >= monday && s.date <= today);
  const last = sessions.map((s) => s.date).filter((d) => d <= today).sort().pop() ?? null;

  // Personal bests: walk the history in order, one workout at a time.
  const best = new Map<string, number>();
  const prs = new Map<string, number>();
  let i = 0;
  while (i < history.length) {
    const sid = history[i][0];
    const date = history[i][1];
    const inWorkout = new Map<string, number>();
    for (; i < history.length && history[i][0] === sid; i++) {
      const [, , ex, reps, kg] = history[i];
      if (catalog.get(ex).measure !== "weight") continue;
      inWorkout.set(ex, Math.max(inWorkout.get(ex) ?? 0, e1rm(kg, reps)));
    }
    for (const [ex, v] of inWorkout) {
      const before = best.get(ex) ?? 0;
      if (date >= monday && date <= today && v > 0 && before > 0 && v > before + 0.01) prs.set(ex, Math.max(prs.get(ex) ?? 0, v));
      best.set(ex, Math.max(before, v));
    }
  }

  const counts = new Map<string, number>();
  for (const [, date, ex] of history) if (date >= monday && date <= today) counts.set(ex, (counts.get(ex) ?? 0) + 1);
  const muscles = muscleSets([...counts].map(([exerciseId, sets]) => ({ exerciseId, sets })), catalog);
  const setsPerMuscle = Object.fromEntries(
    Object.entries(muscles)
      .filter(([, v]) => (v ?? 0) > 0)
      .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
      .map(([k, v]) => [k, Math.round((v ?? 0) * 2) / 2])
  );

  const newPrs = [...prs].map(([ex, v]) => ({ exercise: catalog.get(ex).name, e1rmKg: Math.round(v * 10) / 10 }));
  const sports = activities.filter((a) => a.date >= monday && a.date <= today).length;
  const since = last ? daysBetween(last, today) : null;

  const bits = [`${week.length} workout${week.length === 1 ? "" : "s"} this week`];
  if (sports) bits.push(`${sports} sport${sports === 1 ? "" : "s"}`);
  if (since != null) bits.push(since === 0 ? "last one today" : `last one ${since} day${since === 1 ? "" : "s"} ago`);
  else bits.push("no workouts yet");
  if (newPrs.length) bits.push(`${newPrs.length} new PR${newPrs.length === 1 ? "" : "s"} (${newPrs.map((p) => p.exercise).join(", ")})`);

  return {
    asOf: (input.now ?? new Date()).toISOString(),
    headline: bits.join(", "),
    metrics: {
      workoutsThisWeek: week.length,
      activitiesThisWeek: sports,
      lastWorkoutDate: last,
      daysSinceLastWorkout: since,
      newPrsThisWeek: newPrs,
      setsPerMuscleThisWeek: setsPerMuscle,
      weekStarts: monday,
    },
  };
}
