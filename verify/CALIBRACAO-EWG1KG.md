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

---

# Calibração do `errorModel` com dados reais (`verify/calibBacktest.ts`)

Primeira medição do modelo de incerteza contra a realidade, com **386 fixos reais**
(5 dias, 239 aeronaves, 147 pares consecutivos). Reproduzir:

```
npx tsx verify/calibBacktest.ts <export-da-app.json|export-da-bd.csv> --obs 38.7535,-8.9565,60
```

## O que se mede

Para cada par de fixos da mesma aeronave: previsão com `planeAt` (extrapolação de
rumo/velocidade) vs posição real do fixo seguinte, com um desvio temporal δ ajustado
para absorver a quantização do timestamp. Resultado comparado com a banda do
`errorModel` (60 m + 0,3·v + growth·Δt).

## Resultados (export da app; Δt mediana 300 s)

| Grupo | n | erro real (mediana) | p90 | modelo p90 | razão | cobertura |
|---|---|---|---|---|---|---|
| Todos | 147 | 721 m | 31,3 km | 9,0 km | 0,48× | 71 % |
| **Rumo estável (≤2°)** | **75** | **363 m** | **633 m** | 1,21 km | **0,33×** | **99 %** |
| Δrume 2–10° | 14 | 2,5 km | 6,7 km | 9,0 km | 0,70× | 71 % |
| Manobra (>10°) | 58 | 13,4 km | 40,4 km | 9,0 km | 1,65× | 34 % |

**Cadeia de tempo**: δ mediana −15 s, média −18 s, p5/p95 −90/+87 s → sem viés
sistemático acima de ~20 s (a cauda é a quantização do minuto).

## Conclusões

1. **O ramo de voo recto (growth 3 m/s) está validado**: cobre 99 % dos casos reais e é
   ~1,7× mais largo que a realidade na mediana. Conservador, do lado certo.
2. Apertar o growth **reduziria candidatos falsos**: 2 m/s cobre 95 %, 1,5 m/s cobre 84 %.
   Recomendação atual: **manter 3 m/s** (o ruído ganho não paga o risco de esconder um
   trânsito real). Fica medido, não opinado.
3. **O ramo de manobra só serve para manobras já detetadas**: manobras imprevistas
   dominam a cauda (80 % dos pares de 5 min erram mais que um disco). É a justificação
   quantitativa do limite de 60 s de idade do fixo e do horizonte de 600 s.
4. **Limite desta calibração**: os fixos têm 5–13 min de intervalo, por isso mede-se bem
   o horizonte longo e **não** o regime de 10–60 s que a app usa a sério.

## Como recolher os dados que faltam

| Fonte | Como | O que calibra |
|---|---|---|
| **Base de dados (Neon)** | SQL Editor → `SELECT icao24, callsign, seen_at, latitude, longitude, altitude_m, track, speed FROM aircraft_sightings ORDER BY seen_at;` → exportar CSV/JSON | `seen_at` ao segundo + `icao24` único → growth, piso de 60 m, 0,3·v e viés temporal, sem a quantização do minuto |
| **Modo calibração na app** (a implementar) | fixos consecutivos (~10 s) de cada avião no espelho local | o regime curto (10–60 s), que é o que a app usa para prever trânsitos |
| **Registo de previsões + resultado** (a implementar) | por cada candidato: sep previsto, errDeg, idade do fixo, range e um "vi / não vi" | taxa de falsos alarmes vs deteções por banda de confiança (só há 1 caso rotulado: esta foto) |

---

# Segunda vaga: EXIF completo + export da base de dados

## EXIF (Olympus E-M1 Mark III, OM 150-600 @ 473 mm, f/7.1, 1/1000 s, ISO 320)

O que o EXIF resolve:

| Campo | Valor | Consequência |
|---|---|---|
| `DateTimeOriginal` (as duas frames) | **2026:12:23 18:38:35** | as duas frames são do **mesmo segundo** → Δt < 1 s (resolução do relógio) |
| `OffsetTimeOriginal` | **+00:00** | UTC confirmado — a hora local de Lisboa no inverno é UTC, sem ambiguidade |
| `FocalLength` / sensor | 473 mm / m4/3 (17,3 mm em 5240 px) | escala ótica **1,4397″/px** a resolução cheia |
| Upload (5240 px → 3200 px) | factor 0,6107 | escala ótica na imagem medida = **2,3575″/px** |
| Escala medida com a Lua | 2,3220″/px | **−1,51 %** → as duas concordam; a diferença é *blooming* do limbo saturado (a Lua aparece ~2 % maior que a geometria) |
| `Focus Distance` | 15 257 m | **não utilizável**: é o batente de ∞ da lente (a 15 km o avião teria 7,6 m de comprimento, e a hiperfocal a 473 mm/f7,1 é 2,1 km — tudo além disso está em foco) |

Consequências numéricas (escala ótica, mais correta que a régua lunar):

| Grandeza | Régua da Lua | Escala ótica |
|---|---|---|
| Separação frame A | 2,41′ | **2,45′** |
| Separação frame B | 1,67′ | **1,71′** |
| Deslocamento entre frames | 4,06′ | **4,12′** |
| Impacto no centro | 0,246′ | **0,250′** |

E o teste que fecha a coerência: com Δt < 1 s e 4,12′ de deslocamento, a taxa angular é
≥ 0,069°/s; o modelo prevê **0,222°/s** a 34 km com rumo 39° → **Δt ≈ 0,31 s**, compatível
com uma rajada sub-segundo. Distância e rumo do avião da foto ficam assim confirmados
por dois caminhos independentes (tamanho angular + taxa angular).

## Export da base de dados (Neon, `seen_at` ao milissegundo)

5 731 fixos · 1 789 aeronaves · **773 pares** · Δt mediana 303 s. Reproduzir:

```
npx tsx verify/calibBacktest.ts <export-neondb.json> --obs 38.7535,-8.9565,60
```

| Grupo | n | erro real (mediana) | p90 | modelo p90 | razão | cobertura |
|---|---|---|---|---|---|---|
| Todos | 773 | 839 m | 74,3 km | 20,7 km | 0,53× | 60 % |
| **Rumo estável (≤2°)** | **385** | **185 m** | **685 m** | 1,29 km | **0,31×** | **96 %** |
| Δrume 2–10° | 46 | 1,4 km | 6,9 km | 9,2 km | 0,78× | 65 % |
| Manobra (>10°) | 342 | 28,3 km | 97,0 km | 21,2 km | 2,72× | 18 % |

**Cadeia de tempo**: δ mediana **−7 s**, média −29 s, p5/p95 −90/+29 s → sem viés
apreciável (o desvio mediano de −7 s é 2 % do intervalo de 300 s).

Afinar o growth com esta amostra (só rumo estável): **3 m/s → 96 %**, 2 m/s → 94 %,
1,5 m/s → 89 %. Confirma a decisão de **manter 3 m/s**: apertar para 2 m/s já custa
cobertura, e a 1,5 m/s começar-se-ia a esconder trânsitos reais.

## O que a base NÃO trouxe

No dia 23/12 só há dois lotes de recolha (12:14 e 20:49) — **nada perto das 18:38**. O
coletor só guarda aviões que podiam alinhar em ±150 s do instante da recolha, e às 18:38
não houve recolha. **A identificação do avião da foto continua em aberto.**

Nota de expectativa: o erro transversal p90 do voo recto é **685 m** — um desvio de
**226 m** (o resíduo da foto) está **bem dentro** da dispersão normal de aeronaves no
mesmo corredor. Ou seja: "era outro avião, na mesma aerovia, 0,2 NM ao lado" é
estatisticamente banal — não é uma coincidência forçada.

---

# Verificação independente da posição do observador (Google Maps)

O utilizador abriu o Google Maps e clicou no telhado do prédio:
**38,75345391 · −8,95644503**.

| Fonte | Coordenadas | Δ vs reconstrução |
|---|---|---|
| App de GPS 1 e 2 (base da reconstrução) | 38,7535 · −8,9565 | — |
| **Google Maps (telhado)** | 38,75345391 · −8,95644503 | **7,00 m** (5,12 m a sul, 4,77 m a leste) |

Componente perpendicular à linha de vista (az 71°): **6,4 m**. Seriam precisos
**371 m** → o desvio do observador explica **1,7 %** da discrepância.

**Conclusão: a posição do observador está definitivamente excluída** — três fontes
independentes (duas apps de GPS e o Google Maps) concordam dentro de 7 m.

## A discrepância inteira, em metros

Previsão do trilho real (EWG1KG, interpolação dos 34 fixos): separação mínima
**37,36′** (Δaz +22,58′, Δel −29,76′). A foto: **0,25′** — trânsito quase central.
A 34,40 km, 37,1′ = **371 m = 0,21 NM**.

Toda a diferença entre "não passa" e "passa pelo centro da Lua" é **0,2 milhas de
posição ao longo de 34 km** (posição lateral, altitude, ou a soma das duas — a
decomposição não distingue).

Onde é que 371 m cai na distribuição medida neste documento (voo recto, base ao
milissegundo): **entre a mediana (185 m) e o p90 (685 m)**, grosso modo o percentil
75-85. Invulgar, mas banal num universo de trânsitos rasantes.

## E o que a app fazia nesse instante — depende da idade do fix

`errorModel` com v = 205 m/s, 34,40 km, dt ≈ 9 s:

| idade do fix | erro | disco+erro | veredicto da app |
|---|---|---|---|
| 0 s | 148 m (14,8′) | 31,7′ | **esconde o avião** (`return null`) |
| 15 s | 194 m (19,3′) | 36,2′ | **esconde** |
| 30 s | 238 m (23,8′) | 40,7′ | lista como "baixa" |
| 60 s | 328 m (32,8′) | 49,7′ | lista como "baixa" |

A geometria da app **não está errada**: o erro que ela estima (148–328 m) é da mesma
ordem do desvio real (371 m). O problema é o **silêncio** — com o fix fresco a app não
mostra o avião de todo, e o utilizador nunca fica a saber que houve um "quase". Com o
fix a 30–60 s mostra-o como "baixa", que é o comportamento honesto.

Consequência de produto (a decidir): não alargar o erro (ficaria conservador demais),
mas (a) nunca descartar em silêncio um avião a menos de ~1° e (b) medir o erro real no
regime 10–60 s com registo de previsões + "vi / não vi".
