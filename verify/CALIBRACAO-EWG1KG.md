# Calibração com observação real — 23/12/2026, 18:38:35 UTC, EWG1KG

Primeiro caso de calibração do projeto com **dados reais medidos**: uma foto do avião a
atravessar o disco lunar, EXIF ao segundo, coordenadas GPS e o track log do voo.

## O evento

| | |
|---|---|
| Quando | 23/12/2026, **18:38:35 UTC** (EXIF do telemóvel; Portugal em dezembro = UTC) |
| Observador | 38,7535 / −8,9565, **60 m ASL** (30 m de solo + 30 m de prédio), GPS ±12 m |
| Alvo | Lua, iluminação 99,7 % (disco completo), distância 354 779 km, raio aparente **16,835′** |
| Avião | EWG1KG (Eurowings, TFS→BER), 11 582 m, ~418 kt, rumo 39° |
| Fonte do trilho | track log FlightAware, 34 pontos a ~30 s, 18:30:50–18:47:32 UTC ("Wed" ⇒ 23/12/2026 é quarta-feira ✓) |

## Medição nas fotos (PC231678 / PC231679)

Método: a Lua é a régua (diâmetro aparente conhecido). Ajuste de círculo ao limbo por 720
raios (perfil a 50 % da mediana lunar); o avião separa-se da esteira por cor (silhueta
preto-acinzentada, esteira acastanhada, R−B ≥ 12).

| | PC231678 | PC231679 |
|---|---|---|
| Centro da Lua | (1014,59 · 1580,14) | (1016,35 · 1558,80) |
| Raio em píxeis | 435,03 | 435,87 |
| Escala | **2,322″/px** | 2,317″/px |
| Centro do avião | (1065,0 · 1543,4) | (976,1 · 1574,9) |
| **Separação ao centro da Lua** | **2,41′** | **1,67′** |
| Deslocamento relativo entre frames | **4,06′** (0,0677°) | |
| **Aproximação da linha ao centro** | **0,25′ ≈ 15″ ≈ 0,004°** | |

Silhueta do avião: 60×44 px = 2,32′×1,70′ (a 34,5 km a envergadura máxima projectada seria
3,02′ para rumo 39° — a diferença é *foreshortening*, não escala).

## O que a geometria diz (e o que não bate)

| Grandeza | Valor |
|---|---|
| Lua às 18:38:35 (nosso `bodyTopo`) | az 70,731° · el 19,852° |
| Lua às 18:38:35 (**PyEphem**, implementação independente) | az 70,7305° · el 19,8500° → **Δ 2″** |
| Avião às 18:38:35 (trilho + `geodeticToEcef`/`enuVec`) | az 71,130° · el 19,354° · range 34,40 km |
| **Separação mínima do trilho** | **37,1′ = 2,2 × raio lunar → passa FORA do disco** |
| Foto | ≈ **0,25′ = 0,015 × raio** (cruzamento praticamente central) |

**Resíduo: ~37′ (~0,62°) ⇔ ~320 m de desvio perpendicular a 34,5 km.**

## O que já foi eliminado como causa

| Suspeito | Veredicto |
|---|---|
| Efeméride da Lua (GAST, paralaxe, refracção, ECEF/ENU) | **eliminado** — 2″ contra PyEphem; 27 verificações em `ephemCheck.ts` |
| Data do evento | **confirmada** — Lua 99,7 % iluminada e track log "Wed" = 23/12/2026 |
| Hora | **coerente** — o EXIF cai *exatamente* na aproximação mínima do trilho (18:38:35) |
| Coordenadas do observador | **eliminado** — GPS ±12 m (duas apps concordam); 320 m seria 27× o erro |
| Altitude do observador | contribui −6′ (piora ligeiramente), não explica |
| Altitude do avião | poderia explicar a componente de elevação (~200 m), **não a de azimute** |
| Deslocamento temporal | irrelevante — o mínimo do trilho (37′) é independente do instante |

## Hipóteses em aberto

1. **Outro avião na mesma aerovia**, ~320 m (0,2 NM) ao lado: dois aparelhos no mesmo
   corredor separam-se tipicamente ±0,1 NM — plausível. *Precisa de dados de tráfego de
   23/12 às 18:38 (FR24 Gold / ADSBexchange replay), ou de uma nova observação com a app
   aberta (o espelho local não tem 23/12 — a app não estava a correr).*
2. **Viés de ~320 m no track log** (posição ADS-B degradada ou log interpolado).
   *Testável comparando com uma segunda fonte do mesmo voo.*

## O que fica para a app (lições)

- A app **não é a causa**: a Lua, a refração e a projeção estão certas ao arcosegundo.
- Com estes dados, a app diria **"NÃO PASSA"** para o EWG1KG (37,1′ vs disco+erro 31,6′) —
  ou seja, o avião que a foto mostra **não era o que a app apontaria**.
- **Regra prática para futuras observações**: manter a app aberta enquanto se fotografia.
  O espelho local (90 dias) passa a ter as posições de todos os aviões ao alcance, e o
  caso fica resolvido automaticamente — sem depender de replays pagos.

## Reprodutibilidade

- Efeméride: `npx tsx verify/ephemCheck.ts` (âncoras PyEphem congeladas no ficheiro).
- Medição das fotos: `circle-fit` ao limbo + separação por cor; as fotos não vão no repo
  (originais do utilizador); os valores medidos estão na tabela acima.
- Trilho: track log FlightAware copiado para o cálculo (34 pontos; janela usada
  18:37:24–18:39:58).
