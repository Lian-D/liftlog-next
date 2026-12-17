// Lets `node --test` run the TypeScript sources directly (Node 24 strips the types):
// resolves the "@/..." alias and extensionless imports, and stubs "server-only".
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT = ["", ".ts", ".tsx", "/index.ts"];

function find(base) {
  for (const e of EXT) {
    const p = base + e;
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return pathToFileURL(p).href;
  }
  return null;
}

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (spec.startsWith("@/")) {
      const url = find(path.join(ROOT, spec.slice(2)));
      if (url) return { url, shortCircuit: true };
    }
    if ((spec.startsWith("./") || spec.startsWith("../")) && ctx.parentURL?.startsWith("file:")) {
      const url = find(path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec));
      if (url) return { url, shortCircuit: true };
    }
    try {
      return next(spec, ctx);
    } catch (err) {
      // Packages like next export "next/server" as a plain file: next/server.js.
      if (err?.code === "ERR_MODULE_NOT_FOUND" && !spec.startsWith(".") && !spec.endsWith(".js")) return next(spec + ".js", ctx);
      throw err;
    }
  },
});
