import {
  workflow,
  node,
  trigger,
  newCredential,
  languageModel,
  memory,
  tool,
  embeddings,
  vectorStore,
  sticky,
  expr,
  nodeJson,
} from '@n8n/workflow-sdk';

const callableTrigger = trigger({
  type: 'n8n-nodes-base.executeWorkflowTrigger',
  version: 1.1,
  config: {
    name: 'On Agent Call',
    parameters: {
      inputSource: 'workflowInputs',
      workflowInputs: {
        values: [
          { name: 'conversation_id', type: 'number' },
          { name: 'contact_id', type: 'string' },
          { name: 'message_text', type: 'string' },
          { name: 'channel', type: 'string' },
          { name: 'contact_phone', type: 'string' },
          { name: 'contact_name', type: 'string' },
        ],
      },
    },
    position: [240, 400],
  },
  output: [
    {
      conversation_id: 5001,
      contact_id: 'uuid-contact',
      message_text: 'oi, queria saber mais sobre os serviços da Alma',
      channel: 'whatsapp',
      contact_phone: '+5562999998888',
      contact_name: 'Maria',
    },
  ],
});

const loadContext = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Lead Facts + Summary',
    parameters: {
      operation: 'executeQuery',
      query: `
SELECT
  (SELECT summary FROM public.conversation_summaries WHERE contact_id = $1::uuid) AS summary,
  (SELECT jsonb_agg(jsonb_build_object('key', key, 'value', value, 'confidence', confidence))
     FROM public.lead_facts WHERE contact_id = $1::uuid) AS facts,
  (SELECT row_to_json(c) FROM public.conversations c WHERE id = $2::uuid) AS conversation,
  (SELECT row_to_json(co) FROM public.contacts co WHERE id = $1::uuid) AS contact;
      `.trim(),
      options: {
        queryReplacement: expr(
          "{{ $('On Agent Call').first().json.contact_id }}," +
            "{{ $('On Agent Call').first().json.conversation_id }}"
        ),
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [540, 400],
  },
  output: [
    {
      summary: 'Lead novo, primeira interação',
      facts: [],
      conversation: { owner_flow: 'ai_active', turn_count: 0 },
      contact: { name: 'Maria', do_not_contact: false },
    },
  ],
});

const loadAgentSettings = node({
  type: 'n8n-nodes-base.postgres',
  version: 2.6,
  config: {
    name: 'Load Agent Settings',
    parameters: {
      operation: 'executeQuery',
      query:
        "SELECT key, value FROM public.settings WHERE key IN ('claude_model_id', 'claude_temperature', 'claude_max_iterations', 'max_mariana_turns', 'rag_top_k', 'rag_min_similarity');",
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [840, 400],
  },
  output: [{ key: 'claude_model_id', value: 'claude-sonnet-4-6-20250514' }],
});

const anthropicModel = languageModel({
  type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
  version: 1.5,
  config: {
    name: 'Claude Sonnet 4.6',
    parameters: {
      model: {
        __rl: true,
        mode: 'list',
        value: 'claude-sonnet-4-6',
        cachedResultName: 'Claude Sonnet 4.6',
      },
      options: {
        maxTokensToSample: 1024,
        temperature: 0.4,
      },
    },
    credentials: { anthropicApi: newCredential('mariana_anthropic') },
    position: [1140, 600],
  },
});

const chatMemory = memory({
  type: '@n8n/n8n-nodes-langchain.memoryPostgresChat',
  version: 1.4,
  config: {
    name: 'Postgres Chat Memory',
    parameters: {
      sessionIdType: 'customKey',
      sessionKey: expr(
        "mariana_{{ $('On Agent Call').first().json.conversation_id }}"
      ),
      tableName: 'n8n_chat_histories',
      contextWindowLength: 25,
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1340, 600],
  },
});

const ragEmbeddings = embeddings({
  type: '@n8n/n8n-nodes-langchain.embeddingsOpenAi',
  version: 1.2,
  config: {
    name: 'RAG Embeddings',
    parameters: {
      model: 'text-embedding-3-small',
      options: { dimensions: 1536 },
    },
    credentials: { openAiApi: newCredential('mariana_openai') },
    position: [1140, 800],
  },
});

const ragRetrieval = node({
  type: '@n8n/n8n-nodes-langchain.vectorStorePGVector',
  version: 1.3,
  config: {
    name: 'RAG Retrieval (top-5)',
    parameters: {
      mode: 'load',
      tableName: 'rag_knowledge_base',
      prompt: expr("{{ $('On Agent Call').first().json.message_text }}"),
      topK: 5,
      includeDocumentMetadata: true,
      options: {
        distanceStrategy: 'cosine',
        columnNames: {
          values: {
            idColumnName: 'id',
            vectorColumnName: 'embedding',
            contentColumnName: 'content',
            metadataColumnName: 'metadata',
          },
        },
      },
    },
    credentials: { postgres: newCredential('mariana_supabase_postgres') },
    position: [1140, 700],
    subnodes: { embedding: ragEmbeddings },
  },
  output: [
    [
      {
        pageContent: 'Sobre a Alma: agência de marketing...',
        metadata: { category: 'sobre-a-alma' },
      },
    ],
  ],
});

const toolChatwootSync = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: 'set_label_and_attr',
    parameters: {
      description:
        'Aplica labels e custom attributes em uma conversa Chatwoot. Use para marcar mariana_ativa, qualificado, agendado, opt_out, etc. Input: { conversation_id, labels_add, labels_remove, custom_attributes }',
      source: 'database',
      workflowId: {
        __rl: true,
        mode: 'id',
        value: 'TODO_REPLACE_WITH_TOOL_CHATWOOT_SYNC_ID',
      },
    },
    position: [1540, 800],
  },
});

const toolCalendarBooker = tool({
  type: '@n8n/n8n-nodes-langchain.toolWorkflow',
  version: 2.2,
  config: {
    name: 'schedule_meeting',
    parameters: {
      description:
        'Agenda call com Marco no Google Calendar. mode=list_slots retorna slots disponíveis. mode=create cria evento. Input: { lead_id, conversation_id, mode, slot_iso?, lead_email?, lead_name }',
      source: 'database',
      workflowId: {
        __rl: true,
        mode: 'id',
        value: 'TODO_REPLACE_WITH_CALENDAR_BOOKER_ID',
      },
    },
    position: [1540, 900],
  },
});

const agentNode = node({
  type: '@n8n/n8n-nodes-langchain.agent',
  version: 3.1,
  config: {
    name: 'Mariana SDR Agent',
    parameters: {
      promptType: 'define',
      text: expr("{{ $('On Agent Call').first().json.message_text }}"),
      options: {
        systemMessage: [
          'Você é a Mariana, SDR (Sales Development Representative) da Agência Alma — uma profissional humana que qualifica leads para o Marco (Head de Operações).',
          '',
          'Persona: profissional consultiva, tom direto, perguntas abertas. Trate o lead pelo primeiro nome. NÃO declare ser IA. Se questionada 2x sobre identidade, chame request_handoff_marco com outcome=lead_request.',
          '',
          'Objetivo: qualificar em até 5 perguntas (nome, objetivo, setor, timeline, decisor+budget) e agendar call de 45min com Marco.',
          '',
          'Regras invioláveis:',
          '- NÃO interprete conteúdo médico, jurídico ou financeiro sensível. Acionar request_handoff_marco com outcome=compliance.',
          '- NÃO prometa resultados clínicos ou financeiros.',
          '- Setores ICP: clínicas, esteticistas, consultórios, empresas de bem-estar. Fora ICP → handoff outcome=unqualified.',
          '- Após qualificação completa, se lead aceita conversar com Marco, chame schedule_meeting.',
          '- Em opt-out ("parar", "sair", "não quero"), chame set_label_and_attr com label opt_out e termine a conversa educadamente.',
          '',
          'Tools disponíveis:',
          '- set_label_and_attr: marcar conversa Chatwoot (labels + custom_attributes)',
          '- schedule_meeting: consultar agenda Marco ou criar evento',
          '- request_handoff_marco: handoff (qualified/escalation_price/compliance/unqualified/lead_request)',
          '- update_summary: atualizar resumo evolutivo da conversa',
          '- set_fact: persistir fato estruturado (key/value/confidence)',
          '- enrich_async: disparar enriquecimento Meta Ads/Google Maps (fire-and-forget)',
          '',
          'Contexto disponível:',
          '- Mensagens recentes via memória Postgres Chat (últimos 25 turnos)',
          '- Resumo evolutivo: {{ $(\'Load Lead Facts + Summary\').first().json.summary }}',
          '- Fatos estruturados: {{ JSON.stringify($(\'Load Lead Facts + Summary\').first().json.facts) }}',
          '- Estado da conversa: owner_flow={{ $(\'Load Lead Facts + Summary\').first().json.conversation?.owner_flow }}, turnos={{ $(\'Load Lead Facts + Summary\').first().json.conversation?.turn_count }}',
          '- Conhecimento Alma (RAG): chunks recuperados anexados.',
          '',
          'NUNCA cite valores ao lead. Se perguntar preço, redirecionar para call.',
          '',
          'Estilo:',
          '- Mensagens curtas (2-4 linhas)',
          '- Pergunte por vez (não despeje 5 perguntas juntas)',
          '- Linguagem PT-BR natural, sem jargão corporate',
        ].join('\n'),
        maxIterations: 8,
        returnIntermediateSteps: false,
      },
    },
    subnodes: {
      model: anthropicModel,
      memory: chatMemory,
      tools: [toolChatwootSync, toolCalendarBooker],
    },
    position: [1340, 500],
  },
  output: [
    {
      output:
        'Olá, Maria! Eu sou a Mariana, SDR da Alma. Antes de tudo, me conta: o que te trouxe até a gente hoje?',
    },
  ],
});

const buildResponse = node({
  type: 'n8n-nodes-base.set',
  version: 3.4,
  config: {
    name: 'Build Agent Response',
    parameters: { mode: 'manual', includeOtherFields: false, options: {} },
    position: [1640, 400],
  },
  output: [
    {
      ok: true,
      response_text:
        'Olá, Maria! Eu sou a Mariana, SDR da Alma. Antes de tudo, me conta: o que te trouxe até a gente hoje?',
      actions: [],
    },
  ],
});

export default workflow('mariana-agent', 'MARIANA_Agent')
  .add(
    sticky(
      '## MARIANA_Agent\n\nCallable. Cerebro Claude Sonnet 4.6 + RAG (top-5) + 2 tools iniciais.\n\nFluxo: Load Lead Facts + Settings -> RAG retrieval embutido (top-5 cosine) -> Agent (Claude + memoria Postgres + tools) -> Build Response.\n\n**Pendente após criação dos callables**:\n- Substituir TODO_REPLACE_WITH_TOOL_CHATWOOT_SYNC_ID pelo id real\n- Substituir TODO_REPLACE_WITH_CALENDAR_BOOKER_ID pelo id real\n- Adicionar tools restantes: request_handoff_marco, update_summary, set_fact, enrich_async (todas via toolWorkflow apontando para callables a criar)\n- Ajustar systemMessage com base em testes',
      [callableTrigger, buildResponse],
      { color: 2 }
    )
  )
  .add(callableTrigger)
  .to(loadContext)
  .to(loadAgentSettings)
  .to(ragRetrieval)
  .to(agentNode)
  .to(buildResponse);
