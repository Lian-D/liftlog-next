import type { NextRequest } from "next/server";
import { buildCatalog } from "@/lib/catalog";
import { summarize } from "@/lib/summary";
import { pacificDate } from "@/lib/time";
import { json, withToken } from "@/lib/server/http";
import { history, listActivities, listCustomExercises, listSessionSummaries } from "@/lib/server/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/summary → this week's numbers for the token's own account (workouts, sports, days
 * since the last workout, new PRs, sets per muscle), as { asOf, headline, metrics }.
 * Auth: Authorization: Bearer <token with scope read> (scripts/api-token.mjs). No cookie, no
 * account parameter: a token only ever sees the account it belongs to.
 */
export async function GET(req: NextRequest) {
  return withToken(req, "read", (me) =>
    json(
      summarize({
        history: history(me.id),
        sessions: listSessionSummaries(me.id),
        activities: listActivities(me.id),
        catalog: buildCatalog(listCustomExercises(me.id)),
        today: pacificDate(),
      })
    )
  );
}
