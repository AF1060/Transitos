/**
 * Testes de caracterização do carimbo de versão (`src/lib/version.ts`).
 *
 * Existe por causa dos "Deploy skipped" da Netlify: sem carimbo não se sabe se o telemóvel já
 * tem a versão nova. O que fixa:
 *   V1  a versão da app e a do `package.json` são a MESMA (não podem divergir — senão o
 *       carimbo mente);
 *   V2  o SHA aparece curto (7 caracteres) e, fora de um build, `local`;
 *   V3  o texto final é legível ("v2.0.0 · build fddc8e9").
 *
 * Correr: npx tsx verify/versionCheck.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, COMMIT_REF, commitShort, versionLabel } from '../src/lib/version';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

// ── V1: uma só verdade ───────────────────────────────────────────────────────
const root = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
ok(APP_VERSION === pkg.version, `V1 versão da app (${APP_VERSION}) = package.json (${pkg.version})`);
ok(/^\d+\.\d+\.\d+$/.test(APP_VERSION), `V1 versão em semver (${APP_VERSION})`);
ok(APP_VERSION.split('.')[0] === '2', 'V1 versão maior 2 (a do pedido: "atribui a versão 2.0")');

// ── V2: SHA ──────────────────────────────────────────────────────────────────
ok(commitShort('fddc8e92269aea68f6cf30bc38c18b5dbe0c9e4a') === 'fddc8e9', 'V2 SHA completo → 7 caracteres');
ok(commitShort('1DA39FEF79F5719B') === '1DA39FE', 'V2 aceita maiúsculas');
ok(commitShort('local') === 'local', 'V2 fora de um build → "local"');
ok(commitShort('') === 'local', 'V2 vazio → "local" (nunca em branco no ecrã)');
ok(commitShort('main') === 'main', 'V2 referências que não são SHA ficam como estão');
ok(typeof COMMIT_REF === 'string' && COMMIT_REF.length > 0, `V2 há sempre um carimbo (${COMMIT_REF})`);

// ── V3: texto ────────────────────────────────────────────────────────────────
ok(/^v2\.\d+\.\d+ · (build [0-9a-f]{7}|local)$/.test(versionLabel()), `V3 texto legível: "${versionLabel()}"`);

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
