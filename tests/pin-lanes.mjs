// The tests use a fixed lane table: the real one changes every day and must not block a publication.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    return found.url.endsWith("/src/lanes.mjs") ? { ...found, url: new URL("./fixtures/lanes.mjs", import.meta.url).href } : found;
  },
});
