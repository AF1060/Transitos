/**
 * Testes do `netlify.toml` — configuração de deploy e a regra que evita builds inúteis.
 *
 * Contexto: a conta ficou sem créditos de build. O que resta por controlar é **quantos builds**
 * um dia custa; a regra `ignore` evita o build quando o commit só mexe em documentação. Mas uma
 * regra mal escrita pode fazer o contrário — **saltar builds necessários**. Por isso aqui a regra
 * é executada a sério, num repositório git temporário, nos casos que interessam:
 *
 *   N1  commit só de documentação (README.md)        → skip  (0)
 *   N2  commit só de documentação em subpasta        → skip  (0)
 *   N3  commit com código                            → build (!= 0)
 *   N4  build sem cache (CACHED == COMMIT)           → build (!= 0)   ← o caso perigoso
 *   N5  código + documentação no mesmo commit         → build (!= 0)
 *   N6  estrutura: publish/functions, ordem dos redirects, cabeçalhos de cache
 *
 * Correr: npx tsx verify/netlifyCheck.ts
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

const root = path.resolve(import.meta.dirname, '..');
const toml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');

// ── N6: estrutura ────────────────────────────────────────────────────────────
ok(/publish = "dist"/.test(toml), 'N6 publish = dist');
ok(/functions = "netlify\/functions"/.test(toml), 'N6 functions = netlify/functions');
ok(/NODE_VERSION = "20"/.test(toml), 'N6 Node 20');
const apiAt = toml.indexOf('from = "/api/*"');
const spaAt = toml.indexOf('from = "/*"');
ok(apiAt > 0 && spaAt > apiAt, 'N6 o redirect da SPA (/ * ) vem DEPOIS de /api/* (senão as funções deixavam de responder)');
ok(/for = "\/assets\/\*"[\s\S]{0,120}immutable/.test(toml), 'N6 /assets/* com cache immutable');
ok(/for = "\/index.html"[\s\S]{0,120}no-cache/.test(toml), 'N6 index.html sempre revalidado');

// ── a regra ignore, tal como a Netlify a recebe ──────────────────────────────
const m = /ignore = "((?:[^"\\]|\\.)*)"/.exec(toml);
ok(!!m, 'N0 existe uma regra `ignore` em [build]');
const ignoreCmd = m ? m[1].replace(/\\"/g, '"') : '';
console.log(`     comando: ${ignoreCmd}`);

// ── N1..N5: executar a regra num repositório temporário ──────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netlify-ignore-'));
const git = (cmd: string) => execSync(`git ${cmd}`, { cwd: tmp, stdio: 'pipe' }).toString().trim();
try {
  fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'README.md'), 'inicial\n');
  fs.writeFileSync(path.join(tmp, 'src', 'a.ts'), 'export const a = 1;\n');
  execSync('git init -q', { cwd: tmp });
  execSync('git config user.email t@t.t && git config user.name t', { cwd: tmp });
  execSync('git add -A && git commit -qm base', { cwd: tmp });
  const base = git('rev-parse HEAD');

  const runWith = (cached: string, commit: string): number => {
    try {
      execSync(ignoreCmd, { cwd: tmp, stdio: 'pipe', env: { ...process.env, CACHED_COMMIT_REF: cached, COMMIT_REF: commit } });
      return 0;
    } catch (e) {
      return (e as { status?: number }).status ?? 1;
    }
  };
  const commitFile = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
    fs.writeFileSync(path.join(tmp, rel), text);
    execSync(`git add -A && git commit -qm "${rel}"`, { cwd: tmp });
    return git('rev-parse HEAD');
  };

  const doc = commitFile('README.md', 'inicial\nalterado\n');
  ok(runWith(base, doc) === 0, 'N1 commit só de README.md → build dispensado (0)');

  const docNested = commitFile('docs/notas.md', '# notas\n');
  ok(runWith(doc, docNested) === 0, 'N2 commit só de docs/notas.md → build dispensado (0)');

  const code = commitFile('src/a.ts', 'export const a = 2;\n');
  ok(runWith(docNested, code) !== 0, 'N3 commit com código → build corre (!= 0)');

  ok(runWith(code, code) !== 0, 'N4 build sem cache (CACHED == COMMIT) → build corre (!= 0)');

  const both = (() => {
    fs.writeFileSync(path.join(tmp, 'README.md'), 'inicial\nalterado\nmais\n');
    fs.writeFileSync(path.join(tmp, 'src', 'b.ts'), 'export const b = 1;\n');
    execSync('git add -A && git commit -qm ambos', { cwd: tmp });
    return git('rev-parse HEAD');
  })();
  ok(runWith(code, both) !== 0, 'N5 código + documentação no mesmo commit → build corre (!= 0)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
