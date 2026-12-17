import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { db } from "./db";
import type { Me } from "@/lib/types";

/**
 * API tokens for scripts and other services (lduan-platform). Each token belongs to one
 * account and has one scope; only its SHA-256 is stored, so a token is shown once, when it's made.
 *  - read: GET /api/summary only.
 *  - write: logging from Sordin through lduan-platform (phase 6): POST /api/activities,
 *    PUT /api/bodyweight/<date> and POST /api/sessions with `at` only (withWriter in http.ts).
 * Every other route answers 403 to a token, and a token never reaches another account's data.
 */
export type Scope = "read" | "write";
export type TokenInfo = { id: string; name: string; scope: Scope; createdAt: number; lastUsedAt: number | null };

const PREFIX = "llt_";
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function createApiToken(userId: string, name: string, scope: Scope): { token: string; info: TokenInfo } {
  if (scope !== "read" && scope !== "write") throw new Error("scope must be read or write");
  const clean = name.trim().slice(0, 60);
  if (!clean) throw new Error("give the token a name");
  const token = PREFIX + randomBytes(32).toString("base64url");
  const info: TokenInfo = { id: randomUUID(), name: clean, scope, createdAt: Date.now(), lastUsedAt: null };
  db()
    .prepare("INSERT INTO api_tokens (id, user_id, name, scope, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(info.id, userId, info.name, scope, sha256(token), info.createdAt);
  return { token, info };
}

/** The account a bearer token belongs to, if it has exactly this scope. */
export function userForApiToken(token: string | undefined, scope: Scope): Me | null {
  if (!token || !token.startsWith(PREFIX) || token.length < 40) return null;
  const row = db()
    .prepare("SELECT t.id AS tid, t.scope, u.id, u.username, u.is_admin FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?")
    .get(sha256(token)) as { tid: string; scope: Scope; id: string; username: string; is_admin: number } | undefined;
  if (!row || row.scope !== scope) return null;
  db().prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").run(Date.now(), row.tid);
  return { id: row.id, username: row.username, isAdmin: !!row.is_admin };
}

export function listApiTokens(userId: string): TokenInfo[] {
  return db()
    .prepare("SELECT id, name, scope, created_at AS createdAt, last_used_at AS lastUsedAt FROM api_tokens WHERE user_id = ? ORDER BY created_at")
    .all(userId) as TokenInfo[];
}

export function revokeApiToken(userId: string, id: string) {
  return db().prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
}
