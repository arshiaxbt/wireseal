// SPDX-License-Identifier: Apache-2.0
import ts from 'typescript';
import { expect, it } from 'vitest';

it('typechecks the root and SDK README examples against the current SDK', () => {
  const sources = new Map<string, string>();
  for (const readme of ['../../README.md', 'README.md']) {
    const markdown = ts.sys.readFile(readme)!;
    const snippets = [...markdown.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)]
      .map((match) => match[1]!)
      .filter((code) => code.includes("from '@wireseal/sdk'"));
    expect(snippets.length, readme).toBeGreaterThan(0);
    expect(snippets[0], readme).toContain("'X-Wireseal-Persist-Receipt': 'true'");
    for (const [index, code] of snippets.entries()) {
      sources.set(
        ts.sys.resolvePath(`${readme}.${index}.ts`),
        'declare const process: { env: Record<string, string | undefined> };\n' + code,
      );
    }
  }

  const options: ts.CompilerOptions = {
    strict: true,
    noUncheckedIndexedAccess: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    paths: { '@wireseal/sdk': [ts.sys.resolvePath('src/index.ts')] },
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  host.readFile = (name) => sources.get(name) ?? readFile(name);
  const program = ts.createProgram([...sources.keys()], options, host);
  for (const name of sources.keys()) {
    const example = program.getSourceFile(name);
    expect(example, name).toBeDefined();
    const diagnostics = ts.getPreEmitDiagnostics(program, example);
    expect(ts.formatDiagnostics(diagnostics, host)).toBe('');
  }
}, 30_000);
