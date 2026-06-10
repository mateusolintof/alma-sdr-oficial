# MARIANA — Pontos de Atenção (fluxo vivo × lógica)

> Onde o fluxo no n8n **diverge** da lógica de `Logica-fluxo.md`. **A lógica é a correta; o fluxo é que está errado e deve ser corrigido.** Não apague um item porque "o fluxo não tem" — o fluxo não ter é justamente o gap a fechar.
>
> Cada item: **lógica violada · por que importa · estado atual (verificado) · status.**

---

## Abertos

### [2026-06-10] V-X — divergências de coerência cross-workflow (read-only, 10 WFs)

> A espinha está coerente (gate lê DB, posse nos dois lados, lead_facts↔attrs, summary↔dossie, taxonomia de events). Achados remanescentes, por severidade:

- **D-1 (ALTA, arquitetural — verificar em RUNTIME):** o Inbound (`Resolve State`) faz `current_team_id = COALESCE($9, stored, 6)` onde `$9 = team_id_payload` (de `conv.meta.team.id`) — **o payload do Chatwoot sobrescreve o `current_team_id` do DB a cada `message_created`**. É o espelhamento Chatwoot→DB e está **correto SE** `meta.team` vier sempre populado/autoritativo. **Risco:** se algum `message_created` trouxer `meta.team` ausente/defasado/default, corrompe o gate da IA (auto-cura via `Sync Team` no `conversation_updated`, mas há janela). **Ação:** capturar um webhook real e confirmar que `meta.team` vem certo em toda mensagem — só isso fecha como PASS/FAIL. Não editar antes de saber.
- ~~**D-2**~~ **RESOLVIDO 2026-06-10** (ver Resolvidos): Calendar reordenado DB-first.
- ~~**D-4**~~ **RESOLVIDO 2026-06-10** (ver Resolvidos): Pesquisador reseta `status='error'` em falha.
- **D-5 (BAIXA):** `Save Partial` do Pesquisador grava `conversation_summaries.summary` mas **pula** `Write Contact Dossier` → Chatwoot `dossie` diverge do DB nesse branch.
- ~~**D-6**~~ **RESOLVIDO 2026-06-10** (ver Resolvidos): 3 INSERTs de events agora FK-safe.
- **D-7 (BAIXA/observabilidade):** Calendar não emite `appointment_cancelled`/`appointment_rescheduled` (o ESTADO é escrito certo; só o event-log é cego a cancelamento/remarcação).

### [2026-06-10] Não há wiring que SETA `do_not_contact` (opt-out do lead não é capturado) — gate de reativação do Followup

- **Lógica violada:** o lead pode pedir pra parar de receber mensagens; isso precisa virar `contacts.do_not_contact=true` pra ser respeitado. Hoje o flag é **lido/respeitado** em 4 lugares (Inbound `Gate`→`opt_out`, Inbound `Resolve State`, Pesquisador `Proactive Guard`, Followup `Pick Eligible`), mas **NENHUM nó o ESCREVE**.
- **Por que importa:** quando o `Followup_Scheduler` for reativado, ele manda templates **MARKETING** (e o `followup_d7` literalmente convida "caso prefira não receber mais nenhum contato…"); sem captura do opt-out, leads que pedem pra sair continuam recebendo → risco de compliance e de qualidade do número no WhatsApp.
- **Estado atual (verificado 2026-06-10, grep em 9 WFs):** o Agent (`720ctWGuuJg3EyRx`) não tem tool nem caminho que escreva `do_not_contact`.
- **Status:** ABERTO — **gate de reativação do Followup.** Recomendação: tool do Agent `marcar_opt_out(contact_id)` → callable que faz `UPDATE contacts SET do_not_contact=true` (+ `events('opt_out')`). Feature semântica do Agent (detecção de intenção), a ser feita deliberadamente.

### [2026-06-09] `Merge Labels` pode apagar labels existentes se o GET falhar (Chatwoot_Sync)

- **Lógica violada:** o `Tool_Chatwoot_Sync` é o writer único de labels — aplicar/remover deve **preservar** as demais. Hoje `Get Current Labels` tem `neverError:true`; se a API do Chatwoot falhar, `current` cai pra `[]` e o `Set Labels` (POST) **substitui o conjunto inteiro** por só `labels_add` → perde as labels que o time humano usa pra filtrar.
- **Por que importa:** observabilidade/handoff humano dependem das labels; uma falha transitória do GET não pode zerar o estado visível ao time.
- **Estado atual (verificado V-C):** latente — `Merge Labels` faz `current = $input.first().json.payload || []`; sem o GET, vira `[]`. Não há guard de "GET ok antes de regravar".
- **Status:** ABERTO (não-bloqueante; candidato a uma próxima passada — ex.: pular o `Set Labels` quando o GET não retornou 200, ou só aplicar diff aditivo).

### [2026-06-09] `Save_Info → Load Contact CID` (SELECT) trava o fluxo se o contato não existir

- **Lógica violada:** o `salvar_info` deve sempre retornar resultado honesto ao LLM (`{ok, saved_keys, ignored_keys}`). O nó `Load Contact CID` é um `SELECT` que retorna **0 linhas** se o `contact_id` não existir → para o fluxo **antes** do `Done` (sem `alwaysOutputData`), e o agente fica sem retorno.
- **Por que importa:** caminho de borda (contato stale/recém-criado); na prática o `contact_id` é injetado de linha real, então quase nunca dispara — mas é uma parada silenciosa possível.
- **Estado atual (verificado V-C):** latente, protegido só pelo contrato upstream.
- **Status:** ABERTO (não-bloqueante; fix trivial = `alwaysOutputData:true` no `Load Contact CID`/`Load Full Profile`, ou ramo de erro). *(Mesma família: `Calendar → Load Conv Window` SELECT sem `alwaysOutputData` pararia o create se a conversa não existir — verificado V-D, contract-protegido.)*

---

## Resolvidos

### [2026-06-10] Fonte da verdade do prompt do Agent = `systemMessage` VIVO do `Mariana SDR Agent` (02_Agent) — a call é de 30 minutos

- **Decisão fechada:** a call com o Marco é de **30 minutos**. O `systemMessage` vivo do nó `Mariana SDR Agent` (`720ctWGuuJg3EyRx`) diz **30 minutos** em todo lugar (identidade, convite, exemplos) e o `Build Context` do Calendar (`durationMinutes:30`) bate com isso — **vivo e booking consistentes em 30**.
- **Fonte da verdade:** o `systemMessage` **vivo** é a régua do prompt. O repo é espelho e deve refletir o vivo em **dois** arquivos: `workflows/02_MARIANA_Agent.json` (campo `systemMessage`) **e** o companion `workflows/02_MARIANA_Agent.system-prompt.txt` (mesmo texto, quebras de linha reais, sem o `=` inicial). **Re-exportar os dois do vivo sempre que divergirem** (regra `workflows/`). Toda leitura/citação de prompt sai do vivo (ou do `.txt` recém-exportado), nunca de cópia antiga.
- **Estado atual (verificado 2026-06-10):** vivo == `02_MARIANA_Agent.json` == `.system-prompt.txt`, **byte-a-byte** (18455 chars; "30 minutos" 5×, "45min" 0×). Em sync desde os commits `6cb137c` (prompt real 30min) + `b76508d` (.txt legível). O "45min" que apareceu numa leitura inicial veio do snapshot defasado `0c9c2a4` (pré-atualização), não do vivo — confirmado por git.
- **Status:** RESOLVIDO/consistente — entrada de **convenção**: prompt se lê do vivo; repo (`.json` + `.system-prompt.txt`) se re-exporta quando diverge.

### [2026-06-10] Calendar: `Get FreeBusy` quebrava o `list_slots` — 3 causas (resourceLocator por expressão + `resource`/`operation` faltando + 0 itens em agenda livre) — bugs PRÉ-EXISTENTES, achados por teste real

- **Sintoma:** 1º teste real (`mode=list_slots`, lead sem e-mail) → execução #3066 `error` no nó **`Get FreeBusy`**: *"Calendar parameter's value is invalid. This is likely because the URL entered is incorrect"* (no `extractValue` do resourceLocator).
- **Causa-raiz (DUAS, descobertas em sequência por execução real):**
  1. **`operation` faltando** em `resource` não-default: `Get FreeBusy` tinha `resource:'calendar'` sem `operation` → caía no default `create`. (Resolvido, mas era **só metade**.)
  2. **A real e persistente — o campo `calendar` era EXPRESSÃO** (`={{ $('Build Context')...calendarId }}`) nos 4 nós. O `extractValueRLC` do n8n roda a **regex do modo na string CRUA do valor, SEM avaliar a expressão** (confirmado no fonte `packages/core/.../extract-value.ts`). O modo **`id`** do `calendar` tem regex que **exige e-mail** (`...@dominio`) → tanto a **expressão** quanto um literal `primary` no modo `id` **falham**. O modo **`list`** **não tem regex**. Por isso o erro reincidiu no `Create Event` (exec #3117/#3125) mesmo com o `operation` já corrigido.
- **Fix REAL (live, REST PUT — re-verificado):** **`calendar` → modo `list`, valor literal `primary`** (`{__rl,mode:'list',value:'primary',cachedResultName:'primary'}`) nos 4 nós googleCalendar (= o que a UI gera ao escolher o calendário da lista; sem regex no caminho). + `resource`/`operation` explícitos (fix #1). Attendees D1 e reorder D2 intactos.
- **Status:** o erro `"Calendar parameter's value is invalid"` está **estruturalmente eliminado** (modo `list` não chama `executeRegexExtractValue`). **Não exercido em runtime ainda:** a validade do OAuth da credencial `google_calendar` (o erro sempre estourava ANTES da chamada ao Google) — se o token estiver expirado, daria um erro **diferente** (auth), não esse.
- **Lição:** resourceLocator (`__rl`) **NUNCA** deve ter valor por **expressão** quando o modo tem regex (`id`/`url`) — o n8n casa a regex no texto cru. Usar modo **`list`** com literal, ou um valor que case a regex do modo.
- **3ª causa — falha SILENCIOSA (achada no teste do `schedule_meeting`, 2026-06-10):**
  - **Sintoma:** `list_slots` volta **vazio** mesmo com a agenda do Marco **livre** — sem erro nenhum.
  - **Causa:** `Get FreeBusy` (operation `availability`, `outputFormat:bookedSlots`) **emite 0 itens** quando não há período busy → a branch principal **morre** antes do `Compute Available Slots`/`Response Slots` (mesma família "nó que retorna 0 linhas/itens **PARA** o fluxo").
  - **Fix (live, REST PUT — verificado em runtime, commit `c0d6e27`):** `alwaysOutputData:true` no `Get FreeBusy` → sempre flui 1 item; o `Compute` já trata `bookedSlots || []` e calcula os slots a partir de booked vazio. Execução real pós-fix: `list_slots` → **3 slots `{label, slot_iso}` reais** da agenda.
  - **À prova de regressão:** se alguém recriar/refatorar o `Get FreeBusy`, **re-aplicar `alwaysOutputData:true`** — é comportamento específico do n8n que some fácil num rebuild e não dá erro (só esvazia o `list_slots`).

### [2026-06-10] V-X tail — ordem de escrita DB-first + FK-safety + durabilidade do enriquecimento (D-2, D-4, D-6)

- **D-2 (Calendar DB-first):** reordenado p/ escrever o team no **DB ANTES** do Chatwoot, espelhando o Handoff (gate fail-safe). Create: `Persist → Set Team Cache(DB=8) → Apply Label+Team(Chatwoot) → ...`; Cancel: `Cancel Mark → Cancel Set Team Cache(DB=6) → Cancel Remove Label → ...`. Nenhum nó lê a saída dos nós de team (reorder seguro).
- **D-6 (events FK-safe):** `Calendar.Log Scheduled Event` + `Inbound.Log Silent Error` + `Inbound.Log Duplicate Skipped` agora resolvem `conversation_id` via `(SELECT id FROM conversations WHERE id = NULLIF(btrim($1),'')::uuid)` (id stale → NULL, não aborta).
- **D-4 (enriquecimento error-reset):** `onError:continueErrorOutput` nos 8 nós de risco do Pesquisador → novo `Mark Enrich Error` (`UPDATE enriquecimento SET status='error'` + `events('enrichment_error')` FK-safe). Órfão `running` vira `error` na hora (re-enriquecível) + observabilidade. Happy-path intacto, SQL validado em rollback.

### [2026-06-09] Lead não recebia convite de calendário; `lead_id` vestigial no Calendar (P0-4, Cluster D)

- **Lógica violada:** o agente coletava `lead_email` e o trigger do Calendar o declarava, mas o `Create Event` **nunca** usava — só o Marco tinha o evento; o lead não recebia convite. E `lead_id` era declarado no trigger sem nenhum nó usá-lo (o `Persist Agendamento` resolve o lead por `conversation_id`).
- **Como foi resolvido (live, V-D PASS 5/5):** decisão do dono = convite **só pro lead** (`sendUpdates:'externalOnly'`). `Build Context` passou a computar `attendees = leadEmail ? [leadEmail] : []` (regex valida o e-mail; vazio/malformado → `[]`, evento criado sem convidado, sem quebrar o booking — confirmado no código-fonte do nó que exige array de strings). `Create Event.additionalFields` ganhou `attendees` (expr→array) + `sendUpdates:'externalOnly'`. `lead_id` removido do trigger (o resolvido pelo `Persist` permanece). Ressalva runtime: a resolução da expr-de-campo→array só fecha 100% com 1 booking real (padrão idêntico já roda no `Apply Label + Team`). Ver `docs/PLANO-AUDITORIA-AGENT.md`.

### [2026-06-09] Callables sem Validate Input / sem `{ok:false}` / `events` faltando / event-writes não FK-safe (P1-1/2/3, Cluster C+H)

- **Lógica violada:** o contrato de callable (`docs/contracts/callables.md`) exige, em **todo** sub-workflow: nó **Validate Input** como 1º nó pós-trigger (inputs crus normalizados/validados num lugar só), saída **`{ok:false,error}`** em falha de negócio (o LLM lê e ajusta a fala), e `events` nas transições. 5 callables divergiam (cada um lia o trigger por conta própria, retornava só `{ok:true}`, e Tool_DB/Enrich não gravavam evento).
- **Como foi resolvido (live, REST PUT, verificado V-C 5/5 PASS):**
  - **Tool_DB** (`i3taPBbO9FXre3NB`): `action` morto removido (single-purpose); `Validate Input`; `Seed Followup` virou **1 statement CTE** que sempre retorna 1 linha (`lead_found`/`seeded`/`already_scheduled`) e grava `events('followup_seeded')` atômico; `Done` distingue `lead_not_found` (ok:false) de `already_scheduled` (ok:true,seeded:false) de `seeded`. **(fecha Cluster H.)**
  - **Enrich** (`tfvYiYNvLy9E2vJs`): `Validate Input` (4 inputs); `Normalize IG` removido → **normalização de IG vira fonte única no Pesquisador** (`Build Targets`); `events('enrichment_started'|'enrichment_skipped')` nos ramos certos; guard null-safe + janela 15min; `Fire Pesquisador` segue async (`waitForSubWorkflow:false`); `Done` → `{ok,enriched,reason}`.
  - **Chatwoot_Sync** (`vue9B9uKlP4pmFvO`): `Validate Input` (6 inputs) + gate `Input Valid?`; os 7 nós passaram a ler do Validate (não mais do trigger); `assignee_user_id` deixou de ser input morto (honrado, com fallback documentado team→assignee `6→4 Mariana / outros→2 Marco`); `Build Response` → `{ok,error}`.
  - **Handoff** (`fm9yChgcrPXd95e9`): `Log Handoff Event` blindado contra FK (`conversation_id` via subquery → id real ou NULL), uniformizando o padrão event-write FK-safe dos 3.
- **Verificação:** SQLs validados em `BEGIN…ROLLBACK` (seed, edge uuid vazio/fake, FK-safe); verificador cego **V-C** confirmou Validate/`{ok:false}`/events/queryReplacement-array nos 5 + whitelist do `salvar_info` idêntica ao vocabulário do prompt. Ver `docs/PLANO-AUDITORIA-AGENT.md`.

### [2026-06-09] `set_label_and_attr` reatribuía team/agente numa chamada "só label" (P0-1)

- **Lógica violada:** a tool `set_label_and_attr` era declarada "opcional, só marca a conversa, nunca afeta a lógica" — mas passava `team_id:0`/`assignee_user_id:0` fixos e o gate `Has Assignment?` do `Tool_Chatwoot_Sync` usava `string/notEmpty` (que `0`→`"0"` passa), disparando `POST /assignments` com `team_id:0` e `assignee_id:2`. Feria "posse = team" (`maquina-de-estado.md`).
- **Como foi resolvido:** removida a tool `set_label_and_attr` do Agent (`720ctWGuuJg3EyRx`) — labels úteis já saem determinísticas do handoff (`handoff_done`/outcome) e do calendar (`agendado`). Gate `Has Assignment?` em `vue9B9uKlP4pmFvO` trocado para numérico `team_id > 0`. Verificado por subagente cego (V-A, 4/4 PASS). Pendência de contrato do Sync (Validate Input + `{ok:false}`) tratada no Cluster C. Ver `docs/PLANO-AUDITORIA-AGENT.md`.

### [2026-06-09] Posse não é sincronizada quando muda fora da conversa

- **Lógica violada:** a posse (team) precisa ser respeitada sempre que muda — inclusive **sem** o lead mandar mensagem (o Marco assume a conversa, ou aplica uma label). Ver `Logica-fluxo.md` → "Sincronizar a posse".
- **Por que importava:** quem decide agir **lendo o estado por conta própria** (nutrição, abordagem proativa) ficava **cego** à mudança que o lead não disparou → agia sobre lead que o humano já assumiu.
- **Como foi resolvido:** o Inbound v2 (`w6WRHPOamLdayxaY`) trata `conversation_updated` numa rota própria → nó `Sync Team` grava `conversations.current_team_id` (idempotente). Além disso o gate passou a ler a posse do **DB** (reconciliada de `team_id_payload` no `Resolve State`), não mais do payload — então move manual do Marco entra na hora e a nutrição enxerga. Subscrição do webhook Chatwoot reduzida a `message_created` + `conversation_updated`. Cutover 2026-06-09.

---

*(Novo ponto = nova seção em "Abertos", no mesmo formato. Quando corrigido: mover pra "Resolvidos" com a data.)*
