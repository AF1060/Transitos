// Base de dados Postgres EXTERNA (Supabase, Neon ou qualquer Postgres gerido), ligada pela
// variável de ambiente DATABASE_URL. Substituiu a Netlify Database porque o seu consumo por
// créditos não cabe no plano Free com nenhuma cadência de recolha — ver README, secção
// "Recolha externa".
//
// A interface é a mesma da antiga @netlify/database: db.sql`SELECT ... ${valor}` devolve
// sempre um array de linhas, por isso nenhum outro ficheiro de funções mudou.
// O pool é criado uma vez por instância e reutilizado entre invocações quentes.
import { Pool } from 'pg';

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL não configurada — define-a em Site configuration → Environment variables');
    const local = /localhost|127\.0\.0\.1|sslmode=disable/.test(url);
    pool = new Pool({
      connectionString: url,
      max: 2,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      // TLS obrigatório em Supabase/Neon. rejectUnauthorized:false aceita os certos desses
      // serviços sem depender do store de CAs do runtime da Netlify — a ligação continua
      // cifrada; só a cadeia de certificados não é validada.
      ssl: local ? undefined : { rejectUnauthorized: false },
    });
  }
  return pool;
}

export const db = {
  sql(strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]> {
    let text = '';
    for (let i = 0; i < strings.length; i++) {
      text += strings[i];
      if (i < values.length) text += `$${i + 1}`;
    }
    // undefined → null: o pg rejeita undefined e os chamadores podem passar campos em falta.
    const params = values.map((v) => (v === undefined ? null : v));
    return getPool().query(text, params).then((r) => r.rows);
  },
};
