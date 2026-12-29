/**
 * Testes de caracterização da "volta à página onde estava" (`src/lib/lastRoute.ts`).
 *
 * O que fixa:
 *   N1  depois de um RECARREGAMENTO, volta à página guardada (era isto que faltava: gravar uma
 *       observação em "Aviões", a página recarregava e a app arrancava em "Agora");
 *   N2  uma abertura NOVA (ícone, link partilhado) começa onde o URL diz — a memória da sessão
 *       não manda no URL de entrada;
 *   N3  só caminhos internos: nunca `//host`, nunca `https://…`, nunca lixo, nunca o próprio sítio.
 *
 * Correr: npx tsx verify/navCheck.ts
 */
import { bootPath, LAST_ROUTE_KEY } from '../src/lib/lastRoute';

let fail = 0;
const ok = (cond: boolean, msg: string) => {
  console.log(`${cond ? 'OK   ' : 'FALHA'} ${msg}`);
  if (!cond) fail++;
};

ok(LAST_ROUTE_KEY === 'transitos.lastRoute.v1', 'N1 a chave do sessionStorage é a esperada');

// N1 — recarregamento
ok(bootPath('reload', '/avioes', '/') === '/avioes', 'N1 recarregar em "/" volta a "/avioes"');
ok(bootPath('reload', '/iss', '/avioes') === '/iss', 'N1 recarregar volta à última página visitada');
ok(bootPath('reload', '/avioes?alvo=Lua', '/') === '/avioes?alvo=Lua', 'N1 a query sobrevive');
ok(bootPath('reload', '/', '/') === null, 'N1 já está na página guardada → não navega');
ok(bootPath('reload', null, '/') === null, 'N1 sem nada guardado → fica onde está');

// N2 — abertura nova
ok(bootPath('navigate', '/avioes', '/') === null, 'N2 abertura nova fica em "Agora" (o URL manda)');
ok(bootPath('back_forward', '/avioes', '/iss') === null, 'N2 voltar atrás não é atropelado pela memória');

// N3 — só caminhos internos
ok(bootPath('reload', '//evil.example', '/') === null, 'N3 "//host" é recusado');
ok(bootPath('reload', 'https://evil.example', '/') === null, 'N3 URL absoluto é recusado');
ok(bootPath('reload', 'avioes', '/') === null, 'N3 caminho relativo sem "/" é recusado');
ok(bootPath('reload', '/'.repeat(1) + 'x'.repeat(300), '/') === null, 'N3 valor absurdo é recusado');
ok(bootPath('reload', '', '/') === null, 'N3 vazio é recusado');

// N4 — o estado normal: guardar o que se visitou e voltar a ele, várias vezes
for (const p of ['/avioes', '/iss', '/rotas']) {
  ok(bootPath('reload', p, '/') === p, `N4 recarregar em "/" volta a ${p}`);
  ok(bootPath('reload', p, p) === null, `N4 já em ${p} → não mexe`);
}

console.log(fail ? `\n${fail} falha(s)` : '\nTudo OK');
process.exit(fail ? 1 : 0);
