import { createHash, timingSafeEqual } from 'node:crypto';
import type { Context } from '@netlify/functions';
import { collectOnce } from './_collector';

// Recolha das observações para as estatísticas da página Rotas — DESPERTADA POR UM SCHEDULER
// EXTERNO (cron-job.org ou GitHub Actions) em vez do agendador da Netlify.
//
// Porquê: o cron nativo da Netlify corria 1×/minuto 24/7 e, com a Netlify Database acordada
// continuamente, rebentava os 300 créditos/mês do plano Free. Com o schedule próprio removido,
// a Netlify só paga quando é chamada de fora, a cadência escolhe-se no scheduler (README,
// secção "Recolha externa") e as invocações sem nada a recolher são baratas — o próprio
// collectOnce devolve `skipped` (Sol e Lua abaixo da elevação mínima, sem fontes, etc.).
//
// Autenticação: o chamador envia o segredo CRON_TOKEN em `X-Cron-Token` (ou `?token=`).
// Sem token, ou sem CRON_TOKEN configurado, responde 401 sem tocar na BD — um endpoint
// aberto seria um convite a gastar créditos.
function authorized(req: Request): boolean {
  const sent = req.headers.get('x-cron-token') ?? new URL(req.url).searchParams.get('token') ?? '';
  const expected = process.env.CRON_TOKEN;
  if (!expected || !sent) return false;
  // Compara por hash de ambos os lados para nunca depender do comprimento em claro.
  const a = createHash('sha256').update(sent).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export default async (req: Request, _context: Context) => {
  if (!authorized(req)) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const results = await collectOnce();
  return Response.json({ results });
};
