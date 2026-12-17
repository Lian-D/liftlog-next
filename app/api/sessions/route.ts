import type { NextRequest } from "next/server";
import { findExercise, getRoutine, getSession, logPastSession, repeatSession, startSession } from "@/lib/server/repo";
import { json, notFound, readJson, withWriter } from "@/lib/server/http";
import { BadRequest, clientRef, int, obj, pastTime, sessionExercises, str } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/sessions { routineId?, fromSessionId?, name?, at?, pastMin? } → starts a
 * workout, from a routine, as a repeat of a past workout, or empty. With `at` (a past
 * start time) and `pastMin` (its length) it's a workout logged afterwards. If one is
 * already in progress, that one is returned instead.
 *
 * With a write token it only logs a finished workout afterwards, in one call:
 * { at, pastMin, name?, notes?, exercises: [{ exercise (id or exact name), sets: [{ reps, weightKg }] }], client_ref? }.
 * A workout in progress is left alone. With a client_ref saved before: 200, that workout, duplicate: true.
 */
const TOKEN_FIELDS = new Set(["at", "pastMin", "name", "notes", "exercises", "client_ref"]);

export async function POST(req: NextRequest) {
  return withWriter(req, async (me, viaToken) => {
    const b = obj(await readJson(req));
    if (viaToken) {
      const extra = Object.keys(b).filter((k) => !TOKEN_FIELDS.has(k));
      if (extra.length) throw new BadRequest(`A token can only log a finished workout; not allowed: ${extra.join(", ")}`);
      if (b.at == null) throw new BadRequest("A token can only log a workout afterwards: give at and pastMin");
      if (!Array.isArray(b.exercises) || !b.exercises.length) throw new BadRequest("Give the exercises and sets; an empty workout isn't saved");
      const named = b.exercises.map((raw) => {
        const e = obj(raw, "exercise");
        const name = str(e.exercise ?? e.exerciseId, "Exercise", 80);
        const id = findExercise(me.id, name);
        if (!id) throw new BadRequest(`Unknown exercise: ${name}. Use its exact LiftLog name.`);
        if (!Array.isArray(e.sets) || !e.sets.length) throw new BadRequest(`Give the sets for ${name}`);
        return { exerciseId: id, sets: e.sets };
      });
      const r = logPastSession(
        me.id,
        {
          name: (b.name != null ? str(b.name, "Name", 60) : "") || "Workout",
          at: pastTime(b.at, "Start time"),
          min: int(b.pastMin ?? 60, "Length", 1, 600),
          notes: b.notes == null ? "" : str(b.notes, "Notes", 2000),
          exercises: sessionExercises(named),
        },
        clientRef(b.client_ref)
      );
      return json({ ...r.session, duplicate: r.duplicate }, r.duplicate ? 200 : 201);
    }
    const when = b.at != null ? { at: pastTime(b.at, "Start time"), min: int(b.pastMin ?? 60, "Length", 1, 600) } : undefined;
    if (b.fromSessionId != null) {
      const past = getSession(me.id, str(b.fromSessionId, "fromSessionId", 64));
      if (!past) return notFound("Workout not found");
      return json(repeatSession(me.id, past, when), 201);
    }
    let routine = null;
    if (b.routineId != null) {
      routine = getRoutine(me.id, str(b.routineId, "routineId", 64));
      if (!routine) return notFound("Routine not found");
    }
    const name = b.name != null ? str(b.name, "Name", 60) : undefined;
    return json(startSession(me.id, routine, name || undefined, when), 201);
  });
}
