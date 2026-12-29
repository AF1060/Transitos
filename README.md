# Trânsitos Solares e Lunares

App pessoal de previsão de trânsitos de aviões (e ISS) sobre o disco solar/lunar — frontend
Vite/React, backend Netlify Functions, Postgres.

**Versão 2.0.0** (2026-12-29) — o carimbo do build aparece em Definições (`v2.0.0 · build …`).

> **README reescrito a 2026-12-11.** Documenta as alterações feitas na sessão de dez de 2026 e o
> que resta a fazer. O conteúdo anterior (migração da Zite, instruções de deploy, limitações
> originais) continua no histórico do ficheiro:
> `git log -p --follow README.md`.

---

## Alterações feitas (sessão de dez 2026)

### 1. Auditoria numérica das fórmulas — `verify/`
- Novo harness **`verify/transitCheck.ts`** (16 secções: corpo, topocêntrico, raio angular,
  interpolação, projeção, geodesia, previsão, offset, ECEF, ISS, geoid/refracção, curvas) e
  relatório **`verify/REPORT.md`**. Todos os runs ficam em `verify/results-*.txt`.
- Correções encontradas e aplicadas:
  - **Frame sidéreo**: `bodyEcefKm` usava GMST — passou a **GAST** (equação dos equinócios,
    ±17″); era um desvio sistemático de ~0,004–0,005° em azimute.
  - **Entrada/saída sub-milissegundo**: `predict()` interpola o instante exato do alinhamento
    (Δ = 0,0 ms contra a referência independente nas 3 secções sintéticas).
- Auditoria completa em `verify/REPORT.md` (16 secções verdes, 0 REVER).

### 2. Comparação com outras apps — `verify/COMPARE.md`
- Fórmulas confrontadas com **Deliaz/plane-transit** (código-fonte — referência principal),
  **Transit Chaser** (documentação) e **PhotoTools+** (só nível de features — login-walled).
- **`verify/refractionImpact.ts`** quantifica o gap de refracção para Portugal (0,13–0,19° a
  elevações baixas → 1–3 s de erro de trânsito).
- Levantamento priorizado **P1–P7** em `verify/COMPARE.md` §5 — P1–P5 implementados (abaixo).

### 3. P1 — Datum geodésico (EGM96)
- **`src/lib/geoid.ts`** (+ espelho `netlify/functions/_geoid.ts`): `LatLon.alt` (nível do mar) é
  convertido para o elipsoide com o geoide EGM96 (≈ +53 m Lisboa, +55 Porto, +47 Faro).
- `obsEcef()` usa o datum correto; `alt_baro` (ADS-B) recebe +N; `alt_geom` (GNSS, já elipsoidal)
  é preferido; `hAbove` pré-filtra aviões abaixo do observador.
- Antes disto, um avião com `alt_geom` a 20 km era desenhado ~0,15° (meio raio do disco) alto.
- Encaixa com a feature existente de altitude do observador (Definições → Localização).

### 4. P2 — Refracção atmosférica diferencial
- `bodyTopo` devolve a posição **aparente** do Sol/Lua (elevação geométrica + refracção total,
  Saemundsson/Meeus); avião e ISS só recebem a **fracção** do ar por baixo deles (`refrShare`,
  refractividade exponencial, escala 8 km: 6 % a 1 km, 43 % a 10 km).
- Locais alternativos (`centerSites`) e faixas (`offsetBand`) inclinam-se pela mesma diferencial.
- "A refracção cancela-se" estava errado: 0,05° a 10° de elevação, 0,13° a 3° → trânsitos
  baixos atrasados 1–3 s. Validado na secção S15; modelo usado por plane-transit em campo.

### 5. P3 — Curvas de voo e manobra
- **`turnRate()`** (janela 12 s, ≥0,3 °/s, balanço ≥2°, teto ±4 °/s) alimentado por histórico
  por avião em `AircraftContext.ingest`; `planeAt` voa um **arco de 12 s** e depois segue reto
  na direção atingida (chord 2,951 km vs 3,000 km reto — verificado).
- **Flag de manobra** (salto de rumo >4° ou de vr >3 m/s) → crescimento da incerteza
  **3 → 25 m/s** e aviso **⚠ manobra** na lista e no detalhe.

### 6. P4 — Higiene de latência do feed
- Fix repetido idêntico → mantém-se o `posTime` **mais antigo** (latência só torna um fix mais
  novo; jitter até ±1 s ≈ ±250 m).
- **Desvio relógio feed↔nós**: mínimo de 10 min de (`agora − feed.now`), clamp −0,3…5 s,
  somado ao `posTime` — sempre na direção "mais antigo".
- **Gate `FIX_AGE_MAX_S = 60`** dentro de `predict`: com >60 s, o avião continua visível no
  radar mas a previsão é suprimida (não se adivinha 45 km de fantasma).
- Prioridade justificada: a latência do feed é o maior erro real medido pelo plane-transit.

### 7. P5 — Incerteza e confiança
- **`errorModel(dt, v, range, idade, manobra)`** = `atan2(60 + gs·0,3 + growth·(idade+dt), range)`
  com growth 3 m/s (reto) / 25 m/s (manobra) — ancoras: 0,258° a 30 km, t=0.
- **Trust por idade do fix**: <6 s **alta**, <15 s **média**, senão **baixa** — apresentado na
  lista e no detalhe ao lado das estimativas.
- Banda "perto" passa a `sep ≤ r + errDeg` **por amostra** (banda a crescer com o horizonte);
  a margem fixa de 2° saiu da classificação — `settings.marginDegrees` fica só como anel visual
  "Orla do disco" nos diagramas. Trânsito continua nominal (`sep ≤ r`).

### 8. Recolha externa + Postgres externo (cabe no plano Free)
- `collectSightings` perdeu o `config.schedule` da Netlify **e o `END_AT`** — passa a ser
  despertado por um scheduler externo (cron-job.org ou GitHub Actions) com segredo
  (`X-Cron-Token`); recusa tudo sem token.
- `_db.ts` deixou a Netlify Database (consumo por créditos incompatível com o Free) e passou a
  `pg` + `DATABASE_URL` — Supabase ou Neon, mesma interface `db.sql`. Detalhes na secção
  **"Recolha externa"** abaixo.

### 9. Calibração no dispositivo (previsões + fixos seguidos)
Faltava medir o `errorModel` no regime que a app usa ao vivo (10–60 s): a base de dados só
tem pares a ~300 s. Duas peças novas, **só neste dispositivo** (localStorage, sem rede nem
base de dados), no painel *Calibração* da página Aviões:

- **Registo de previsões** (`src/lib/predLog.ts`) — cada previsão que chega ao disco/à orla
  fica com o retrato completo **e com o fixo que a gerou** (posição, rumo, velocidade,
  altitude, instante, idade), para se poder recalcular fora da app. Depois do momento, três
  respostas: **Vi / Não vi / Não olhei** (a terceira evita contaminar o modelo com quem não
  estava a olhar). Tecto 400 linhas; export JSON/CSV; import para juntar dispositivos.
- **Gravação de fixos** (`src/lib/calib.ts`) — janela de 5/10/20/30 min em que o vigia pede
  de **10 em 10 s** em vez de 45 s (só acelera com saldo saudável na fonte; expira sozinha;
  tecto 8 000 linhas). O export sai no **mesmo formato do export do Neon**, por isso
  `verify/calibBacktest.ts` lê-o sem alterações.
- **Harness corrigido** (`verify/calibBacktest.ts`): aceitava só pares com Δt ≥ 20 s e
  procurava o δ em ±90 s — em dados com hora exata isso ia buscar o movimento real do avião
  (δ ≈ Δt) e escondia o erro. Agora Δt ≥ 5 s (20 s no export ao minuto) e δ em ±5 s
  (±60 s no export ao minuto). Números da calibração revistos em
  `verify/CALIBRACAO-EWG1KG.md`.
- Testes: `verify/predLogCheck.ts` (P1–P6, C1–C3 e um teste de **integração** C4 que corre
  o backtest sobre um fixture exportado e exige Δt ≈ 10 s).
- **Primeira sessão real** (2026-12-27, 8,3 min): **506 fixos · 17 aeronaves · intervalo
  mediano 10,3 s**. Nos 10 s o erro real é **53 m** (banda do modelo: 133 m) com **83 %** de
  cobertura; aos 60 s o real p90 é **373 m** contra 288 m de banda (**81 %**), aos 120 s
  **66 %**. Conclusão: o `errorModel` é um estimador de **mediana** (2–2,5× conservador) a
  ser usado como cota — nunca chega aos 95 %. O desvio de 371 m do caso de 23/12 é
  exatamente o p90 aos 60 s. Detalhe em `verify/CALIBRACAO-EWG1KG.md` §Terceira vaga.

### 10. Ruído no radar: só o que pode tapar o disco (2026-12-11)
O radar e a lista enchiam-se de aviões que **nunca** poderiam cruzar o disco: um a 114° de
azimute (do outro lado do céu) ou a levantar de um aeroporto a 2° de elevação com o Sol a 30°.
A causa era o filtro `isInteresting`: bastava existir um **local alternativo** ao alcance de
condução (`maxTravelKm`) para a previsão entrar — e a informação de "onde valia a pena
conduzir" era lida como "vai passar aqui".

- **`NEAR_SEP_DEG`** (`src/lib/aircraft.ts`): uma previsão só interessa se passar a menos
  desse ângulo do centro do disco **daqui**. A 15° (valor de 2026-12-11) a elevação do avião já
  tem de ser quase a do corpo — é a condição física do trânsito (mesma direção no céu), com
  folga para o erro do modelo (~3° aos 60 s). **Passou a 8° em 2026-12-29** (secção 16).
- O registo de previsões, o alarme e o radar passam a usar `isNearDisc`; os locais
  alternativos continuam a existir, mas **escondidos** atrás de uma caixa na página Aviões
  ("Incluir aviões que só passam noutro local").
- **Radar rodado 180°** (`src/lib/radar.ts`): **Sul no topo, Este à esquerda, Oeste à
  direita** — é o céu visto de frente, por isso o movimento aparente do Sol (nasce à
  esquerda, culmina no topo, põe-se à direita) lê-se da esquerda para a direita. A projeção é
  uma rotação, não um espelho: o azimute continua a crescer no sentido horário.
- Os pontos do radar passam a ser uma **silhueta de avião com o nariz no rumo** (a cauda já
  não é um traço); esbatida quando não interessa, maior quando interessa. (Desde 2026-12-29 a
  silhueta é só para quem passa na banda; o resto são pontos — secção 16.)
- Testes: **`verify/radarDiscCheck.ts`** (R1–R6: pontos cardeais, sentido de rotação, nariz do
  avião, escala uniforme, silhueta, limite dos 15°) e `verify/predLogCheck.ts` P6 actualizado
  com o caso concreto "114° do disco a levantar do aeroporto → não interessa".

### 11. Um aviso por passagem (2026-12-11)
O mesmo avião alarmava e era registado **várias vezes**, com graus diferentes, ao longo de
alguns minutos. Duas causas independentes, as duas com a mesma raiz: uma previsão viva
**afina-se a cada fixo novo** (2 s), e `closest`/`entry` derivam dezenas de segundos.

- **Alarme** (`aircraftAlarmKey`, `src/lib/alarm`/`aircraft.ts`): a chave era
  `air-<icao24>-<Math.round(entry/60000)>` — cada afinação que mudasse de minuto parecia um
  avião novo, e voltavam o som, a voz, a notificação e o banner. Agora é
  `air-<icao24>-<alvo>`: **uma passagem = um aviso**. A hora prevista pode afinar à vontade.
- **Registo de previsões** (`SAME_PASS_WINDOW_MS = 15 min`): a dedupe só olhava para os 30 s
  do `closest`; aos 90 s de deriva nascia **outra linha para o mesmo avião** (e outra pergunta
  "vi / não vi"), com outros graus. Agora a mesma aeronave/alvo dentro da janela é a mesma
  passagem: a linha é **actualizada no lugar** quando a estimativa muda de forma material
  (≥0,5°, entrada no disco, classe de confiança, instante ≥20 s), mantendo `id` e
  `createdAt` — a resposta continua a valer.
- Testes: `verify/predLogCheck.ts` P2 (deriva de 120 s → uma linha; 40 min → passagem nova;
  actualização no lugar mantém o id) e P7 (chave do alarme estável, muda com avião e alvo).
- **Congelamento no acontecimento** (corrigido a 2026-12-28, com um export real na mão): a
  actualização no lugar podia reescrever a linha **depois** da hora prevista, quando o mínimo
  da janela passa a ser o próprio instante presente — a linha perdia o que tinha dito antes e
  passava a mostrar a reapreciação (no export de 28/12 uma linha dizia 3,54° porque fora
  reescrita 34 s depois do acontecimento). Agora, quando `(entry ?? closest) <= agora`, a
  linha não é tocada: o que o utilizador responde é sobre a previsão que existia **antes**.
  `createdAt` passa a ser o instante do retrato guardado (o `id` é que identifica a passagem),
  o que mantém `fixAgeS` coerente — antes um retrato afinado ficava com um `createdAt` antigo
  e um `fixAgeS` de outro instante.

### 12. Subida/descida na previsão — e o avião que aterra (2026-12-11)
**Sim**, a altitude é extrapolada: `planeAt` faz `altM + vrate·dt` (satura em 0 m). O que
faltava era o **fim da linha**. Depois de tocar no chão, a extrapolação continuava a levar o
avião ao nível do mar, a 250 m/s, durante o resto dos 10 minutos — ~30 km a deslizar pelo
terreno, como candidato a tapar um Sol baixo. Era a "notificação a 10 min de um avião em
aproximação".

- **`touchdownMs(p, groundKm)`** (`src/lib/aircraft.ts`): instante em que o avião chega ao
  chão, com o `vrate` do fixo e o terreno tomado como a altura do observador (a melhor
  referência disponível sem mapa de elevação). `null` para quem sobe, mantém, ou desce
  devagar demais para interessar; no passado para quem já está em terra.
- **`predict` trunca a janela aí**: um cruzamento que só aconteceria depois da aterragem deixa
  de existir, e um avião já em terra não é previsto de todo. As alternativas (`centerSites`)
  herdam o mesmo horizonte.
- **`shouldRecord`** (`RECORD_LEAD_S = 180`): o registo de previsões só apanha a passagem a
  menos de **3 min**. Antes registava tudo o que era "interessante" a 10 min — e o painel de
  calibração enchia-se de perguntas sobre voos que ainda podiam aterrar ou ser vetorados.
- Testes: **`verify/descentCheck.ts`** (D1–D6: aterragem, controlo nivelado que entra no
  disco a +8 min, avião que aterra antes do cruzamento → sem previsão, aterra depois →
  previsão truncada no chão, já em terra, a subir) e `predLogCheck` P8.

### 13. Respostas com direção: "não cruzou, passou acima" (2026-12-11)
O registo perguntava "vi / não vi / não olhei" — e "não vi" misturava duas coisas: **o avião
não cruzou** (a previsão estava certa) e **ninguém o viu**. Num caso real (28/12, Sol a 2,7°,
avião a 5,1° do centro) a resposta honesta era a primeira, mas não havia onde a dar.

- **Respostas**: `Cruzou` · `Não cruzou` · `Não olhei`. Ao tocar em "Não cruzou" aparecem
  cinco opções: **Acima · Abaixo · Esquerda · Direita · Não sei** (opcionais — não bloqueiam
  a resposta, e podem ser corrigidas depois).
- **Desvio com sinal** (`PlanePrediction.dRight/dUp`): `minSep` era só o módulo — sem sinal
  não se distingue "passou 3° acima" de "passou 3° abaixo". O `predict` passa a guardar o
  desvio decomposto no referencial de quem olha (`skyOffset`: x = direita, y = cima) e o
  painel mostra-o em cada linha ("passa **3,5° à direita**").
- **O que isso permite**: comparar o sinal previsto com o observado dá o **enviesamento
  sistemático** (refracção, altitude, `vrate`) — o que a magnitude sozinha não dá.
- **Fora do campo**: com a focal e o sensor das definições, o painel calcula a meia-diagonal
  do campo e marca as linhas que passam fora dele ("fora do campo (1,0°)") — 600 mm em
  Micro 4/3 dá 1,65° × 1,24°. **Decisão assumida (2026-12-11): a pergunta faz-se na mesma**,
  mesmo fora do campo — as passagens têm imprevisibilidade, um avião pode aparecer à vista
  desarmada e, com a Lua (que fica visível com luz), enquadra-se Lua e avião mesmo quando a
  passagem é fora do disco. O aviso é informativo, não um filtro.
- CSV: novas colunas `passou`, `desvio_dir_deg`, `desvio_alt_deg`. Exports antigos com
  `nao-vi` são lidos como `nao-cruzou`; linhas antigas ficam com `null` no lugar dos desvios
  (não se inventa o que não foi medido).
- Testes: `verify/predLogCheck.ts` **P9**.

### 14. Gravar deixou de atirar para "Agora" · fase da Lua · números no visor (2026-12-29)

**a) A app ia para "Agora" depois de gravar uma observação.**
Não havia `navigate` nenhum no código: a app *nunca* navegou sozinha. O que acontecia era um
**recarregamento da página** (telemóvel, separador em segundo plano) e, com ele, dois problemas
de raiz:

- `netlify.toml` não tinha *fallback* de SPA — só `/api/*`. Qualquer recarregamento fora de `/`
  (`/avioes`, `/iss`, …) dava **404** da Netlify, porque não existe ficheiro nesse caminho.
- Mesmo quando voltava a arrancar, a app começava sempre na rota inicial.

Correções: regra `/* → /index.html 200` (depois das de `/api/*`) e `LastRoute`
(`src/lib/lastRoute.ts` + `src/components/LastRoute.tsx`): a página actual fica em
`sessionStorage` e **só um recarregamento** volta a ela — uma abertura nova (ícone, link
partilhado) continua a começar em "Agora", porque aí manda o URL. Só caminhos internos são
aceites (`//host` e `https://…` são recusados). O "Guardar" da observação passou a ter
`try/catch`: se o armazenamento estiver cheio (ou modo privado), aparece um aviso em vez de o
diálogo rebentar. Testes: **`verify/navCheck.ts`** (N1–N4).

**b) Nome da fase da Lua contradizia o desenho.**
O nome saía de `Math.round(angle / 45) % 8` — oito fatias iguais do ângulo Sol–Lua. O ângulo e a
fracção iluminada não andam ao mesmo ritmo (órbita elíptica), por isso a app podia escrever
"Quarto Minguante" com **72 %** do disco aceso. Agora o nome sai da **iluminação** (o que se vê)
e a direcção (crescente/minguante) do ângulo — `moonPhaseName()` em `src/lib/astro.ts`, espelhado
em `netlify/functions/_astro_legacy.ts` (paridade verificada). Testes:
**`verify/moonNameCheck.ts`** (M1–M4, inclui um ano inteiro a cada 6 h: nenhum nome contradiz a
iluminação). As imagens por fase continuam por pedir — se a máscara do terminador não chegar, a
alternativa é uma foto real por fase em vez de `lua.png` + máscara.

**c) Linhas numeradas no visor (ideia do utilizador, sem ser cópia).**
Cada passagem que ainda vai acontecer dentro da banda do disco leva um número — **01, 02, 03** —
com a **sua cor** (`TRACK_COLORS`: chart-2, chart-4, chart-1). O número é o **mesmo** na lista de
passagens (badge à frente do indicativo): é isso que liga o desenho à lista. Onde nos separamos da
app de referência (que põe uma etiqueta escura no início da risca):

- o número fica **no ponto exacto em que o traçado atravessa a orla** do disco (ou no ponto mais
  próximo do centro, se só passa perto) — ao lado daquilo que identifica;
- **cruza o disco**: linha cheia + dois círculos vazados na orla (entra/sai) + contagem no fim da
  etiqueta. **Passa ao lado**: tracejado, sem marcas. A diferença vê-se sem legenda;
- só **3** passagens levam número (`MAX_NUMBERED`); o resto fica como fundo, discreto — senão o
  número deixava de querer dizer nada. Testes: **`verify/numberCheck.ts`** (U1–U5).

**d) "Por onde passou?" agora é relativo à previsão.**
As quatro opções antigas (Acima / Abaixo / Esquerda / Direita) não diziam de quê — acima do
disco? do centro? — e não havia como responder "a previsão estava certa", que é a informação que
o utilizador queria dar. Passam a ser cinco, com a previsão à vista ("A previsão diz que passa
**3,5° à direita do centro**. Comparado com isso, o avião passou onde?"):
**No sítio previsto** · Mais acima · Mais abaixo · Mais à esquerda · Mais à direita · Não sei.
"Mais acima" = o erro real era menor do que o previsto. O `dRight`/`dUp` gravados continuam a ser
a medida; isto é a leitura humana dela. CSV: a coluna `passou` passa a aceitar `certo`.

### 15. Fases da Lua com as fotografias do utilizador (2026-12-29)

O visor pintava a fase por cima de uma foto de lua cheia (`public/visor/lua.png`) com uma máscara
geométrica (arco + elipse do terminador). Funcionava, mas o terminador era uma elipse ideal: sem
sombras rasantes, sem crateras a saltar na orla e com o bordo da máscara a notar-se. O utilizador
enviou **seis fotografias suas**, uma por fase, e são elas que passam a ser mostradas.

| Fase (iluminação) | Ficheiro | Notas |
|---|---|---|
| < 2 % — Lua Nova | — | disco quase negro (não há nada para fotografar) |
| > 98 % — Lua Cheia | `fases/cheia.webp` | |
| < 34 % crescente / minguante | `fases/crescente.webp` · `fases/minguante.webp` | |
| 34–66 % crescente / minguante | `fases/quarto-crescente.webp` · `fases/quarto-minguante.webp` | |
| 66–98 % crescente | `fases/gibosa.webp` | |
| 66–98 % minguante | `fases/gibosa-minguante.webp` | chegou a 2026-12-29 (a sétima foto) |

- **Recorte igual para todas**: disco de 202 px centrado, margem de céu de 1,445 × o diâmetro
  (`PHASE_PAD`) e 512 × 512 px. A margem não é decorativa: a foto roda para o limbo iluminado
  apontar ao Sol (ângulo de posição Sol–Lua), e sem margem o canto do quadrado rodava por cima do
  disco e "mordia" o limbo.
- **Sete fotos, uma por fase**: até a gibosa minguante chegar (mesmo dia), essa fase usava a
  crescente espelhada. O mecanismo do espelho continua em `phaseTransform` (`rotate(θ)
  scale(-1,1)` — no SVG o último é o primeiro a aplicar, senão a luz ia para o lado errado) mas
  **nenhuma fase o usa agora**; fica para o caso de faltar uma foto.
- **Nome e desenho não podem divergir**: `moonPhaseImage()` usa os mesmos limites de iluminação
  que `moonPhaseName()` (secção 14b). Havia um teste a confirmá-lo para um ano inteiro.
- **Peso**: as sete juntas dão **50 KB** em WebP (contra 253 KB do `lua.png`, que fica no
  repositório mas já não é usado). O visor só descarrega a fase do momento.
- Testes: **`verify/moonImageCheck.ts`** (F1–F4: mapa das fases, nome ↔ imagem num ano, ficheiros
  512 × 512 e leves, espelho depois da rotação, e a gibosa minguante com foto própria).

### 16. Banda de 8° e radar híbrido (2026-12-29)

Duas decisões do utilizador, depois de ver a app com ~100 aviões no ecrã:

**a) `NEAR_SEP_DEG = 15 → 8°`.**
A 15° a lista "vão passar frente ao disco" enchia-se de passagens que ninguém vai ver: com
600 mm o campo é 1,65°, e mesmo à vista desarmada um avião a 15° do Sol está a ~28 diâmetros
solares de distância. A 8° continua a haver folga para o erro do modelo (~3° aos 60 s) e para a
margem do disco, e **todas as passagens que o utilizador já registou continuam a entrar** (a
maior de 28/12 esteve a 5,14°). Consequência assumida: o registo de previsões deixa de gravar as
passagens entre 8° e 15° — menos matéria para calibrar, mas também menos perguntas sem
resposta. Testes: `verify/radarDiscCheck.ts` **R6** e `verify/predLogCheck.ts` **P6**.

**b) Radar híbrido: silhueta só para quem interessa, pontos para o resto.**
Com uma silhueta por avião, o ecrã de 80 km enchia-se de formas e o disco deixava de mandar. A
regra passou a ser explícita e testável — `radarSymbol(passesNearDisc)` em `src/lib/radar.ts`:
**silhueta 1,35× com indicativo** para quem entra no disco ou passa a menos de 8°; **ponto com
um traço curto do rumo** para todo o resto (o rumo continua a ler-se, sem competir com o que
interessa). A legenda foi ajustada. Testes: **R7** (novo) em `verify/radarDiscCheck.ts`.

### 17. Tamanho aparente do avião — "isto vê-se?" (2026-12-29)

O que decide se um trânsito se vê não é a distância nem a altitude: é a **envergadura dividida
pela distância**. O Sol e a Lua têm 0,54° de diâmetro; **10 % do disco** são 0,054° = **3,2′**.
Como o tamanho aparente cai com a distância, este filtro é, na prática, um filtro de distância:

| Envergadura | 10 km | 20 km | 30 km | 40 km | 60 km |
|---|---|---|---|---|---|
| A320/B737 — 35,8 m | 38 % | 19 % | 12,7 % | 9,5 % | 6,3 % |
| ATR-72 — 27 m | 29 % | 14 % | 9,6 % | 7,2 % | 4,8 % |
| B777 — 61 m | 65 % | 32 % | 21 % | 16 % | 11 % |

- **De onde vem a envergadura**: o feed (formato tar1090) manda o **tipo** em `"t"`
  (ex.: `"B738"`) e a app guardava-o num campo chamado `country` — que **nunca era lido** (o
  feed não manda país). Passou a chamar-se **`typeCode`** e alimenta a tabela
  `WINGSPAN_M` (`src/lib/planeSize.ts`, 58 tipos). Tipos desconhecidos usam o valor típico de
  um narrowbody e ficam marcados (`known: false`) — a UI mostra "≈".
- **Onde se vê**: na lista de passagens ("12 % do disco · A320 (35,8 m)"), no detalhe do voo
  ("Tamanho aparente") e no painel de calibração.
- **Decisão (etiqueta suave, 2026-12-29)**: **nada é escondido**. As passagens abaixo de 10 %
  aparecem marcadas **«difícil de ver — X % do disco»** e **não contam para a calibração** — um
  "não vi" num risco de 4 % não é erro do modelo. Com teleobjectiva um avião a 6 % ainda se vê
  atravessar, e um filtro duro teria escondido passagens como as de 28/12 que confirmaram o
  modelo.
- **No registo**: `PredLogEntry.sizePct` (o diâmetro do disco usado é o **daquele instante** —
  a Lua varia ~10 % entre apogeu e perigeu) e nova coluna `tamanho_disco_pct` no CSV. Linhas
  antigas ficam com `null`, não se inventa.
- Testes: **`verify/sizeCheck.ts`** (W1–W5: tabela, matemática, limite dos 10 %, integração com
  `predict()`, registo/CSV/JSON e compatibilidade com exports antigos).

### 18. Observações ligadas às previsões — e "cruzou o disco?" (2026-12-29)

O registo de observações e o registo de previsões descreviam a **mesma passagem** sem se
conhecerem: a observação guardava indicativo, hora, altitude e "vi/não vi"; a previsão guardava a
geometria e ficava à espera de uma resposta no painel. Em 29/12 o utilizador confirmou três
passagens lunares **pela observação** — e o painel continuou a dizer "não olhei" nas três.

- **Ligação (`predLog.answerFromObservation`)**: ao gravar uma observação, procura-se a linha do
  registo com o **mesmo avião e alvo** e o instante previsto a **≤ 60 s** (a previsão afina a
  cada fixo, não se compara ao milissegundo). Se a linha ainda não tiver resposta, fica
  respondida (`vi` se o utilizador viu, `nao-cruzou` se não); **nunca sobrepõe** uma resposta
  dada à mão no painel — quem respondeu lá sabe mais. O `id` da linha fica gravado na observação
  (`predId`), para se ver o par nos dois sentidos.
- **«Por onde passou?» na observação** (`Observation.crossed` = `disco` | `lado` | `null`): em
  29/12 **só uma das três** passagens cruzou o disco (TOM54E a 0,10° do centro); as outras duas
  passaram a 0,16° e 0,35° **da orla**, ainda enquadráveis com a Lua ao lado. Sem esta pergunta,
  as três contavam como trânsitos e a estatística mentia. A pré-selecção vem da previsão
  ("passa ao lado" se não há entrada no disco) e o utilizador corrige se o céu disser outra coisa.
- **A observação passa a levar a medida** (`Observation.geom`): separação mínima, **desvio com
  sinal** (`dRight`/`dUp`), raio do disco, distância, tamanho aparente e **idade do fixo** — mais
  o `typeCode`/cor da previsão. O CSV das observações ganhou as colunas `cruzou`, `sep_min_deg`,
  `desvio_dir_deg`, `desvio_alt_deg`, `raio_deg`, `distancia_km`, `tamanho_disco_pct`,
  `fixo_idade_s` e `previsao_id`. Linhas antigas continuam a ser lidas (campos opcionais).
- **Correcção da regra de calibração** (a da secção 17 estava errada para as passagens pequenas):
  `usableForCalibration` — **fixo > 60 s não conta** (o erro medido seria do fixo, não do
  modelo); **passagem < 10 % do disco e não vista não conta** ("difícil de ver"); **um "vi"
  conta sempre**, mesmo a 6,5 % — as três passagens de 29/12 estavam a 6,5–6,9 % e foram todas
  vistas com teleobjectiva. O painel mostra o motivo (`notUsableReason`) e o CSV das previsões
  ganhou a coluna `usavel_calibracao` (`1`/`0`).
- Testes: **`verify/obsCheck.ts`** (O1–O6).

### 19. Versão 2.0 e carimbo do build — e a banda na calibração (2026-12-29)

**a) Versão 2.0.0 e carimbo do commit.**
A Netlify, quando entram commits seguidos no mesmo ramo, **dispensa os deploys antigos**
("Deploy skipped for sollua — a new one was scheduled for the same branch"). Sem carimbo ficávamos
a adivinhar se o telemóvel já tinha a versão nova. Agora:

- `package.json` e `src/lib/version.ts` dizem **2.0.0** (o teste garante que não divergem);
- o `vite.config.ts` injeta o **SHA do commit** (`COMMIT_REF`, que a Netlify dá ao build) como
  `__COMMIT_REF__`; fora de um build vale `local`;
- **Definições → Sobre** mostra `v2.0.0 · build fddc8e9` (7 caracteres) e explica o que fazer se
  o carimbo for mais velho do que o último commit.
- Testes: **`verify/versionCheck.ts`** (V1–V3). Verificado no build: com
  `COMMIT_REF=testabc1234 npm run build` o bundle contém o SHA; sem a variável, `local`.

**b) Fora da banda não se pergunta "por onde passou".**
O TAM8149 (29/12) entrou no registo com uma estimativa inicial dentro da banda e **derivou para
22,34° do centro** — o painel perguntava "por onde passou?" a uma passagem que não tem resposta
possível. Agora `usableForCalibration`/`notUsableReason` têm uma terceira razão (**fora da banda
de 8°**) e o botão "Não cruzou" deixou de abrir a escolha de direção nesses casos (a linha pode
na mesma ser respondida e fechada). Testes: **`verify/obsCheck.ts`** O5.

### 20. Deploy sem gastar builds da Netlify (2026-12-29)

A conta Netlify ficou **sem créditos de build**: os últimos deploys não seguiram. Produção
continua a funcionar (o último deploy bom fica no ar), só não recebe as alterações novas — o
`main` está à frente do site.

**O que ficou por publicar**: #44 (observações ligadas às previsões, «cruzou o disco / passou ao
lado», medida guardada) e #45 (versão 2.0.0 + carimbo do build). Chegam juntos no próximo deploy
bem-sucedido.

**a) Deploy a partir do computador, sem builds da Netlify.** O CLI constrói **localmente** e
envia os ficheiros já prontos — não consome minutos de build. As variáveis de ambiente
(`DATABASE_URL`, etc.) ficam guardadas no site e são usadas tal equal.

1. Instalar o Node 20 (nodejs.org) se ainda não houver.
2. `npm install -g netlify-cli`
3. `netlify login` → abre o browser → *Authorize*.
4. `git clone https://github.com/AF1060/Transitos.git` e `cd Transitos`.
5. `netlify link` → escolher **"Use current git remote origin"** → site **sollua**.
6. `npm ci`
7. `netlify deploy --prod`  ← constrói localmente (lê o `netlify.toml`) e publica **web + funções**.
8. Confirmar: **Definições → Sobre** deve mostrar `v2.0.0 · build <sha>`. (O cartão só existe a
   partir do #45 — se ainda não aparecer, o deploy não chegou.)

Se a Netlify recusar o upload por falta de créditos, não há nada a fazer além de esperar pelo
reinício do ciclo.

**b) Não usar "arrastar a pasta `dist`" para Deploys.** Um deploy manual só de estáticos **não
leva `netlify/functions`** — o coletor de passagens, `/api/getAircraft`, as definições no servidor
e as estatísticas deixavam de responder.

**c) Reduzir o consumo futuro.**

> **Correcção (2026-12-29, depois de ver a página de configuração)**: os *deploy previews* **já
> estavam desligados** (*Don't deploy pull requests*) e os *branch deploys* limitados à produção.
> Portanto o consumo foi **um build de produção por merge** — ~45 nesta sessão — e não builds de
> preview. A poupança tem de vir de **menos merges** e de **não construir quando o commit só mexe
> em documentação** (ver §22).

- Juntar alterações: menos commits em `main` = menos builds. (O trabalho continua a chegar por PR;
  só se evita o "merge a cada meia hora".)

### 21. Estudo do "modo poupança" (2026-12-29)

**Pergunta**: com a conta Netlify em créditos operacionais (produção bloqueada), vale a pena um
modo de poupança na app?

**Resposta, com os números do próprio painel *Observability* do projecto** (última hora, site
`sollua`): **107 pedidos**, **2,4 MB** de banda, *functions* 45,8 % e *non-browser* 18,7 %. Ou
seja: o tráfego da app é **irrelevante** — 2,4 MB/hora dá ~1,7 GB/mês, muito abaixo de qualquer
limite. **O que gastou os créditos foram os builds**: ~45 PRs, cada um com um *deploy preview* e
um build de produção que ninguém usava (a lista de deploys mostra os três últimos `Skipped`).

**O que NÃO se fez** (e porquê): abrandar o radar. `POLL_MS = 45 s` e a regra
`FIX_AGE_MAX_S = 60 s`: um fixo de 45 s já está a 15 s do limite — passar o radar para 90 s
invalidaria as calibrações (fixo velho) e podia perder passagens que aparecem sem aviso. Seria
trocar funcionalidade por uma poupança de ~2 MB/dia. Fora de questão.

**O que se fez** (poupança sem perder nada):

1. **`src/lib/netCache.ts`** — cache *stale-while-revalidate* das respostas da API:
   * `/api/getSettings` → cópia válida **5 min**; guardar definições actualiza a cópia;
   * `/api/getIssTle` → cópia válida **6 h** (antes: um pedido por cada abertura da app);
   * cópia velha aparece **já** no ecrã e é renovada atrás; se a rede falhar, fica a cópia
     (nunca se fica sem nada); o `catch` de 5 dias do TLE continua a existir.
2. **Rotas** — a estatística (agregação no Postgres) deixou de ser pedida **com o separador
   escondido**; ao voltar, actualiza logo.
3. **`netlify.toml`** — cabeçalhos de cache: `/assets/*` `immutable` 1 ano (o nome leva o hash),
   `/visor/*` e ícones 30 dias, `index.html` `no-cache` (senão o telemóvel ficava preso numa
   versão antiga depois de um deploy).

**O que só tu podes fazer** (e é o que realmente conta): desligar os *deploy previews* e os
*branch deploys* — ver §20. Sem isso, cada PR continua a gastar um build.

**Interface nova da Netlify (2026)**: a configuração do site passou a **Project configuration**
(barra lateral esquerda, na página do projecto), não "Site configuration". Caminho:
**Project configuration → Build & deploy → Branches and deploy contexts** → *Deploy previews*:
**Don't deploy pull requests**; *Branch deploys*: **None**. O consumo está em **Cloud compute**
(barra lateral) e o ciclo de facturação no seletor de equipa → **Billing**.

**Testes**: `verify/savingsCheck.ts` (S1–S8).

### 22. Não construir quando o commit só mexe em documentação (2026-12-29)

Confirmado na página *Branches and deploy contexts*: **Deploy Previews: Don't deploy pull
requests** e **Branch deploys: Deploy only the production branch**. Logo, o que custa é **um
build de produção por merge** — e vários PRs desta sessão só mudaram o README.

`netlify.toml` ganhou uma regra `[build] ignore`:

```
git diff --quiet $CACHED_COMMIT_REF $COMMIT_REF -- . ':(exclude)*.md' && [ "$CACHED_COMMIT_REF" != "$COMMIT_REF" ]
```

A Netlify **dispensa o build quando o comando sai com 0**. Lido ao contrário: só salta quando
*nenhum* ficheiro fora dos `.md` mudou **e** as referências são diferentes. Duas salvaguardas
deliberadas:

- a segunda condição evita o caso perigoso de **build sem cache** (`CACHED_COMMIT_REF` ==
  `COMMIT_REF`): aí o `git diff` vem vazio, mas o build **tem** de correr;
- se o comando falhar por qualquer razão (git ausente, ref inválida), a Netlify **constrói** —
  a regra falha sempre para o lado seguro.

**Testes**: `verify/netlifyCheck.ts` (N0–N6) executa a regra **a sério**, num repositório git
temporário: doc → skip · doc em subpasta → skip · código → build · sem cache → build · código+doc
→ build · e ainda a estrutura do `netlify.toml` (publish/functions/Node 20, ordem dos redirects
com a SPA **depois** de `/api/*`, cabeçalhos de cache).

### 23. Plano até 27 de Janeiro de 2027 (deploys bloqueados)

**Data dada pelo utilizador**: os créditos de build repõem-se a **27/01/2027**. Até lá a Netlify
mantém **production deploys** parados (os sites publicados continuam no ar).

**Estado**: `main` está **seis commits à frente** do site (#44 → #48). O site em produção funciona
com o código do #43 (radar híbrido, banda de 8°, tamanho aparente). Nada está partido.

**Regras para este mês**

1. **Um PR por tema**, não um por alteração — cada merge é uma tentativa de build.
2. **`main` sempre verde**: `tsc -b`, `npm run build` e os 18 harnesses antes de cada merge. Um
   erro que chegue a `main` só se descobre... em produção, e produção está bloqueada.
3. Nada que **exija verificação em produção** para estar correcto (ex.: mudanças de deploy,
   domínios, variáveis de ambiente).
4. Commits só de documentação são dispensados pelo `ignore` da §22 — não gastam build.

**Ver o que está novo já, sem gastar créditos**: `netlify dev` corre o site **no próprio
computador** (com as funções e as variáveis do site, que o CLI vai buscar sozinho):

```
cd $HOME\Desktop\Transitos-main\Transitos-main
netlify dev
```

Abre `http://localhost:8888` — é o código de `main`, com o diálogo "Registar observação" novo, o
«Por onde passou?» e o carimbo em Definições. `Ctrl+C` para parar. Nota: os dados guardados no
navegador do PC são outros (as observações do telemóvel ficam no telemóvel).

**Checklist do dia 27/01**

1. Netlify → site `sollua` → **Deploys** → **Trigger deploy** → **Deploy site**
   (ou, no PC, `netlify deploy --prod`).
2. **Definições → Sobre** deve mostrar `v2.0.0 · build <SHA do main>` — se mostrar `local` ou nada,
   o deploy não chegou.
3. **Aviões**: confirmar a banda de 8°, o tamanho aparente ("N % do disco") e o radar híbrido.
4. Observar uma passagem e registar: o diálogo deve mostrar a previsão no topo e perguntar
   **«Por onde passou?»**; a linha correspondente no painel de calibração fica respondida (não
   "não olhei").
5. Exportar o CSV das observações e confirmar as **16 colunas** (`cruzou`, `sep_min_deg`, …,
   `previsao_id`).

### 24. Alargamento do `errorModel` (2026-12-29) — decisão "opção A"

**Motivo.** O backtest antigo (n = 2241) dava **84 %** de acertos a 10 s, **81 %** a 60 s e **66 %** a
120 s: a 120 s a banda prometia mais do que cumpria.

**O que foi medido, com a exportação real da base** (`verify/calibBacktest.ts` sobre
`…neondb_2026-12-27….json`, n = 816 pares; 260 amostras por horizonte, rumo estável):

| horizonte | antes (60 m · 0,3·v · 3 m/s) | depois (45 m · 0,15·v · 8 m/s) |
|---|---|---|
| 10 s | 93 % | 93 % |
| 30 s | 77 % | 100 % |
| 60 s | 80 % | 93 % |
| 90 s | 68 % | **91 %** |
| 120 s | 53 % | **91 %** |
| 180 s | 51 % | 69 % |

(`escala p/ 90 %` a 90 s = 0,97 e a 120 s = 0,99: a banda ficou praticamente calibrada onde as
previsões reais se decidem.)

**Porque não ficou nos valores da proposta.** A opção A apresentada (piso 75 m, k 0,35,
growth 5 m/s) foi medida primeiro: 82 % a 90 s e 74 % a 120 s, mas **100 % a 10–45 s** — o piso e
o termo 0,3·v estavam a exagerar onde o erro real mediano é de 70–110 m. Trocou-se piso por
crescimento: **45 m + 0,15·v + 8 m/s** (manobra 30 m/s). A forma final é a que o próprio dado
pediu; a direcção (alargar para o horizonte longo) é a que foi aprovada.

**Alarmes.** O `AlarmOverlay` filtrava `entry !== null && confidence !== 'baixa'`. Como
`entry !== null` **implica** `confidence !== 'baixa'` (sep ≤ r ⇒ sep ≤ r + err), o filtro passou a
ser só `entry !== null` — comportamento de hoje preservado, e a banda mais larga deixa de poder
multiplicar alarmes de passagens que vão falhar por 2°. **Não** muda o trânsito nominal.

**Testes**: `verify/timingCheck.ts` — S2 com os novos `errS` (0,33 s reto; 6,93 s manobra+55 s) ·
S5 com a tabela antes→depois e as constantes · **S6** com a invariante em que os alarmes se
apoiam (cruzamento ⇒ nunca "baixa"), num avião a 25 km na linha de vista do Sol.

### Estado da verificação (2026-12-11)
| Check | Resultado |
|---|---|
| `tsc -b` | ✅ |
| `vite build` | ✅ |
| Typecheck das funções Netlify | ✅ |
| Harness `verify/transitCheck.ts` (16 secções) | ✅ 0 REVER, 19 OK — `verify/results-recheck.txt` |
| `verify/predLogCheck.ts` (P1–P6, C1–C4) | ✅ (2026-12-11) |
| `verify/skyPathCheck.ts` (K0–K5, 4 locais × 5 dias × 2 corpos) | ✅ (2026-12-11) |
| `verify/radarDiscCheck.ts` (R1–R6) | ✅ (2026-12-11) |
| `verify/descentCheck.ts` (D1–D6) | ✅ (2026-12-11) |
| `verify/calibBacktest.ts` sobre 5 731 fixos + fixture de 10 s | ✅ |
| `verify/navCheck.ts` (N1–N4, volta à página depois de recarregar) | ✅ (2026-12-29) |
| `verify/moonNameCheck.ts` (M1–M4, nome da fase vs iluminação, ano inteiro) | ✅ (2026-12-29) |
| `verify/numberCheck.ts` (U1–U5, numeração das passagens) | ✅ (2026-12-29) |
| `verify/moonImageCheck.ts` (F1–F4, fotos da fase) | ✅ (2026-12-29) |
| `verify/radarDiscCheck.ts` R6–R7 (banda de 8°, símbolo do radar) | ✅ (2026-12-29) |
| `verify/sizeCheck.ts` (W1–W5, tamanho aparente) | ✅ (2026-12-29) |
| `verify/obsCheck.ts` (O1–O6, observações ligadas às previsões) | ✅ (2026-12-29) |
| `verify/versionCheck.ts` (V1–V3, versão 2.0 e carimbo do build) | ✅ (2026-12-29) |
| `verify/savingsCheck.ts` (S1–S8, cache de respostas/stale-while-revalidate) | ✅ (2026-12-29) |
| `verify/netlifyCheck.ts` (N0–N6, `netlify.toml` e a regra `ignore`, executada a sério) | ✅ (2026-12-29) |
| Restantes harnesses (`ephem`, `phase`, `libParity`, `skyPath`, `radarDisc`, `descent`, `timing`, `transit`) | ✅ (2026-12-29) |

Branch **`arena/7158b987-transitos`** pushed (`3025d58` trabalho completo + `2584ca4` recheck);
tag de segurança **`backup/pre-merge-3025d58-final`** no GitHub.

---

## Recolha externa — como activar (cron-job.org)

A função `collectSightings` já **não tem agendamento próprio na Netlify** (`config.schedule`
removido) nem **`END_AT`** — passou a ser despertada de fora, com segredo. Motivo: o cron nativo
1×/minuto 24/7, somado à Netlify Database acordada continuamente, rebentava os 300 créditos/mês
do plano Free. A interface das funções não mudou — só a forma como são acordadas e onde está a BD.

### 1. Base de dados externa (obrigatória)

A Netlify Database ficou de fora (o seu consumo por créditos não cabe no Free com nenhuma
cadência). Escolhe uma — o código é igual para as duas, liga por `DATABASE_URL`:

| | **Supabase Free** (recomendado) | **Neon Free** |
|---|---|---|
| Cadência segura no cron-job.org | **`*/5 * * * *`** (5 min) | **`*/15 * * * *`** (15 min) |
| Porquê | sem medição de compute; a BD só pausa aos 7 dias sem actividade (o cron evita) | 100 CU-h/mês: aos 5 min a BD nunca dorme (≈182 CU-h ❌); aos 15 min fica ≈72 CU-h ✓ |
| Armazenamento | 500 MB (folgado: ~5–10 MB/mês) | 1 GB |
| Backups | não — faz um `pg_dump` de vez em quando | restore 6 h + 1 snapshot manual |

Passos (qualquer uma): criar conta → criar projecto → copiar a ligação **do pooler**
(`postgresql://…`, com `sslmode=require`) → na SQL Editor, correr **por ordem**
`netlify/database/migrations/0001_init.sql` e depois `0002_observer_altitude.sql`.

### 2. Variáveis de ambiente na Netlify

Em **Site configuration → Environment variables**:
- `DATABASE_URL` — a ligação copiada no passo 1;
- `CRON_TOKEN` — segredo novo: `openssl rand -hex 24`. Nunca commitar.

### 3. Testar a função

```bash
curl -s -H "X-Cron-Token: <CRON_TOKEN>" https://<site>/api/collectSightings
```

Esperado: `{"results":[…]}` (com `"skipped"` quando não há nada a recolher — é normal).
`401` = token em falta ou errado. Sem `CRON_TOKEN` definido, a função recusa tudo.

### 4. Criar o job no cron-job.org (gratuito, sem cartão)

1. Regista-te em <https://cron-job.org> e confirma o email.
2. **Create Cronjob** e preencher:
   - **URL**: `https://<site>/api/collectSightings`
   - **Request method**: GET
   - **Custom headers**: `X-Cron-Token: <CRON_TOKEN>`
   - **Schedule**: `*/5 * * * *` (Supabase) ou `*/15 * * * *` (Neon)
   - **Time zone**: `Europe/Lisbon`
3. **Save** → **Test run** → confirmar resposta 200 com `"results"`.
4. Em **Notifications**: activa aviso por email quando falhar (sem isso, o job só é suspenso
   após 25 falhas seguidas e demoras a reparar).
5. **Enable**. Feito — a recolha volta a correr sozinha, ao ritmo escolhido.

### Alternativa: GitHub Actions

Repo público = grátis, sem limite de minutos:

```yaml
# .github/workflows/collect.yml
name: collect sightings
on:
  schedule:
    - cron: '*/5 * * * *'   # GitHub usa UTC — ajusta à janela que quiseres
  workflow_dispatch:
jobs:
  collect:
    runs-on: ubuntu-latest
    steps:
      - run: curl -fsS -H "X-Cron-Token: ${{ secrets.CRON_TOKEN }}" https://<site>/api/collectSightings
```

Guarda `CRON_TOKEN` em **Settings → Secrets and variables → Actions**. Aviso: workflows
agendados são **desactivados após 60 dias sem actividade no repo** — por isso o cron-job.org é
a opção principal (e o GitHub Actions não tem `*/1` livre… o mínimo dele é 5 min, igual aqui).

### Custos resultantes (Netlify Free = 300 créditos)

| Componente | Créditos/mês |
|---|---|
| Interactivo (1–2 h/dia de app aberta) | ~60–80 |
| Recolha externa `*/5` (`*/15`) | ~35 (≈12) |
| Deploys de produção (15 cada, ~2/mês) | ~30 |
| Banda + pedidos web | ~4 |
| **Total** | **≈ 110–150 ✓ dentro do Free** |

---

### Badge "Powered by Netlify" (menu do telemóvel)

A Netlify injeta um iframe fixo ("Powered by Netlify", canto inferior direito) em
projetos Free **criados depois de 19 ago 2026** — inclui este. No telemóvel cobria o
menu inferior e impedia cliques. Medidas:

1. **Desligar oficialmente** (funcionou neste projeto,2026-12-11): Netlify → projeto →
   **Project configuration → General → Powered by Netlify badge → Off** — efeito na
   próxima petição, sem redeploy.
2. **Layout que respeita o badge** (rede de caso volte): `--netlify-badge-h` em
   `src/index.css` (hoje **0px**; era60 px enquanto o badge esteve ligado) reserva
   espaço e o menu inferior em `Layout.tsx` flutua acima do badge;
   `#nl-badge-frame { z-index: 20 }` mantém diálogos e menu por cima dele.

## O que resta a fazer

### Imediato
- [ ] **Activar a recolha externa** — passos 1–4 da secção "Recolha externa" acima:
      `DATABASE_URL` + `CRON_TOKEN` na Netlify, migrações na BD escolhida e job no cron-job.org.
- [ ] **Merge da branch em `main`** — fast-forward, zero conflitos (o `main` não avançou).
      Pendente da confirmação do utilizador; PR de uma clicagem:
      <https://github.com/AF1060/Transitos/pull/new/arena/7158b987-transitos>
- [ ] **Verificar em produção na Netlify** — único teste real que falta: recolha externa,
      base de dados e chamadas ADS-B a partir da rede da Netlify (o build e o empacotamento
      já estão testados).

### Melhorias em aberto (ver `verify/COMPARE.md` §5)
- [ ] **P6 — Calibração em campo**: registar previsões vs observações reais por local/sessão
      (log de passes) para calibrar o offset sistemático e medir o erro real. É o maior salto
      restante — os modelos P1–P5 são fiáveis, mas sem observações não há correção sistemática.
- [ ] **P7 — Raio aparente do Sol** (cosmético): usar o diâmetro aparente real (≈0,533°) em vez
      do fixo 0,525° — afeta só a estimativa visual da largura do disco.

### Pendências técnicas herdadas da migração
- [ ] Validação de entradas das funções não portada da Zite (`zod`): só `await req.json()` direto.
- [ ] IP de saída partilhado do serverless: a adsb.fi pode continuar a devolver 403
      (a chave FlyItalyADSB deve resolver na prática).
- [ ] Sem login — decisão assumida (app pessoal, URL não partilhado).

### Limitações de modelo assumidas
- Locais alternativos assumem a mesma altitude do ponto de observação (terreno real noutro
  sítio pode diferir); depressão do horizonte não aplicada (depende do terreno envolvente).
- Refracção usa o modelo standard (Saemundsson/Meeus) sem pressão/temperatura locais —
  a calibração de campo (P6) poderá absorver o resíduo.
