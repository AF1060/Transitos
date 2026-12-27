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

**O δ depende da fonte** — corrigido a 2026-12-27:

| Fonte | Δt mínimo | janela do δ | porquê |
|---|---|---|---|
| export da app (minuto truncado) | 20 s | ±60 s | o instante verdadeiro está em [t, t+60) |
| export da BD / modo calibração (segundos) | **5 s** | **±5 s** | só há desvio de relógio |

Antes usava-se ±90 s nas duas fontes — em dados com hora exata isso ia buscar o **movimento
real do avião** (o ótimo caía em δ ≈ Δt, fora da janela) e escondia parte do erro. As tabelas
abaixo são as revistas. O δ mediano na base passou de −7 s para **−5 s**: a cadeia de tempo é
limpa e quase todo o δ antigo era movimento capturado pelo algoritmo, não desvio de relógio.

## Resultados (export da app; Δt mediana 300 s)

| Grupo | n | erro real (mediana) | p90 | modelo p90 | razão | cobertura |
|---|---|---|---|---|---|---|
| Todos | 147 | 1,61 km | 32,3 km | 9,0 km | 0,60× | 64 % |
| **Rumo estável (≤2°)** | **75** | **412 m** | **1,96 km** | 1,21 km | **0,38×** | **88 %** |
| Δrume 2–10° | 14 | 3,5 km | 8,0 km | 9,0 km | 0,73× | 71 % |
| Manobra (>10°) | 58 | 14,6 km | 43,4 km | 9,0 km | 1,74× | 31 % |

**Cadeia de tempo**: δ mediana −15 s, média −14 s, p5/p95 −60/+60 s → a cauda é
exatamente a quantização do minuto (o δ só pode valer ±60 s nesta fonte).

## Conclusões

1. **O voo recto com growth 3 m/s cobre 88 %** (export da app) e **80 %** (base ao
   milissegundo): é ~2,6× mais largo que a realidade na mediana, mas o **p90 real fica
   acima do p90 do modelo** — há uma cauda de 12–20 % que a banda não apanha. Não é
   motivo para alargar: essa cauda é de pares a 300 s, muito além dos 60 s de idade
   máxima que a app aceita (`FIX_AGE_MAX_S`).
2. Apertar o growth **reduziria candidatos falsos**: 2 m/s cobre 83 %, 1,5 m/s cobre 72 %.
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
| **Modo calibração na app** ✅ | página Aviões → *Calibração* → **10 min** → exportar JSON/CSV | o regime curto (10–60 s), que é o que a app usa para prever trânsitos |
| **Registo de previsões + resultado** ✅ | automático: cada previsão que chega ao disco fica com um botão **Vi / Não vi / Não olhei** | taxa de falsos alarmes vs deteções por banda de confiança |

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

5 731 fixos · 1 789 aeronaves · **816 pares** · Δt mediana 283 s. Reproduzir:

```
npx tsx verify/calibBacktest.ts <export-neondb.json> --obs 38.7535,-8.9565,60
```

| Grupo | n | erro real (mediana) | p90 | modelo p90 | razão | cobertura |
|---|---|---|---|---|---|---|
| Todos | 816 | 2,95 km | 83,1 km | 20,5 km | 1,45× | 41 % |
| **Rumo estável (≤2°)** | **422** | **413 m** | **4,43 km** | 1,27 km | **0,62×** | **66 %** |
| Δrume 2–10° | 48 | 4,3 km | 14,1 km | 9,2 km | 1,26× | 40 % |
| Manobra (>10°) | 346 | 37,4 km | 109 km | 21,2 km | 3,33× | 12 % |

> **Revisto outra vez a 2026-12-27** (ver *Terceira vaga*, mais abaixo): com hora exata o δ
> passou a ser **0** — o ajuste livre de ±5 s estava a absorver o erro (a 205 m/s, 1 s = 205 m).
> A cobertura do voo reto a 300 s caiu de 80 % para **66 %**. É este o número válido.

**Cadeia de tempo**: δ mediana **−5 s**, média −2,2 s, p5/p95 **−5/+5 s** → a janela
±5 s esgota-se, ou seja: com hora exata não há desvio de relógio detetável. É o resultado
que se queria — e é o que a janela de ±90 s escondia.

Afinar o growth com esta amostra (só rumo estável): **3 m/s → 80 %**, 2 m/s → 77 %,
1,5 m/s → 72 %. Confirma a decisão de **manter 3 m/s**: apertar para 2 m/s já custa
cobertura, e a 1,5 m/s começar-se-ia a esconder trânsitos reais.

**Leitura honesta desta tabela**: a 300 s o modelo acerta na mediana (0,38× —
conservador), mas a cauda real (p90 3,59 km) passa a banda (1,27 km). A app nunca
extrapola 300 s (limite 60 s), por isso isto não é um defeito das previsões ao vivo —
é precisamente a razão pela qual **falta medir o regime de 10–60 s**, agora possível
com o modo calibração (`src/lib/calib.ts`).

## O que a base NÃO trouxe

No dia 23/12 só há dois lotes de recolha (12:14 e 20:49) — **nada perto das 18:38**. O
coletor só guarda aviões que podiam alinhar em ±150 s do instante da recolha, e às 18:38
não houve recolha. **A identificação do avião da foto continua em aberto.**

Nota de expectativa: no voo recto o erro real mediano é **211 m** e o p90 **3,59 km** —
o resíduo de **371 m** da foto (0,21 NM) fica logo acima da mediana. Ou seja: "era outro
avião, na mesma aerovia, 0,2 NM ao lado" é estatisticamente **banal**, não uma
coincidência forçada.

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
milissegundo): mediana **211 m**, p90 **3,59 km** → é o **percentil ~60**. Não é um
caso extremo: em ~4 de cada 10 passagens o desvio é maior do que este.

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

---

# Calibração no dispositivo: o que a app já recolhe

Foi construído exatamente o que faltava acima. Tudo local (localStorage), nada vai à
base de dados nem à rede, e o utilizador controla cada ficheiro.

## 1. Registar fixos seguidos (`src/lib/calib.ts` + painel em Aviões)

- **Janela curta**: 5 / 10 / 20 / 30 min (por omissão 10). O vigia passa a pedir de
  **10 em 10 s** em vez de 45 s. Expira e desliga-se sozinha.
- **Orçamento**: só acelera com saldo saudável na fonte (`remaining > 150` ou
  desconhecido); com saldo curto mantém o intervalo normal. Cada pedido extra é uma
  invocação de função na Netlify — 10 min a 10 s são 60 invocações, dentro do plano Free.
- **Grava** `icao24, callsign, posTime, lat, lon, alt, track, speed, vrate, recebido`
  (dedupe por `icao24+posTime`, tecto de 8 000 linhas).
- **Exporta no formato do export do Neon** → `verify/calibBacktest.ts` lê-o sem mudanças
  e reporta "base de dados (segundos)" com pares de ~10 s:

  ```
  npx tsx verify/calibBacktest.ts fixos-calibracao-2026-12-28.json --obs 38.7535,-8.9565,60
  ```

## 2. Registo de previsões (`src/lib/predLog.ts`)

Cada previsão que chega ao disco (ou à orla, ou a um local alternativo ao alcance) fica
com o retrato completo: instantes previstos, separação, raio, erro, confiança, distância,
**e o fixo que a gerou** (posição, rumo, velocidade, altitude, instante, idade), mais o
local e as definições. Sem o fixo o registo não serviria para recalibrar — é o campo que
permite repetir a previsão fora da app.

Depois do momento previsto o painel pergunta **Vi / Não vi / Não olhei**. A terceira opção
não é decoração: quem não estava a olhar não é prova contra a previsão, e misturá-lo com
"não vi" empurraria o `errorModel` para o lado errado.

- Tecto 400 linhas (≈250 kB), 3 respostas por passagem (corrigível), remoção individual;
- Export JSON (com o fixo aninhado, para reprocessar) e CSV (29 colunas planas, `;`);
- Import JSON para juntar dois dispositivos (dedupe pela mesma regra de 30 s);
- Testes: `verify/predLogCheck.ts` — P1–P6 (retrato, dedupe, resposta, tecto, ficheiros,
  filtro) e C1–C4 (gravação, expiração, tecto; **integração**: corre mesmo o
  `calibBacktest` sobre um fixture exportado e exige Δt ≈ 10 s).

## 3. O que isto permite medir a seguir

Com uma sessão de 10 min num dia movimentado saem ~2 000 fixos e ~200 pares de 10 s —
suficiente para responder à única pergunta que falta: **a banda de 60 s do `errorModel`
cobre o erro real no horizonte que a app usa?** A resposta muda (ou não) o `growth` e o
piso de 60 m, com dados, não com opinião.

---

# Terceira vaga: a primeira sessão de calibração (506 fixos a 10 s)

Sessão real de **8,3 min** (2026-12-27, 19:14:57 → 19:23:15 UTC), feita com o painel novo:
**506 fixos · 17 aeronaves · intervalo mediano 10,3 s** (p10 9,8 / p90 10,8) · mediana de
32 fixos por aeronave. O modo calibração funcionou exatamente como desenhado.

```
npx tsx verify/calibBacktest.ts fixos-calibracao-2026-12-27.json --obs 38.7535,-8.9565,60
```

## Correção que estes dados obrigaram a fazer

O harness procurava o δ em ±5 s mesmo com hora exata. A 205 m/s, 1 s de δ são **205 m de
movimento** — a 10 s de intervalo isso é *o erro todo*, e o ajuste limitava-se a escolher o
instante que calhava melhor. Efeito: a cobertura do voo reto nestes dados subia de **83 %**
para **100 %** — fantasia. Corrigido: com hora exata, **δ = 0**. E confirma-se que não há
desvio de relógio nenhum: p5/p95 = 0/0 s em todos os 480 pares.

## Pares consecutivos (Δt 10,3 s — o regime da app)

| Grupo | n | real mediana | real p90 | modelo mediana | razão | cobertura |
|---|---|---|---|---|---|---|
| Todos | 480 | 66 m | 230 m | 134 m | 0,43× | 86 % |
| **Rumo estável (≤2°)** | **404** | **53 m** | **174 m** | 133 m | **0,40×** | **83 %** |
| Δrume 2–10° | 36 | 96 m | 157 m | 348 m | 0,35× | 100 % |
| Manobra (>10°) | 40 | 256 m | 334 m | 354 m | 0,71× | 100 % |

Nos 10 s o modelo é **2,5× conservador na mediana** (133 m vs 53 m) e cobre 83 % — o
problema não é a mediana, é a cauda.

## O número que faltava: erro por horizonte

Um fixo projetado para H segundos à frente, contra o fixo real desse instante (rumo estável,
n = 2 241 pares). É o caso da app, que extrapola **idade do fixo + horizonte** (o growth usa a
soma dos dois):

| H | n | real mediana | real p90 | modelo mediana | modelo p90 | cobertura | escala p/ 90 % |
|---|---|---|---|---|---|---|---|
| 10 s | 386 | 53 m | 173 m | 133 m | 163 m | 84 % | 1,22× |
| 20 s | 359 | 53 m | 159 m | 164 m | 194 m | 92 % | 0,90× |
| 30 s | 339 | 77 m | 230 m | 195 m | 225 m | 87 % | 1,16× |
| 45 s | 309 | 106 m | 296 m | 227 m | 256 m | 83 % | 1,26× |
| **60 s** | 283 | **118 m** | **373 m** | 258 m | 288 m | **81 %** | **1,44×** |
| 90 s | 242 | 185 m | 581 m | 323 m | 352 m | 71 % | 1,87× |
| 120 s | 191 | 285 m | 1 016 m | 413 m | 442 m | 66 % | 2,50× |
| 180 s | 132 | 398 m | 1 935 m | 540 m | 567 m | 55 % | 3,64× |

## A conclusão que isto força

O `errorModel` é um estimador de **mediana** (é 2–2,5× maior que o erro mediano real) usado
como se fosse uma **cota de confiança**. Por isso:

1. **Nunca chega a 95 %**: a cobertura do voo reto fica entre 66 % e 92 %, em qualquer
   horizonte. A banda do modelo é estreita (p90/mediana = 1,12); a realidade tem cauda
   (p90/mediana ≈ 3).
2. **O caso de 23/12 deixa de ser um mistério**: 371 m de desvio a ~65 s de extrapolação é
   *exatamente* o p90 medido aos 60 s (373 m). A app acertou na mediana e ficou ~1σ curta na
   cauda — não estava avariada, estava a ser usada no limite do que o modelo promete.
3. **Duas saídas honestas**:
   - **alargar a banda** ~1,44× (aos 60 s a cobertura ia de 81 % para 90 %). Custo: uma coroa
     de alguns minutos de arco a mais com aviões em "confiança baixa"; **não** dispara mais
     alarmes (o `AlarmOverlay` só toca com `confidence !== 'baixa'` e `entry !== null`);
   - **ou corrigir a linguagem**: a banda é "erro típico", não "limite". Menos honesto na UI.
4. A cauda aos 180 s (p90 1,9 km, cobertura 55 %) não muda nada na app — `FIX_AGE_MAX_S = 60`
   impede qualquer extrapolação dessa ordem ao vivo.
