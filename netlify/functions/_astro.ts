/**
 * Fachada com flag — item2, passo3 (mesmo padrão do passo2, geo).
 *
 * USE_SHARED_ASTRO=1 → usa a cópia partilhada src/lib/astro.ts (a canónica);
 * por omissão         → mantém a cópia local _astro_legacy (produção atual).
 *
 * Escolha em runtime (process.env da Netlify); ambas as cópias vão no bundle.
 * verify/libParityCheck.ts garante a equivalência enquanto as duas existirem.
 */
import * as legacy from './_astro_legacy';
import * as shared from '../../src/lib/astro';

const impl = process.env.USE_SHARED_ASTRO === '1' ? shared : legacy;

export type { Target, BodyState } from '../../src/lib/astro';

export const SENSORS = impl.SENSORS;
export const bodyEcefKm = impl.bodyEcefKm;
export const bodyLiftDeg = impl.bodyLiftDeg;
export const bodyTopo = impl.bodyTopo;
export const fieldOfView = impl.fieldOfView;
export const liftEnu = impl.liftEnu;
export const moonInfo = impl.moonInfo;
export const moonPhaseName = impl.moonPhaseName;
export const planeLiftDeg = impl.planeLiftDeg;
export const refrShare = impl.refrShare;
export const riseSet = impl.riseSet;
