/**
 * Fachada com flag — item2, passo4 (último; mesmo padrão dos passos2–3).
 *
 * USE_SHARED_GEOID=1 → usa a cópia partilhada src/lib/geoid.ts (a canónica);
 * por omissão         → mantém a cópia local _geoid_legacy (produção atual).
 *
 * Escolha em runtime (process.env da Netlify); ambas as cópias vão no bundle.
 * verify/libParityCheck.ts garante a equivalência enquanto as duas existirem.
 * Importadores (_geo_legacy, _aircraftParse) continuam a importar './_geoid'.
 */
import * as legacy from './_geoid_legacy';
import * as shared from '../../src/lib/geoid';

const impl = process.env.USE_SHARED_GEOID === '1' ? shared : legacy;

export const geoidAt = impl.geoidAt;
