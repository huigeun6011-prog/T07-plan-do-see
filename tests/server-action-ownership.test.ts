/// <reference types="vite/client" />

import { posix } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const sources = import.meta.glob<string>(["../app/**/*.{ts,tsx}", "../lib/**/*.{ts,tsx}"], {
  eager: true, query: "?raw", import: "default",
});

function hasServerDirective(statements: ts.NodeArray<ts.Statement>) {
  return statements.some((statement) => ts.isExpressionStatement(statement) &&
    ts.isStringLiteral(statement.expression) && statement.expression.text === "use server");
}

function imports(file: ts.SourceFile, symbol: string, from: string) {
  return file.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) return false;
    const path = posix.join(posix.dirname(file.fileName), statement.moduleSpecifier.text);
    const names = statement.importClause?.namedBindings;
    return path === from && names && ts.isNamedImports(names) &&
      names.elements.some(({ name, propertyName }) => name.text === symbol && !propertyName);
  });
}

it("authenticates every exported Server Action before running its work", () => {
  const violations: string[] = [];
  let checked = 0;
  for (const [path, code] of Object.entries(sources)) {
    if (!code.includes("use server")) continue;
    const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    const moduleAction = hasServerDirective(file.statements);
    for (const statement of file.statements) {
      const exported = ts.canHaveModifiers(statement) &&
        ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);
      if (moduleAction && ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        violations.push(`${path} must declare its actions locally for inspection`);
      }
      if (!exported || ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) continue;
      const fn = ts.isFunctionDeclaration(statement) ? statement : undefined;
      const statements = fn?.body?.statements;
      if (!moduleAction && (!statements || !hasServerDirective(statements))) continue;
      checked++;
      const first = statements?.[moduleAction ? 0 : 1]?.getText(file) ?? "";
      const viaWrapper = /^(?:return|const \w+ =)\s+(?:await\s+)?withRegistrationResult(?:[<(])/.test(first) &&
        imports(file, "withRegistrationResult", "../app/register/action-result");
      const direct = /^const \w+ = await requireOwner\(\)/.test(first) &&
        imports(file, "requireOwner", "../app/auth/server");
      if (!viaWrapper && !direct) violations.push(`${path} ${fn?.name?.text ?? statement.getText(file)}`);
    }
  }
  expect(checked).toBeGreaterThan(0);
  expect(violations).toEqual([]);
});

it("obtains the authenticated owner before handing control to the shared action callback", () => {
  const path = "../app/register/action-result.ts";
  const file = ts.createSourceFile(path, sources[path], ts.ScriptTarget.Latest, true);
  const wrapper = file.statements.find((statement): statement is ts.FunctionDeclaration =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === "withRegistrationResult",
  );
  const guard = wrapper?.body?.statements[0];
  expect(imports(file, "requireOwner", "../app/auth/server")).toBe(true);
  expect(guard && ts.isTryStatement(guard) && guard.tryBlock.statements[0]?.getText(file))
    .toBe("return await work(await requireOwner());");
});
