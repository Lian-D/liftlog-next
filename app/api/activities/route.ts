import type { NextRequest } from "next/server";
import { listActivities, logActivity } from "@/lib/server/repo";
import { json, readJson, withUser, withWriter } from "@/lib/server/http";
import { activity, clientRef, obj } from "@/lib/server/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return withUser(req, (me) => json(listActivities(me.id)));
}

/**
 * POST /api/activities { sport, startedAt, durationSec, distanceKm?, data, notes, client_ref? } — log a
 * run, hike, game or round. Also takes a write token. With a client_ref saved before, answers 200
 * with that activity and duplicate: true instead of saving it again.
 */
export async function POST(req: NextRequest) {
  return withWriter(req, async (me) => {
    const body = obj(await readJson(req));
    const r = logActivity(me.id, activity(body), clientRef(body.client_ref));
    return json({ ...r.activity, duplicate: r.duplicate }, r.duplicate ? 200 : 201);
  });
}
