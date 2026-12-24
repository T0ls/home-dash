// Lets `node --test` load the app's TypeScript: resolves "@/x" to src/x.ts and extensionless package subpaths.
import { register } from "node:module";

register(import.meta.url);

const src = new URL("../src/", import.meta.url);

export async function resolve(spec, ctx, next) {
  const candidates = spec.startsWith("@/")
    ? [".ts", ".tsx", "/index.ts"].map((ext) => new URL(spec.slice(2), src).href + ext)
    : [spec, `${spec}.js`];
  for (const c of candidates.slice(0, -1)) {
    try {
      return await next(c, ctx);
    } catch {}
  }
  return next(candidates.at(-1), ctx);
}
