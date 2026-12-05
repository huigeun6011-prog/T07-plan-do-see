import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const local = (name) => fileURLToPath(new URL(name, import.meta.url));
const fixtureDirectory = resolve(process.argv[2] ?? local("../../tests/private-fixtures/boss-timer"));
const port = Number(process.argv[3] ?? 10595);

const calibration = execFileSync("python", [local("calibrate.py"), fixtureDirectory], { encoding: "utf8" });
const routes = new Map([
  ["/", ["text/html; charset=utf-8", readFileSync(local("index.html"))]],
  ["/page.js", ["text/javascript; charset=utf-8", readFileSync(local("page.js"))]],
  ["/boss-timer.js", ["text/javascript; charset=utf-8", stripTypeScriptTypes(readFileSync(local("boss-timer.ts"), "utf8"))]],
  ["/calibration.json", ["application/json; charset=utf-8", calibration]],
]);

createServer((request, response) => {
  const route = routes.get(request.url);
  if (!route || request.method !== "GET") {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": route[0],
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; media-src blob:; connect-src 'self'; frame-ancestors 'none'",
  }).end(route[1]);
}).listen(port, "127.0.0.1", function () {
  console.log("http://127.0.0.1:" + this.address().port + "/");
});
