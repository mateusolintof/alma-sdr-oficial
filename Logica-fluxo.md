# MARIANA — Lógica do Fluxo (Fonte da Verdade)

> **Este arquivo é a FONTE DA VERDADE da LÓGICA:** o que o sistema PRECISA fazer e, principalmente, **POR QUÊ**. Não é guia técnico nem espelho dos workflows.
>
> **🔒 Regra de ouro:** se o fluxo no n8n **divergir** daqui, **o FLUXO está ERRADO** e deve ser corrigido pra bater com esta lógica — nunca o contrário. Não ajuste este doc pra refletir um fluxo quebrado.
>
> **Companheiros:** `PONTOS-DE-ATENCAO.md` = onde o fluxo hoje diverge desta lógica · `TECNICO.md` = como está montado no n8n (IDs, nós, schema) · `docs/contracts/` = regras de montagem (normalização, identidade, callables, máquina de team) · `CLAUDE.md`/`AGENTS.md` = regras de trabalho.

---

## 1. O Norte

A **Mariana** é uma **SDR conversacional humanizada** da **Agência Alma** (agência digital full-service, qualquer nicho). É um **produto conversacional**, não um robô de roteiro: conduz uma conversa consultiva real, com propriedade sobre marketing, adaptando-se ao lead. **Nunca se apresenta como IA.** Trabalha para a Alma e qualifica leads para o **Marco** (o closer, humano, que conduz e fecha a call de 30 min).

**O problema:** leads inbound precisam ser atendidos na hora, 24/7, qualificados **pelo fit**, sem fila e sem gastar o tempo do closer com curioso. A Mariana automatiza topo+meio do funil com qualidade de gente e entrega ao Marco só o que está quente, já com contexto. **Esse é o ROI: proteger o tempo do Marco.**

**O objetivo:** transformar uma mensagem fria em **call agendada** com lead qualificado e **dossiê pronto** — de forma humana — e, quando o lead não engaja, **nutri-lo** até converter ou desqualificar.

## 2. Princípios (invariantes + porquê)

- **Estado = posse = team do Chatwoot.** Quem "é dono" da conversa naquele momento define se a IA age. Porque um único eixo de estado (a posse) é mais simples e à prova de erro do que flags espalhadas — menos lugar pra dessincronizar.
- **A posse é lida fresca e precisa estar sempre sincronizada** (ver §3.2). Porque vários atores decidem com base nela — não só a mensagem que chega.
- **Chatwoot é o transport único** de mensagens. Porque um só caminho de entrada/saída elimina divergência de estado e duplicação de integração com a Meta.
- **O agente conversa e ESCREVE o contexto** (via suas capacidades/tools); o fluxo **injeta** esse contexto de volta na conversa. Porque o que persistir, quando enriquecer, quando agendar é **julgamento de conversa** — pertence ao agente, não a um roteiro fixo.
- **O conhecimento da Alma (RAG) é *pull*:** o agente busca quando a conversa precisa. Porque despejar tudo sempre polui o raciocínio; buscar sob demanda mantém a resposta precisa.
- **O prompt é o diferencial:** ele ensina o agente a USAR o contexto (adaptar, nunca recitar dado cru, distinguir confirmado de inferido). Porque a régua é qualidade conversacional — não "o nó rodou".

## 3. Regras de negócio

### 3.1 Gate por posse
A IA só atua quando a conversa é do **team da Mariana (6)**. Em qualquer outro team ela silencia, mesmo que o lead continue mandando mensagem.

| Team | Significado | IA |
|---|---|---|
| **6** | Lead sendo qualificado pela Mariana | **Ativa** |
| **7** | Ação humana requerida (Marco assume, pediu humano, compliance, preço fora de alçada) | Off |
| **8** | Acompanhamento passivo (call agendada, pós-call, nurture) | Off |
| **9** | Desqualificado | Off |

**Por quê:** a posse é a chave única que liga/desliga o agente. Sem isso, IA e humano pisariam um no outro.

### 3.2 Sincronizar a posse (mesmo quando muda fora da conversa)
A posse pode mudar **sem o lead mandar mensagem** — o Marco assume a conversa, ou uma label é aplicada. O Chatwoot sinaliza essa mudança. **O sistema precisa reagir e re-sincronizar a posse na hora.**

**Por quê:** "estado = posse = team" só vale pra quem chega via mensagem. Quem decide agir **lendo o estado por conta própria** (a nutrição, a abordagem proativa) fica **cego** à mudança que o lead não disparou — e acaba agindo sobre um lead que o humano **já assumiu**. Por isso a posse tem que sincronizar toda vez que muda, não só quando chega mensagem.

### 3.3 Qualificação por fit (sem score rígido)
Qualifica **por comportamento**, não por número fechado:
- **Interesse + fit mínimo** (quer crescer, tem como investir/operar) → conduz pra call.
- **"Não agora"** → follow-up + fechamento gentil.
- **Sem fit / sem condição** → desqualifica, com fechamento humano antes.

ICP amplo: **qualquer nicho** que queira crescer. **Pelo fit, não pelo segmento.** Por quê: a Alma atende qualquer vertical; filtrar por segmento perderia bons leads.

### 3.4 Agendar × Handoff (para onde a conversa vai)
Duas saídas distintas do team 6, com destinos distintos:
- **Agendar** (lead qualificou e marca a call) → sucesso → **team 8**, lead marcado qualificado.
- **Handoff** (precisa de humano ou encerra) → **team 7** (pediu humano / preço fora de alçada / conteúdo sensível / qualificado p/ o Marco) ou **team 9** (desqualificado, com fechamento humano antes).

**Por quê:** agendar e passar pro humano são intenções diferentes — uma é conversão, a outra é entregar/encerrar. Misturá-las confunde o estado e o Marco.

### 3.5 Follow-up (cadência de nutrição)
Quando o lead não engaja: cadência **D+1 / D+3 / D+7 / mensal**, esfriando o ritmo.
- **Janela de 24h da Meta:** dentro → mensagem livre; fora → **template aprovado (HSM)**. Por quê: é regra da Meta — fora da janela só template passa.
- **Horário comercial:** envia em horário útil; fora disso, reagenda. Por quê: respeito ao lead e à imagem da Alma.
- **Só nutre quem ainda é da Mariana (team 6)** e não pediu opt-out. Por quê: não perseguir quem o Marco assumiu nem quem pediu pra parar.

### 3.6 Opt-out (LGPD)
Lead pede pra parar → marcado como "não contatar"; a partir daí, nenhuma mensagem proativa. Por quê: lei + respeito; insistir queima a marca.

### 3.7 Enriquecimento
Quando o lead dá o **@Instagram** (ou site), o agente dispara a pesquisa (perfil, posts, site, análise visual) e ela produz:
- o **`summary`** (enxuto, pro agente personalizar a conversa), e
- o **`dossiê`** (rico, pro Marco), cada um com um nível de **confiança**.

Se o lead está ativo e a confiança é suficiente, manda uma **mensagem proativa** personalizada. Se a confiança é baixa, **não** vira gancho — o agente só segue conhecendo o lead. **Por quê:** contexto real personaliza a conversa e adianta o Marco; mas afirmar coisa sem dado sustentado quebra a régua de qualidade (anti-alucinação).

### 3.8 Idempotência e batching (conceito)
- **Idempotência:** o mesmo evento nunca é respondido duas vezes; uma falha no meio é reprocessada. Por quê: o transporte entrega "pelo menos uma vez" — sem isso, lead receberia respostas dobradas.
- **Batching:** mensagens picotadas em rajada viram **um** turno (espera um silêncio antes de responder). Por quê: a Mariana responde à ideia completa, não a cada fragmento — soa humana.

## 4. Máquina de estados (posse)

```mermaid
stateDiagram-v2
    [*] --> Novo
    Novo --> T6: chega no fluxo
    T6 --> T6: follow-up (não agora)
    T6 --> T8: agenda a call
    T6 --> T7: handoff (humano / preço / compliance)
    T6 --> T9: desqualificado
    T8 --> T6: agendamento cancelado
    T7 --> [*]
    T9 --> [*]
```

Todo lead nasce em **6**. Só sai por ação concreta: agendar (→8), handoff (→7) ou desqualificação (→9). O opt-out é ortogonal: silencia a IA sem mudar o team.

## 5. Jornada do lead

```mermaid
flowchart TD
    START["Lead inbound"] --> CH{"Canal"}
    CH -->|WhatsApp| T6["Team 6 · Mariana qualifica"]
    CH -->|Formulário| HSM["HSM boas-vindas"] --> T6
    T6 -->|dá @Instagram| ENR["enriquecimento → (proativo)"] --> T6
    T6 -->|fit + agenda| T8["Team 8 · Acompanhamento"]
    T6 -->|"não agora"| FUP["cadência D1/D3/D7/mensal"]
    FUP -->|responde| T6
    FUP -->|silêncio| COLD["esfria"]
    T6 -->|sem fit| T9["Team 9 · Desqualificado"]
    T6 -->|humano / preço / compliance| T7["Team 7 · Atendimento humano"]
```

- **Qualifica e agenda:** WhatsApp → T6 → agenda → T8. *(sucesso)*
- **"Vou pensar":** T6 → follow-up; responde → volta a T6; some → esfria.
- **Formulário:** HSM boas-vindas → T6 → segue como acima.
- **Enriquecimento proativo:** dá o @ cedo → pesquisa → (se ativo e com confiança) mensagem proativa → conversa mais rica.
- **Desqualificado:** T6 → sem fit → fechamento humano → T9.
- **Precisa de humano:** T6 → pediu humano / preço / compliance → T7.

## 6. Capacidades do agente

O agente conduz a conversa e age por **capacidades** (tools), decidindo **quando** usar cada uma — não há roteiro fixo:

| Capacidade | Quando / por quê |
|---|---|
| **Salvar dados do lead** | A cada dado novo descoberto — pra personalizar e entregar ao Marco |
| **Pesquisar perfil** | Assim que o lead dá o @Instagram/site — pra enriquecer o contexto |
| **Buscar conhecimento (RAG)** | Pra qualquer fato sobre serviços/preço/processo — nunca inventa |
| **Agendar a call** | Quando o lead qualifica e quer marcar |
| **Follow-up** | Quando qualificou mas é "não agora" |
| **Handoff pro Marco** | Pediu humano / preço fora de alçada / conteúdo sensível / desqualificado |
| **Aplicar label/atributo** | Marcar a conversa pro time humano filtrar |

**Diretriz do prompt:** humana, consultiva, PT-BR, mensagens curtas, uma pergunta por vez, trata pelo primeiro nome, pede o @ e o objetivo cedo, nunca promete resultado nem cita valor, nunca diz que é IA.
