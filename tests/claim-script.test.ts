import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

function runClaim(marker: string, ...flags: string[]) {
  return spawnSync(process.execPath, [
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    "scripts/claim-data.mjs", "--user-id", "fixture", ...flags,
  ], {
    encoding: "utf8",
    env: { ...process.env, NEON_BRANCH: marker, DATABASE_URL_UNPOOLED: "" },
  });
}

it.each([
  ["production", []],
  ["", ["--i-know-this-is-the-real-data"]],
  ["t07-production", ["--i-know-this-is-the-real-data"]],
])("refuses an unconfirmed or invalid branch marker (%s) before connecting", (marker, flags) => {
  const result = runClaim(marker, ...flags);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Claim blocked");
});

it("requires a direct URL even when the production marker and flag agree", () => {
  const result = runClaim("production", "--i-know-this-is-the-real-data");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("DATABASE_URL_UNPOOLED must be a direct Postgres URL");
});

it("rejects giving both an email and a user id", () => {
  const result = runClaim("dev", "--email", "fixture@example.invalid");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("Specify exactly one");
});
