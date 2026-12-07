import { posix } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const routes = import.meta.glob(
  ["../app/api/**/route.ts", "!../app/api/auth/**"],
  { eager: true, query: "?raw", import: "default" },
) as Record<string, string>;
const helperPath = "../app/api/_lib/handler";
const helpers = import.meta.glob("../app/api/_lib/handler.ts", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
const methods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const sources = import.meta.glob<string>(["../app/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}", "../lib/**/*.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"], {
  eager: true, query: "?raw", import: "default",
});

function hasServerDirective(node: ts.Node): boolean {
  if (ts.isSourceFile(node) || ts.isBlock(node)) {
    for (const statement of node.statements) {
      if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break;
      if (statement.expression.text === "use server") return true;
    }
  }
  return ts.forEachChild(node, (child) => hasServerDirective(child) || undefined) ?? false;
}

it("has no Server Action directives in app or lib", () => {
  const violations = Object.entries(sources).filter(([path, code]) =>
    hasServerDirective(ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true)),
  ).map(([path]) => path);
  expect(violations).toEqual([]);
});

function imports(file: ts.SourceFile, symbol: string, from: string) {
  return file.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
    const path = posix.join(posix.dirname(file.fileName), statement.moduleSpecifier.text);
    const bindings = statement.importClause?.namedBindings;
    return path === from && bindings && ts.isNamedImports(bindings) &&
      bindings.elements.some(({ name, propertyName }) => name.text === symbol && !propertyName);
  });
}

function firstInWork(body: ts.Block) {
  const first = body.statements[0];
  return first && ts.isTryStatement(first) ? first.tryBlock.statements[0] : first;
}

function awaitsOwner(first: ts.Statement | undefined, file: ts.SourceFile) {
  if (!first || !ts.isVariableStatement(first) || !imports(file, "requireOwner", "../app/auth/server")) return false;
  const [declaration] = first.declarationList.declarations;
  const awaited = declaration.initializer;
  return first.declarationList.declarations.length === 1 && ts.isIdentifier(declaration.name) &&
    awaited && ts.isAwaitExpression(awaited) && ts.isCallExpression(awaited.expression) &&
    ts.isIdentifier(awaited.expression.expression) && awaited.expression.expression.text === "requireOwner" &&
    awaited.expression.arguments.length === 0;
}

function usesOwnerWrapper(first: ts.Statement | undefined, file: ts.SourceFile) {
  if (!first || !ts.isReturnStatement(first) || !first.expression || !imports(file, "withOwner", helperPath)) return false;
  const call = ts.isAwaitExpression(first.expression) ? first.expression.expression : first.expression;
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== "withOwner") return false;
  const [request, callback] = call.arguments;
  return call.arguments.length === 2 && ts.isIdentifier(request) &&
    (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback));
}

it("authenticates every exported diary HTTP handler before running its work", () => {
  const violations: string[] = [];
  let checked = 0;
  for (const [path, code] of Object.entries(routes)) {
    const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    for (const statement of file.statements) {
      if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        violations.push(`${path} must declare its handlers locally for inspection`);
      }
      if (!ts.canHaveModifiers(statement) ||
          !ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)) continue;
      const declarations = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
      for (const declaration of declarations) {
        if (!ts.isFunctionDeclaration(declaration) && !ts.isVariableDeclaration(declaration)) continue;
        if (!declaration.name) continue;
        if (!ts.isIdentifier(declaration.name)) {
          violations.push(`${path} must declare its exports without destructuring`);
          continue;
        }
        const name = declaration.name.text;
        if (!methods.has(name)) continue;
        checked++;
        const handler = ts.isFunctionDeclaration(declaration) ? declaration :
          ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined;
        const body = handler && (ts.isFunctionDeclaration(handler) || ts.isArrowFunction(handler) ||
          ts.isFunctionExpression(handler)) ? handler.body : undefined;
        const first = body && ts.isBlock(body) ? firstInWork(body) : undefined;
        if (!awaitsOwner(first, file) && !usesOwnerWrapper(first, file)) violations.push(`${path} ${name}`);
      }
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});

it("authenticates before the shared handler validates the request or invokes its callback", () => {
  const path = helperPath + ".ts";
  const file = ts.createSourceFile(path, helpers[path], ts.ScriptTarget.Latest, true);
  const wrapper = file.statements.find((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "withOwner",
  );
  expect(wrapper?.body && awaitsOwner(firstInWork(wrapper.body), file)).toBe(true);
});
