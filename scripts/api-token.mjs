#!/usr/bin/env node
/**
 * API tokens for other services, such as lduan-platform reading GET /api/summary.
 * A token belongs to one account and has one scope (read: the summary only). Only its
 * SHA-256 is stored, so it's shown once.
 *
 *   docker compose exec web node scripts/api-token.mjs create <username> <name> [--scope read] [--out FILE]
 *   docker compose exec web node scripts/api-token.mjs list <username>
 *   docker compose exec web node scripts/api-token.mjs revoke <username> <token id>
 *
 * --out writes the token to FILE (mode 600) instead of printing it.
 * Same format as lib/server/tokens.ts.
 */
import Database from "better-sqlite3";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  argv.splice(i, 2);
  return v;
};
const scope = opt("--scope") ?? "read";
const out = opt("--out");
const [cmd, username, arg] = argv;
const usage = () => {
  console.error("Usage: node scripts/api-token.mjs create <username> <name> [--scope read|write] [--out FILE] | list <username> | revoke <username> <id>");
  process.exit(1);
};
if (!cmd || !username) usage();

const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "data", "liftlog.db");
const db = new Database(DB_PATH);
const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'api_tokens'").get();
if (!hasTable) {
  console.error("The database has no api_tokens table yet: start the new version of LiftLog once, then run this again.");
  process.exit(1);
}
const user = db.prepare("SELECT id, username FROM users WHERE username = ? COLLATE NOCASE").get(username);
if (!user) {
  console.error(`No account called "${username}".`);
  process.exit(1);
}

if (cmd === "create") {
  if (!arg) usage();
  if (scope !== "read" && scope !== "write") usage();
  const token = "llt_" + randomBytes(32).toString("base64url");
  const id = randomUUID();
  db.prepare("INSERT INTO api_tokens (id, user_id, name, scope, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
    id, user.id, arg.trim().slice(0, 60), scope, createHash("sha256").update(token).digest("hex"), Date.now()
  );
  if (out) {
    fs.writeFileSync(out, token + "\n", { mode: 0o600 });
    console.log(`Token ${id} (${scope}) for ${user.username} written to ${out}.`);
  } else {
    console.log(`Token ${id} (${scope}) for ${user.username}. It isn't shown again:\n${token}`);
  }
} else if (cmd === "list") {
  const rows = db.prepare("SELECT id, name, scope, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY created_at").all(user.id);
  if (!rows.length) console.log(`${user.username} has no API tokens.`);
  for (const r of rows)
    console.log(`${r.id}  ${r.scope.padEnd(5)}  ${r.name}  made ${new Date(r.created_at).toISOString().slice(0, 10)}  last used ${r.last_used_at ? new Date(r.last_used_at).toISOString() : "never"}`);
} else if (cmd === "revoke") {
  if (!arg) usage();
  const n = db.prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?").run(arg, user.id).changes;
  console.log(n ? "Revoked." : "No such token for that account.");
} else usage();
