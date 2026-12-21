import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? cssFiles(path) : path.endsWith(".css") ? [path] : [];
  });
}

// An unclosed block swallows every later rule and the build does not notice.
describe("css files", () => {
  for (const file of cssFiles("app")) {
    it(`${file.replaceAll("\\", "/")} has balanced braces`, () => {
      const css = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/"(?:[^"\\n]|\.)*"|'(?:[^'\\n]|\.)*'/g, "");
      let depth = 0;
      for (const ch of css) {
        if (ch === "{") depth++;
        else if (ch === "}") expect(--depth).toBeGreaterThanOrEqual(0);
      }
      expect(depth).toBe(0);
    });
  }
});
