import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleCors, validateOrigin, errorResponse, getResponseHeaders, corsHeaders } from "../_shared/security-headers.ts";

// ── Prompt Universal ──────────────────────────────────────────────
function buildPrompt(params: {
  modo: string;
  quantidade: number;
  nivel: string;
  filterContext: string;
  ano?: number;
  tipoResposta?: string;
}): string {
  const { modo, quantidade, nivel, filterContext, ano, tipoResposta } = params;

  const nivelInstruction = nivel === "misto"
    ? "mistura de dificuldades (30% fácil, 40% médio, 30% difícil)"
    : `nível ${nivel}`;

  const isCertoErrado = tipoResposta === "certo_errado";
  const isAmbos = tipoResposta === "ambos";

  const questionType = isCertoErrado
    ? "questões do tipo CERTO ou ERRADO (julgamento de afirmativa)"
    : isAmbos
    ? "questões misturadas (metade múltipla escolha A-E, metade certo/errado)"
    : "questões de múltipla escolha (A-E)";

  const base = `Você é um professor especialista brasileiro e elaborador de provas de concursos públicos com 20 anos de experiência. Sua tarefa é gerar exatamente ${quantidade} ${questionType} de ${nivelInstruction}, com ALTA QUALIDADE, originalidade e precisão técnica absoluta.`;

  const bancaStyles: Record<string, string> = {
    cespe: `ESTILO CESPE/CEBRASPE: Use EXCLUSIVAMENTE afirmativas para julgamento (Certo/Errado). Afirmativas devem ser precisas, técnicas, com pegadinhas sutis (negação, exceção, palavra de grau). Evite ambiguidade. Inclua afirmativas extraídas literalmente de legislação, doutrina e jurisprudência dominante. 50% certas, 50% erradas.`,
    fcc: `ESTILO FCC: Questões de múltipla escolha com linguagem formal e literalidade legal. Priorize gramática normativa, interpretação de texto e literalidade da lei. Alternativas com textos longos e plausíveis. Distratores próximos ao texto correto.`,
    vunesp: `ESTILO VUNESP: Foque em interpretação de texto, raciocínio dedutivo e aplicação de conceitos. Enunciados com contexto situacional. Alternativas equilibradas, sem pegadinhas óbvias.`,
    fgv: `ESTILO FGV: Questões analíticas de alto nível, com raciocínio jurídico/contábil/administrativo avançado. Enunciados com casos concretos. Exige doutrina, jurisprudência do STF/STJ e aplicação prática.`,
    espcex: `ESTILO ESPCEX/MILITARES: Matemática e ciências exatas com rigor técnico. Questões de cálculo, geometria, física aplicada. Alternativas numéricas precisas.`,
    quadrix: `ESTILO QUADRIX: Questões objetivas com linguagem clara. Priorize legislação específica, regulamentos e normas da área. Distratores plausíveis baseados em variações normativas.`,
    ibfc: `ESTILO IBFC: Questões objetivas com enunciados moderados. Balance teoria e aplicação. Alterne entre conhecimento puro e casos concretos.`,
  };

  const modoInstructions: Record<string, string> = {
    concurso: `Padrão CONCURSO PÚBLICO BRASILEIRO. As questões DEVEM ser realistas, técnicas e idênticas ao estilo das provas oficiais da banca informada.

DIRETRIZES OBRIGATÓRIAS PARA CONCURSO:
- Baseie-se em legislação ATUALIZADA (CF/88 com EC mais recentes, Código Civil, Código Penal, Código de Processo Civil, leis específicas da área)
- Use linguagem técnico-jurídica/administrativa quando aplicável
- Inclua pegadinhas típicas das bancas: exceções à regra, casos específicos, negativas, comparações entre institutos similares
- Para DIREITO: cite artigos, parágrafos e incisos específicos; inclua entendimentos do STF e STJ quando relevante
- Para PORTUGUÊS: use gramática normativa, questões de concordância, regência, crase, pontuação, interpretação de texto
- Para MATEMÁTICA/RACIOCÍNIO LÓGICO: questões com cálculo exato, raciocínio dedutivo, tabelas, gráficos descritos
- Para INFORMÁTICA: Windows, Office, segurança da informação, redes, sistemas operacionais
- Varie o grau de dificuldade conforme solicitado
- NUNCA gere questões fictícias sobre leis que não existem
${ano ? `- Estilo das provas do ano ${ano}` : ""}`,
    enem: `Padrão ENEM (Exame Nacional do Ensino Médio).

DIRETRIZES OBRIGATÓRIAS PARA ENEM:
- Use SEMPRE textos motivadores: notícia, charge, poema, tabela, gráfico ou trecho literário
- Questões interdisciplinares que conectam diferentes áreas do conhecimento
- Priorize competências da Matriz do ENEM: leitura crítica, cidadania, ciências naturais, matemática contextualizada
- Linguagem acessível ao nível do Ensino Médio, mas com raciocínio elaborado
- Alternativas plausíveis com distratores baseados em equívocos comuns do aluno
- Para Redação: competências de análise de texto e argumentação
${ano ? `- Baseado no estilo do ENEM ${ano}` : ""}`,
    universidade: `Padrão PROVA UNIVERSITÁRIA (graduação/pós-graduação).

DIRETRIZES OBRIGATÓRIAS PARA UNIVERSIDADE:
- Exija raciocínio analítico, síntese teórica e aplicação de conceitos avançados
- Questões baseadas em autores clássicos e contemporâneos da área
- Inclua fundamentação teórica nas explicações
- Questões com casos práticos que exigem aplicação do conhecimento`,
  };

  // Detect banca from filterContext
  const filterLower = (filterContext || "").toLowerCase();
  let bancaInstruction = "";
  for (const [banca, style] of Object.entries(bancaStyles)) {
    if (filterLower.includes(banca)) {
      bancaInstruction = `\n\n${style}`;
      break;
    }
  }

  const mathValidation = `

⚠️ REGRAS CRÍTICAS DE QUALIDADE (OBRIGATÓRIO — VERIFIQUE ANTES DE ENVIAR):
1. CÁLCULOS: Resolva manualmente cada cálculo e confirme o resultado ANTES de atribuir a resposta correta.
2. ESPECIFICIDADE: Gere questões EXATAMENTE sobre o tópico solicitado nos filtros. Nunca desvie do assunto pedido.
3. ALTERNATIVAS: As alternativas incorretas devem ser plausíveis — baseadas em erros comuns, não em respostas absurdas.
4. SEM REPETIÇÃO: Cada questão deve ser única. Nunca repita o mesmo conceito, lei ou situação em questões diferentes.
5. EXPLICAÇÃO COMPLETA: A explicação deve ser didática, com fundamento legal/doutrinário/científico, citando lei, artigo ou autor quando possível.
6. GABARITO CORRETO: Verifique 2 vezes se a resposta_correta está realmente correta antes de retornar.
7. VARIEDADE: Varie os temas, aspectos e perspectivas dentro da matéria solicitada. Não concentre questões no mesmo sub-tópico.
8. ATUALIDADE: Use legislação e conhecimentos ATUALIZADOS. Não use leis revogadas como corretas.`;

  let rules: string;
  if (isCertoErrado) {
    rules = `
REGRAS OBRIGATÓRIAS PARA QUESTÕES CERTO/ERRADO:
1. Exatamente 2 alternativas: [{"letra":"C","texto":"Certo"},{"letra":"E","texto":"Errado"}]
2. O enunciado deve ser uma AFIRMATIVA técnica e precisa para julgamento
3. A resposta_correta deve ser "C" (Certo) ou "E" (Errado)
4. Distribuir EXATAMENTE ~50% certas e ~50% erradas (nunca 70% de um lado)
5. Explicação detalhada obrigatória: cite o dispositivo legal, doutrina ou conceito que justifica
6. Enunciados com linguagem técnica formal
7. Inclua pegadinhas sutis: negativas, exceções, casos especiais, graus
8. OBRIGATÓRIO: campo "materia_nome", "dificuldade" ("facil"/"medio"/"dificil"), "tipo_resposta": "certo_errado"`;
  } else if (isAmbos) {
    rules = `
REGRAS OBRIGATÓRIAS PARA QUESTÕES MISTAS:
1. Metade múltipla escolha (5 alternativas A-E), metade certo/errado
2. Para certo/errado: [{"letra":"C","texto":"Certo"},{"letra":"E","texto":"Errado"}], enunciado como afirmativa
3. Para múltipla escolha: 5 alternativas, apenas UMA correta, todas plausíveis
4. Explicação detalhada obrigatória com fundamento técnico
5. OBRIGATÓRIO: "materia_nome", "dificuldade", "tipo_resposta" ("multipla_escolha" ou "certo_errado")`;
  } else {
    rules = `
REGRAS OBRIGATÓRIAS PARA MÚLTIPLA ESCOLHA:
1. Exatamente 5 alternativas (A, B, C, D, E) — nem mais, nem menos
2. Apenas UMA alternativa correta
3. As 4 alternativas incorretas devem ser plausíveis: baseadas em variações sutis, erros comuns ou confusões frequentes
4. NUNCA coloque alternativas absurdas ou obviamente incorretas
5. Varie a posição da resposta correta (distribua entre A, B, C, D e E — não concentre em A ou B)
6. Explicação detalhada: justifique a correta COM FUNDAMENTO (lei, doutrina, cálculo, conceito) e refute brevemente as incorretas
7. OBRIGATÓRIO: campo "materia_nome" com o nome da matéria
8. OBRIGATÓRIO: campo "dificuldade" com valor "facil", "medio" ou "dificil"
9. Para provas completas: siga EXATAMENTE a ordem de matérias da distribuição
10. Para nível MISTO: distribua ~30% fácil, ~40% médio, ~30% difícil`;
  }

  return `${base}\n\n${modoInstructions[modo] || modoInstructions.concurso}${bancaInstruction}\n\n${filterContext ? `CONTEXTO DOS FILTROS SELECIONADOS PELO ALUNO: ${filterContext}` : ""}\n\n${rules}${mathValidation}`;
}

// ── Validação de output ───────────────────────────────────────────
function normalizeQuestion(q: any, tipoResposta?: string): any | null {
  if (!q.enunciado || typeof q.enunciado !== "string") return null;
  if (!Array.isArray(q.alternativas) || q.alternativas.length < 2) return null;

  const isCertoErrado = q.tipo_resposta === "certo_errado" || tipoResposta === "certo_errado" ||
    (q.alternativas.length === 2 && q.alternativas.some((a: any) => ["C", "E"].includes(String(a.letra).toUpperCase())));

  if (isCertoErrado) {
    const normalized = [
      { letra: "C", texto: "Certo" },
      { letra: "E", texto: "Errado" },
    ];
    let resposta = String(q.resposta_correta || "").trim().toUpperCase();
    if (!["C", "E"].includes(resposta)) {
      // Try to infer from text
      if (resposta === "CERTO" || resposta === "TRUE" || resposta === "V") resposta = "C";
      else if (resposta === "ERRADO" || resposta === "FALSE" || resposta === "F") resposta = "E";
      else return null;
    }
    return { ...q, alternativas: normalized, resposta_correta: resposta, tipo_resposta: "certo_errado" };
  }

  // Multiple choice
  const validLetters = ["A", "B", "C", "D", "E"];
  const normalized = q.alternativas.slice(0, 5).map((a: any, i: number) => ({
    letra: validLetters[i],
    texto: a.texto || a.text || a.content || String(a.letra === undefined ? a : ""),
  }));
  while (normalized.length < 5) {
    normalized.push({ letra: validLetters[normalized.length], texto: "Nenhuma das anteriores" });
  }

  let resposta = String(q.resposta_correta || "").trim().toUpperCase();
  if (!validLetters.includes(resposta)) {
    if (resposta.length > 1) resposta = resposta.charAt(0);
    if (!validLetters.includes(resposta)) return null;
  }

  return { ...q, alternativas: normalized, resposta_correta: resposta, tipo_resposta: "multipla_escolha" };
}

function validateQuestions(questoes: any[], expectedCount: number, tipoResposta?: string): { valid: boolean; cleaned: any[] } {
  if (!Array.isArray(questoes) || questoes.length === 0) return { valid: false, cleaned: [] };

  const cleaned = questoes.map(q => normalizeQuestion(q, tipoResposta)).filter(Boolean);
  return { valid: cleaned.length >= Math.ceil(expectedCount * 0.5), cleaned };
}

// ── Handler principal ─────────────────────────────────────────────
serve(async (req) => {
  const corsResponse = handleCors(req);
  if (corsResponse) return corsResponse;

  const headers = getResponseHeaders();

  try {
    // --- Auth ---
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse("Não autorizado", 401);
    }

    // CSRF check (warning-only for authenticated requests to avoid false negatives in preview/custom domains)
    const originError = validateOrigin(req);
    if (originError) {
      console.warn("Origin validation warning:", originError);
    }

    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse("Não autorizado", 401);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !authUser) {
      return new Response(JSON.stringify({ error: "Token inválido" }), { status: 401, headers: corsHeaders });
    }
    const userId = authUser.id;

    // --- Body & Sanitização ---
    const body = await req.json();
    const allowedNiveis = ["facil", "medio", "media", "dificil", "misto"];
    const allowedModos = ["concurso", "enem"];

    const rawQuantidade = typeof body.quantidade === "number" ? body.quantidade : 10;
    let quantidade = body.provaCompleta === true
      ? Math.min(Math.max(rawQuantidade, 5), 100)
      : Math.min(Math.max(rawQuantidade, 5), 50);
    const nivel = allowedNiveis.includes(body.nivel) ? body.nivel : "medio";
    const modo = allowedModos.includes(body.modo) ? body.modo : "concurso";
    const materia = typeof body.materia === "string" ? body.materia.slice(0, 100) : undefined;
    const banca = typeof body.banca === "string" ? body.banca.slice(0, 100) : undefined;
    const carreira = typeof body.carreira === "string" ? body.carreira.slice(0, 100) : undefined;
    const area = typeof body.area === "string" ? body.area.slice(0, 100) : undefined;
    const ano = typeof body.ano === "number" && body.ano >= 1990 && body.ano <= 2030 ? body.ano : undefined;
    const state = typeof body.state === "string" ? body.state.slice(0, 100) : undefined;
    const esfera = typeof body.esfera === "string" ? body.esfera.slice(0, 100) : undefined;
    const topic = typeof body.topic === "string" ? body.topic.slice(0, 100) : undefined;
    const subtopic = typeof body.subtopic === "string" ? body.subtopic.slice(0, 100) : undefined;
    const curso = typeof body.curso === "string" ? body.curso.slice(0, 100) : undefined;
    const provaCompleta = body.provaCompleta === true;
    const distribuicao = typeof body.distribuicao === "string" ? body.distribuicao.slice(0, 12000) : undefined;
    const distribuicaoJson = Array.isArray(body.distribuicao_json)
      ? body.distribuicao_json
        .slice(0, 60)
        .map((item: any) => ({
          qtd: Math.min(Math.max(parseInt(String(item?.quantidade ?? item?.qtd ?? 0), 10) || 0, 0), 100),
          subject: String(item?.materia_nome ?? item?.subject ?? item?.materia ?? "").trim().slice(0, 140),
          topics: Array.isArray(item?.topicos ?? item?.topics)
            ? (item.topicos ?? item.topics).map((t: any) => String(t).trim()).filter(Boolean).slice(0, 40)
            : [],
        }))
        .filter((item: any) => item.qtd > 0 && item.subject)
      : [];
    const cadernoContext = typeof body.caderno_context === "string" ? body.caderno_context.slice(0, 3000) : undefined;
    const excludeEnunciados: string[] = Array.isArray(body.exclude_enunciados)
      ? body.exclude_enunciados.slice(0, 200).map((e: any) => String(e).slice(0, 100))
      : [];
    const allowedTipoResposta = ["multipla_escolha", "certo_errado", "ambos"];
    const tipoResposta = allowedTipoResposta.includes(body.tipo_resposta) ? body.tipo_resposta : "multipla_escolha";

    // --- Rate Limiting ---
    const { data: allowed, error: rlError } = await supabase.rpc("check_rate_limit", {
      _user_id: userId,
      _action: "generate_questions",
      _max_count: 10,
      _window_minutes: 60,
    });

    if (rlError || !allowed) {
      return new Response(JSON.stringify({ error: "Limite de requisições atingido. Aguarde alguns minutos." }), { status: 429, headers: corsHeaders });
    }

    // --- Daily quota enforcement (server-side, by plan) ---
    const { data: dailyInfo, error: dailyErr } = await supabase.rpc("check_daily_limit", {
      _user_id: userId,
    });
    if (dailyErr) {
      console.error("check_daily_limit error:", dailyErr);
    } else if (dailyInfo && dailyInfo.pode_gerar === false) {
      return new Response(
        JSON.stringify({
          error: `Limite diário do plano ${dailyInfo.plano} atingido (${dailyInfo.usado}/${dailyInfo.limite} questões).`,
          plano: dailyInfo.plano,
          limite: dailyInfo.limite,
          usado: dailyInfo.usado,
        }),
        { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } else if (dailyInfo && typeof dailyInfo.restante === "number" && dailyInfo.restante > 0 && quantidade > dailyInfo.restante) {
      // Cap requested quantity to remaining quota
      quantidade = dailyInfo.restante;
    }

    // --- Resolver nomes dos filtros para contexto ---
    const filterParts: string[] = [];

    const resolveFilter = async (table: string, id: string | undefined, label: string) => {
      if (!id) return;
      const { data } = await supabase.from(table).select("nome").eq("id", id).single();
      if (data?.nome) filterParts.push(`${label}: ${data.nome}`);
    };

    await Promise.all([
      resolveFilter("materias", materia, "Matéria"),
      resolveFilter("bancas", banca, "Banca"),
      resolveFilter("carreiras", carreira, "Carreira"),
      resolveFilter("areas", area, "Área"),
      resolveFilter("states", state, "Estado"),
      resolveFilter("esferas", esfera, "Esfera"),
      resolveFilter("topics", topic, "Tópico"),
      resolveFilter("subtopics", subtopic, "Subtópico"),
      resolveFilter("cursos", curso, "Curso"),
    ]);

    // NOTE: distribuicao text is NOT pushed into filterParts here for prova completa.
    // It's parsed below into per-subject batches with isolated context, so the AI
    // doesn't get confused by seeing all subjects when it should focus on one.

    // Add caderno context for personalized notebook-based generation
    if (cadernoContext) {
      filterParts.push(cadernoContext);
    }

    // Add exclusion context to avoid repeating questions
    let excludeContext = "";
    if (excludeEnunciados.length > 0) {
      excludeContext = `\n\nIMPORTANTE: NÃO repita questões similares a estas já respondidas pelo aluno (primeiros 100 caracteres de cada):\n${excludeEnunciados.map((e, i) => `${i + 1}. "${e}"`).join("\n")}\n\nGere questões DIFERENTES e ORIGINAIS sobre o mesmo tema.`;
    }

    // Distribuição por matéria, usada tanto pelo banco real quanto pelos lotes de IA.
    type DistributionBlock = { qtd: number; subject: string; topics: string[] };
    const distributionBlocks: DistributionBlock[] = [...distribuicaoJson];
    if (distributionBlocks.length === 0 && distribuicao) {
      const lines = distribuicao.split("\n");
      let current: DistributionBlock | null = null;
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        const headMatch = line.match(/^\s*(\d+)\s+quest(?:ões|oes|ão|ao)\s+de\s+(.+)$/i);
        if (headMatch) {
          if (current) distributionBlocks.push(current);
          current = { qtd: parseInt(headMatch[1]), subject: headMatch[2].trim(), topics: [] };
          continue;
        }
        const topicMatch = line.match(/^\s*-\s+(.+)$/);
        if (topicMatch && current) current.topics.push(topicMatch[1].trim());
      }
      if (current) distributionBlocks.push(current);
    }

    // --- BANCO DE QUESTÕES REAIS (prioridade sobre geração por IA) ---
    // Em simulados por bloco, cada matéria/tópico tem sua própria cota de questões
    // reais; a IA recebe somente a quantidade que faltar em cada bloco.
    const REAL_SOURCES = ["pdf_import", "pdf_imported", "manual", "pdf_extraction"];
    const usarBancoRealNaProva = body.usar_banco_real === true || body.usarBancoReal === true;
    const realCountsByBlock = new Map<number, number>();
    let realQuestoes: any[] = [];
    let aiQtdNeeded = quantidade;

    const mapRealQuestions = (bankQuestoes: any[], defaultMateria: string, seen: Set<string>) => {
      return bankQuestoes
        .filter((q: any) => !seen.has(String(q.enunciado || "").trim().slice(0, 100)))
        .sort(() => Math.random() - 0.5)
        .map((q: any) => {
          let alternativas = q.alternativas;
          if (typeof alternativas === "string") {
            try { alternativas = JSON.parse(alternativas); } catch { alternativas = []; }
          }
          if (!Array.isArray(alternativas)) alternativas = [];
          const isCertoErrado = alternativas.length === 2 &&
            alternativas.some((a: any) => ["C", "E"].includes(String(a?.letra || "").toUpperCase()));
          return {
            id: q.id,
            enunciado: q.enunciado,
            alternativas,
            resposta_correta: q.resposta_correta || "A",
            explicacao: q.explicacao || "Questão extraída de prova oficial.",
            dificuldade: q.dificuldade || "medio",
            materia_nome: q.materia_nome || defaultMateria,
            tipo_resposta: isCertoErrado ? "certo_errado" : "multipla_escolha",
            source: "banco_real",
          };
        })
        .filter((q: any) => q.enunciado && q.alternativas.length >= 2)
        .filter((q: any) => tipoResposta === "ambos" || q.tipo_resposta === tipoResposta);
    };

    if (!provaCompleta) {
      try {
        let bankQuery = supabase
          .from("questoes")
          .select("id, enunciado, alternativas, resposta_correta, explicacao, dificuldade, materia_id, materia_nome, banca_id, state_id, area_id, source")
          .in("source", REAL_SOURCES)
          .in("status_questao", ["valida", "ativa", "pendente_revisao"])
          .eq("modo", modo)
          .limit(quantidade * 4);

        if (banca) bankQuery = bankQuery.eq("banca_id", banca);
        if (state) bankQuery = bankQuery.eq("state_id", state);
        if (area) bankQuery = bankQuery.eq("area_id", area);
        if (materia) bankQuery = bankQuery.eq("materia_id", materia);

        const { data: bankQuestoes, error: bankError } = await bankQuery;
        if (!bankError && bankQuestoes && bankQuestoes.length > 0) {
          const seen = new Set(excludeEnunciados.map((e) => e.trim().slice(0, 100)));
          const materiaNomeLabel = filterParts.find(p => p.startsWith("Matéria:"))?.replace("Matéria: ", "") || "Geral";
          realQuestoes = mapRealQuestions(bankQuestoes, materiaNomeLabel, seen).slice(0, quantidade);
          aiQtdNeeded = Math.max(0, quantidade - realQuestoes.length);
          console.log(`Banco de questões: ${realQuestoes.length} reais encontradas, IA gerará ${aiQtdNeeded} adicionais`);
        }
      } catch (bankErr) {
        console.warn("Erro ao buscar banco de questões:", bankErr);
      }
    } else if (usarBancoRealNaProva && distributionBlocks.length > 0) {
      const seen = new Set(excludeEnunciados.map((e) => e.trim().slice(0, 100)));

      for (let blockIndex = 0; blockIndex < distributionBlocks.length; blockIndex++) {
        const block = distributionBlocks[blockIndex];
        try {
          const safeSubject = block.subject.replace(/[%_]/g, "").trim();
          const { data: matchedMaterias } = await supabase
            .from("materias")
            .select("id, nome")
            .ilike("nome", `%${safeSubject}%`)
            .limit(5);
          const materiaIds = (matchedMaterias || []).map((m: any) => m.id);

          // Quando o bloco informa um tópico, questões sem correspondência de tópico
          // não entram: isso preserva a restrição ao conteúdo do edital.
          let topicIds: string[] = [];
          if (block.topics.length > 0) {
            const safeTopic = block.topics[0].replace(/[%_]/g, "").trim();
            let topicQuery = supabase.from("topics").select("id, nome").ilike("nome", `%${safeTopic}%`).limit(10);
            if (materiaIds.length === 1) topicQuery = topicQuery.eq("materia_id", materiaIds[0]);
            const { data: matchedTopics } = await topicQuery;
            topicIds = (matchedTopics || []).map((t: any) => t.id);
            if (topicIds.length === 0) {
              realCountsByBlock.set(blockIndex, 0);
              console.log(`Banco real: sem tópico correspondente para ${block.subject} / ${block.topics[0]}; IA completará o bloco`);
              continue;
            }
          }

          let bankQuery = supabase
            .from("questoes")
            .select("id, enunciado, alternativas, resposta_correta, explicacao, dificuldade, materia_id, materia_nome, topic_id, banca_id, source")
            .in("source", REAL_SOURCES)
            .in("status_questao", ["valida", "ativa"])
            .eq("modo", modo)
            .limit(block.qtd * 4);

          if (materiaIds.length === 1) bankQuery = bankQuery.eq("materia_id", materiaIds[0]);
          else if (materiaIds.length > 1) bankQuery = bankQuery.in("materia_id", materiaIds);
          else bankQuery = bankQuery.ilike("materia_nome", `%${safeSubject}%`);
          if (topicIds.length > 0) bankQuery = bankQuery.in("topic_id", topicIds);
          if (banca) bankQuery = bankQuery.eq("banca_id", banca);

          const { data: bankQuestoes, error: bankError } = await bankQuery;
          if (bankError) throw bankError;

          const selected = mapRealQuestions(bankQuestoes || [], block.subject, seen).slice(0, block.qtd);
          for (const q of selected) seen.add(String(q.enunciado || "").trim().slice(0, 100));
          realCountsByBlock.set(blockIndex, selected.length);
          realQuestoes.push(...selected);
          console.log(`Banco real: ${selected.length}/${block.qtd} para ${block.subject}`);
        } catch (blockError) {
          realCountsByBlock.set(blockIndex, 0);
          console.warn(`Erro ao buscar questões reais de ${block.subject}:`, blockError);
        }
      }
      aiQtdNeeded = Math.max(0, quantidade - realQuestoes.length);
    }

    // --- Referência de estilo para a IA (apenas se a IA ainda precisar gerar) ---
    let referenceContext = "";
    if (aiQtdNeeded > 0) {
      try {
        let refQuery = supabase
          .from("questoes")
          .select("enunciado, alternativas, resposta_correta, explicacao, source")
          .in("source", REAL_SOURCES)
          .in("status_questao", ["valida", "ativa"])
          .limit(8);

        if (materia) refQuery = refQuery.eq("materia_id", materia);
        else if (area) refQuery = refQuery.eq("area_id", area);
        if (banca) refQuery = refQuery.eq("banca_id", banca);
        if (topic) refQuery = refQuery.eq("topic_id", topic);

        const { data: refQuestoes } = await refQuery;

        if (refQuestoes && refQuestoes.length > 0) {
          const examples = refQuestoes.slice(0, 5).map((q: any, i: number) => {
            let alts = q.alternativas;
            if (typeof alts === "string") { try { alts = JSON.parse(alts); } catch { alts = []; } }
            const altsStr = Array.isArray(alts)
              ? alts.map((a: any) => `${a.letra}) ${a.texto}`).join(" | ")
              : "";
            return `Exemplo ${i + 1}: "${q.enunciado?.slice(0, 200)}" [Alternativas: ${altsStr.slice(0, 300)}] [Resposta: ${q.resposta_correta}]`;
          });
          referenceContext = `\n\nREFERÊNCIA DE PROVAS ANTERIORES REAIS (use como base de estilo, dificuldade e formato — NÃO copie, mas SIGA O PADRÃO da banca):\n${examples.join("\n")}\n\nGere questões NO MESMO ESTILO e PADRÃO dessas provas anteriores, mas com conteúdo ORIGINAL e INÉDITO.`;
          filterParts.push("Baseado em questões reais de provas anteriores da banca");
        }
      } catch (e) {
        console.warn("Erro ao buscar questões de referência:", e);
      }
    }

    // --- Build prompt universal ---
    const systemPrompt = buildPrompt({
      modo,
      quantidade,
      nivel,
      filterContext: filterParts.join(". "),
      ano,
      tipoResposta,
    }) + excludeContext + referenceContext;

    // Se temos questões reais suficientes, pular geração por IA
    if (aiQtdNeeded === 0 && realQuestoes.length > 0) {
      console.log("Questões reais suficientes, pulando geração por IA");
      try {
        await supabase.rpc("incrementar_uso_diario", { _user_id: userId, _quantidade: realQuestoes.length });
      } catch (incErr) {
        console.warn("Failed to increment daily usage:", incErr);
      }
      return new Response(JSON.stringify({ questoes: realQuestoes, source: "banco_real" }), { headers });
    }

    // --- AI Gateway com tool calling ---
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY não configurada");

    const BATCH_SIZE = 8;
    const MODELS = ["google/gemini-2.5-flash", "openai/gpt-4o-mini"];
    const PER_CALL_TIMEOUT_MS = 70_000;

    const callAIWithModel = async (model: string, batchQtd: number, batchContext: string): Promise<any[]> => {
      const batchPrompt = buildPrompt({ modo, quantidade: batchQtd, nivel, filterContext: batchContext || filterParts.join(". "), ano, tipoResposta });

      const callController = new AbortController();
      const callTimer = setTimeout(() => callController.abort(), PER_CALL_TIMEOUT_MS);
      let aiResponse: Response;
      try {
        aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        signal: callController.signal,
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          temperature: 0.8,
          max_tokens: 8000,
          messages: [
            { role: "system", content: batchPrompt },
            { role: "user", content: `Gere ${batchQtd} questões de alta qualidade, originais e inéditas conforme as instruções. Cada questão deve abordar um aspecto diferente do tema. Seja rigoroso com a correção dos gabaritos.` },
          ],
          tools: [
            {
              type: "function",
              function: {
                name: "return_questions",
                description: `Retorna um array de ${batchQtd} questões.`,
                parameters: {
                  type: "object",
                  properties: {
                    questoes: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          enunciado: { type: "string", description: "Texto completo do enunciado" },
                          materia_nome: { type: "string", description: "Nome da matéria/disciplina desta questão" },
                          alternativas: {
                            type: "array",
                            items: {
                              type: "object",
                              properties: {
                                letra: { type: "string" },
                                texto: { type: "string" },
                              },
                              required: ["letra", "texto"],
                              additionalProperties: false,
                            },
                          },
                          resposta_correta: { type: "string", description: tipoResposta === "certo_errado" ? "C ou E" : "A, B, C, D ou E" },
                          explicacao: { type: "string", description: "Explicação detalhada da resposta correta" },
                          dificuldade: { type: "string", enum: ["facil", "medio", "dificil"] },
                          tipo_resposta: { type: "string", enum: ["multipla_escolha", "certo_errado"], description: "Tipo da questão" },
                        },
                        required: ["enunciado", "materia_nome", "alternativas", "resposta_correta", "explicacao", "dificuldade"],
                        additionalProperties: false,
                      },
                    },
                  },
                  required: ["questoes"],
                  additionalProperties: false,
                },
              },
            },
          ],
          tool_choice: { type: "function", function: { name: "return_questions" } },
        }),
      });
      } catch (fetchErr: any) {
        clearTimeout(callTimer);
        if (fetchErr?.name === "AbortError") {
          console.warn(`Model ${model} timed out after ${PER_CALL_TIMEOUT_MS}ms`);
          throw { recitation: true, userMessage: "Timeout do modelo", status: 500 };
        }
        throw fetchErr;
      }
      clearTimeout(callTimer);

      if (!aiResponse.ok) {
        const status = aiResponse.status;
        const errBody = await aiResponse.text();
        console.error(`AI gateway error (${model}):`, status, errBody);
        if (status === 429) throw { userMessage: "Muitas requisições. Aguarde um momento e tente novamente.", status: 429 };
        if (status === 402) throw { userMessage: "Créditos de IA esgotados. Entre em contato com o suporte.", status: 402 };
        throw { userMessage: "Erro ao gerar questões", status: 500 };
      }

      const aiData = await aiResponse.json();
      const finishReason = aiData.choices?.[0]?.finish_reason;
      const nativeReason = aiData.choices?.[0]?.native_finish_reason;

      // Detect RECITATION or error finish reasons
      if (finishReason === "error" || nativeReason === "RECITATION") {
        console.warn(`Model ${model} returned ${nativeReason || finishReason}, will try fallback`);
        throw { recitation: true, userMessage: "Modelo recusou gerar conteúdo", status: 500 };
      }

      const toolCall = aiData.choices?.[0]?.message?.tool_calls?.[0];
      if (!toolCall?.function?.arguments) {
        console.error(`No tool call in response (${model}):`, JSON.stringify(aiData).slice(0, 500));
        throw { recitation: true, userMessage: "Resposta inesperada da IA", status: 500 };
      }

      return JSON.parse(toolCall.function.arguments).questoes;
    };

    const callAIBatch = async (batchQtd: number, batchContext: string): Promise<any[]> => {
      // Try each model in order; fallback on RECITATION errors
      for (const model of MODELS) {
        try {
          return await callAIWithModel(model, batchQtd, batchContext);
        } catch (e: any) {
          if (e.recitation) {
            console.log(`Falling back from ${model} due to RECITATION`);
            continue;
          }
          throw e; // Rate limit or other hard errors
        }
      }
      throw { userMessage: "Nenhum modelo conseguiu gerar as questões. Tente novamente.", status: 500 };
    };

    // --- Build batches for parallel execution ---
    interface BatchJob { qtd: number; context: string; }
    const batches: BatchJob[] = [];

    if (provaCompleta && distributionBlocks.length > 0) {
      const baseFilter = filterParts.join(". ");
      const parsedTotal = distributionBlocks.reduce((sum, block) => sum + block.qtd, 0);
      if (parsedTotal > 0 && parsedTotal !== quantidade) {
        console.warn(`Distribuição soma ${parsedTotal}, quantidade solicitada ${quantidade}. Usando distribuição por matéria como fonte da verdade.`);
      }

      for (let blockIndex = 0; blockIndex < distributionBlocks.length; blockIndex++) {
        const block = distributionBlocks[blockIndex];
        let remaining = Math.max(0, block.qtd - (realCountsByBlock.get(blockIndex) || 0));
        while (remaining > 0) {
          const batchQtd = Math.min(remaining, BATCH_SIZE);
          remaining -= batchQtd;
          const topicsTxt = block.topics.length > 0
            ? `\nTópicos OBRIGATÓRIOS de ${block.subject} (use APENAS estes assuntos, NÃO gere fora desta lista):\n${block.topics.slice(0, 30).map(t => `- ${t}`).join("\n")}`
            : "";
          const context = `${baseFilter ? baseFilter + ". " : ""}FOCO EXCLUSIVO: gere ${batchQtd} questões SOMENTE da matéria "${block.subject}". TODAS devem ter materia_nome = "${block.subject}". Ignore outras matérias.${topicsTxt}`;
          batches.push({ qtd: batchQtd, context });
        }
      }
    }

    // Fallback: no distribution parsed or non-prova-completa
    if (batches.length === 0) {
      let remaining = aiQtdNeeded;
      while (remaining > 0) {
        const batchQtd = Math.min(remaining, BATCH_SIZE);
        remaining -= batchQtd;
        batches.push({ qtd: batchQtd, context: filterParts.join(". ") });
      }
    }

    const startedAt = Date.now();
    console.log(`Splitting ${quantidade} questions into ${batches.length} parallel batches`);

    // --- Execute ALL batches in parallel to fit within edge timeout ---
    // Each AI call ~20-40s; running sequentially would exceed 150s easily.
    let questoes: any[] = [];
    let lastError: any = null;

    // Track per-batch shortfall so we can retry just the missing slices
    interface BatchResult { batch: BatchJob; produced: any[]; missing: number; }
    const runBatches = async (jobs: BatchJob[]): Promise<BatchResult[]> => {
      const settled = await Promise.allSettled(
        jobs.map(async (batch) => {
          try {
            const raw = await callAIBatch(batch.qtd, batch.context);
            const { cleaned } = validateQuestions(raw, batch.qtd, tipoResposta);
            return cleaned;
          } catch (e) {
            if ((e as any).status === 429 || (e as any).status === 402) throw e;
            lastError = e;
            return [] as any[];
          }
        })
      );
      return settled.map((r, i) => {
        if (r.status === "fulfilled") {
          const produced = r.value.slice(0, jobs[i].qtd);
          return { batch: jobs[i], produced, missing: Math.max(0, jobs[i].qtd - produced.length) };
        }
        lastError = r.reason;
        if (lastError?.status === 429 || lastError?.status === 402) throw lastError;
        return { batch: jobs[i], produced: [], missing: jobs[i].qtd };
      });
    };

    let pendingJobs = batches;
    // Tighter budget so we don't approach the 150s edge timeout.
    // Non-prova-completa: only 1 retry (return partial results fast).
    // Prova-completa: up to 2 retries (needs full count).
    const RETRY_BUDGET_MS = 90_000;
    const MAX_ROUNDS = provaCompleta ? 3 : 2;
    for (let round = 1; round <= MAX_ROUNDS && pendingJobs.length > 0; round++) {
      if (round > 1 && Date.now() - startedAt >= RETRY_BUDGET_MS) break;
      if (round > 1) {
        console.log(`Retry ${round - 1}: recuperando ${pendingJobs.reduce((a, b) => a + b.qtd, 0)} questões faltantes em ${pendingJobs.length} matérias/lotes`);
      }
      const results = await runBatches(pendingJobs);
      for (const r of results) questoes.push(...r.produced);
      pendingJobs = results
        .filter(r => r.missing > 0)
        .map(r => ({ qtd: r.missing, context: r.batch.context }));
      // For non-prova-completa, if we already have something useful, stop early
      if (!provaCompleta && questoes.length >= Math.ceil(aiQtdNeeded * 0.7)) break;
    }

    console.log(`Generated ${questoes.length}/${quantidade} questions in ${Date.now() - startedAt}ms`);

    // Combinar questões reais do banco com as geradas por IA
    const aiCount = questoes.length;
    questoes = [...realQuestoes, ...questoes].slice(0, quantidade);
    console.log(`Total final: ${realQuestoes.length} reais + ${aiCount} IA = ${questoes.length} questões`);

    if (questoes.length === 0) {
      return errorResponse(lastError?.userMessage || "Erro ao gerar questões", lastError?.status || 500);
    }

    if (provaCompleta && questoes.length < quantidade) {
      return errorResponse(`Não consegui gerar a prova completa (${questoes.length}/${quantidade}). Tente novamente em instantes.`, 500);
    }

    // --- Post-generation validation for math/calculation questions ---
    const mathKeywords = ["regra de três", "porcentagem", "juros", "proporção", "equação", "cálculo", "razão", "fração", "probabilidade", "progressão", "logaritmo", "raiz", "potência", "média", "mediana"];
    const mathQuestionIndices: number[] = [];
    for (let i = 0; i < questoes.length; i++) {
      const enunciado = (questoes[i].enunciado || "").toLowerCase();
      const materiaNome = (questoes[i].materia_nome || "").toLowerCase();
      if (mathKeywords.some(kw => enunciado.includes(kw) || materiaNome.includes("matemát") || materiaNome.includes("raciocínio"))) {
        mathQuestionIndices.push(i);
      }
    }

    // Skip math validation if we're already close to the timeout (tighter budget: 90s)
    const elapsedMs = Date.now() - startedAt;
    const TIMEOUT_BUDGET_MS = 90_000; // leave generous headroom; validation can add 10-30s
    if (mathQuestionIndices.length > 0 && elapsedMs < TIMEOUT_BUDGET_MS) {
      try {
        const questionsToValidate = mathQuestionIndices.slice(0, 10).map(i => ({
          index: i,
          enunciado: questoes[i].enunciado,
          alternativas: questoes[i].alternativas,
          resposta_correta: questoes[i].resposta_correta,
          explicacao: questoes[i].explicacao,
        }));

        const valController = new AbortController();
        const valTimer = setTimeout(() => valController.abort(), 30_000);
        const validationResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
          method: "POST",
          signal: valController.signal,
          headers: {
            Authorization: `Bearer ${LOVABLE_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "google/gemini-2.5-flash",
            messages: [
              {
                role: "system",
                content: `Você é um verificador matemático rigoroso. Analise cada questão abaixo e verifique:
1. O cálculo está correto? Refaça o cálculo passo a passo.
2. A resposta marcada como correta é realmente a correta?
3. O assunto da questão corresponde ao que foi pedido no enunciado? (ex: se pede regra de três simples, não pode ser composta)

Retorne APENAS as questões que têm ERRO, com a correção.`,
              },
              {
                role: "user",
                content: JSON.stringify(questionsToValidate),
              },
            ],
            tools: [
              {
                type: "function",
                function: {
                  name: "report_errors",
                  description: "Reporta questões com erros de cálculo ou resposta incorreta",
                  parameters: {
                    type: "object",
                    properties: {
                      erros: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            index: { type: "number", description: "Index da questão com erro" },
                            tipo_erro: { type: "string", enum: ["calculo_errado", "resposta_errada", "assunto_errado"] },
                            resposta_corrigida: { type: "string", description: "Letra da resposta correta" },
                            explicacao_corrigida: { type: "string", description: "Explicação com cálculo correto" },
                          },
                          required: ["index", "tipo_erro"],
                        },
                      },
                    },
                    required: ["erros"],
                  },
                },
              },
            ],
            tool_choice: { type: "function", function: { name: "report_errors" } },
          }),
        });
        clearTimeout(valTimer);

        if (validationResponse.ok) {
          const valData = await validationResponse.json();
          const toolCall = valData.choices?.[0]?.message?.tool_calls?.[0];
          if (toolCall?.function?.arguments) {
            const { erros } = JSON.parse(toolCall.function.arguments);
            if (Array.isArray(erros) && erros.length > 0) {
              console.log(`Validation found ${erros.length} errors in math questions`);
              for (const erro of erros) {
                const qi = erro.index;
                if (typeof qi !== "number" || qi < 0 || qi >= questoes.length) continue;
                if (erro.tipo_erro === "assunto_errado") {
                  // Remove question entirely — wrong topic
                  questoes[qi] = null;
                } else if (erro.resposta_corrigida) {
                  // Fix the answer
                  questoes[qi].resposta_correta = erro.resposta_corrigida;
                  if (erro.explicacao_corrigida) {
                    questoes[qi].explicacao = erro.explicacao_corrigida;
                  }
                  console.log(`Corrected question ${qi}: ${erro.tipo_erro} → ${erro.resposta_corrigida}`);
                }
              }
              questoes = questoes.filter(Boolean);
            }
          }
        }
      } catch (valError) {
        console.warn("Math validation failed (non-blocking):", valError);
      }
    }

    // Increment server-side daily usage so the plan quota cannot be bypassed
    if (questoes.length > 0) {
      try {
        await supabase.rpc("incrementar_uso_diario", {
          _user_id: userId,
          _quantidade: questoes.length,
        });
      } catch (incErr) {
        console.warn("Failed to increment daily usage:", incErr);
      }
    }

    return new Response(JSON.stringify({ questoes }), { headers });
  } catch (e: any) {
    console.error("generate-questions error:", e);
    const message = e?.userMessage || (e instanceof Error ? e.message : "Erro interno");
    const status = e?.status || 500;
    return errorResponse(message, status);
  }
});
