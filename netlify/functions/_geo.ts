/**
 * Fachada com flag — item2, passo2 (metodologia: passos pequenos, código novo atrás
 * de chave, desligável rápido).
 *
 * USE_SHARED_GEO=1 → usa a cópia partilhada src/lib/geo.ts (a canónica);
 * por omissão      → mantém a cópia local _geo_legacy (comportamento de produção atual).
 *
 * As duas cópias vão embarcadas no bundle (poucos KB) e a escolha é feita em runtime
 * (process.env da Netlify): ligar/desligar = variável de ambiente + redeploy (~1 min).
 * verify/libParityCheck.ts garante a equivalência enquanto as duas existirem — nos
 * próximos passos (astro, geoid) repete-se este padrão.
 */
import * as legacy from './_geo_legacy';
import * as shared from '../../src/lib/geo';

const impl = process.env.USE_SHARED_GEO === '1' ? shared : legacy;

export type { Vec, LatLon } from '../../src/lib/geo';

export const DEG = impl.DEG;
export const azElFromEnu = impl.azElFromEnu;
export const bearingDeg = impl.bearingDeg;
export const compass = impl.compass;
export const cross = impl.cross;
export const destination = impl.destination;
export const dot = impl.dot;
export const ecefToGeodetic = impl.ecefToGeodetic;
export const enuVec = impl.enuVec;
export const geodeticToEcef = impl.geodeticToEcef;
export const haversineKm = impl.haversineKm;
export const len = impl.len;
export const norm = impl.norm;
export const obsEcef = impl.obsEcef;
export const obsHeightKm = impl.obsHeightKm;
export const rayEarth = impl.rayEarth;
export const segDist = impl.segDist;
export const skyOffset = impl.skyOffset;
export const sub = impl.sub;
