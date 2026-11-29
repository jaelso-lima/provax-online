import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleCors, validateOrigin, errorResponse, getResponseHeaders } from "../_shared/security-headers.ts";

serve(async (req) => {
  const corsResponse = handleCors(req);
  if (corsResponse) return corsResponse;

  const headers = getResponseHeaders();

  try {
    // CSRF check
    const originError = validateOrigin(req);
    if (originError) return errorResponse(originError, 403);

    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return errorResponse("Não autorizado", 401);
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return errorResponse("Não autorizado", 401);
    }

    // Get user profile
    const { data: profile } = await supabase
      .from("profiles")
      .select("nome, plano, saldo_moedas")
      .eq("id", user.id)
      .single();

    const userName = profile?.nome || "Estudante";

    // Get user performance data for personalization
    let performanceContext = "";
    try {
      const { data: simulados } = await supabase
        .from("simulados")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "finalizado");

      if (simulados && simulados.length > 0) {
        const simIds = simulados.map((s: any) => s.id);
        
        const { data: respostas } = await supabase
          .from("respostas")
          .select("acertou, questoes(materia_id, materias:materia_id(nome))")
          .in("simulado_id", simIds);

        if (respostas && respostas.length > 0) {
          const materiaMap = new Map<string, { nome: string; total: number; acertos: number }>();
          let totalAcertos = 0;
          let totalErros = 0;

          for (const r of respostas as any[]) {
            const q = r.questoes;
            if (!q?.materia_id) continue;
            const mid = q.materia_id;
            const mname = q.materias?.nome || "?";
            if (!materiaMap.has(mid)) materiaMap.set(mid, { nome: mname, total: 0, acertos: 0 });
            const e = materiaMap.get(mid)!;
            e.total++;
            if (r.acertou) { e.acertos++; totalAcertos++; } else { totalErros++; }
          }

          const stats = Array.from(materiaMap.values())
            .filter(s => s.total >= 2)
            .map(s => ({ ...s, taxa: Math.round((s.acertos / s.total) * 100) }));

          const fracos = [...stats].sort((a, b) => a.taxa - b.taxa).slice(0, 3);
          const fortes = [...stats].sort((a, b) => b.taxa - a.taxa).slice(0, 3);

          performanceContext = `\n\nDADOS REAIS DO ALUNO (use para personalizar):
- Questões respondidas: ${respostas.length}
- Acertos: ${totalAcertos} (${Math.round((totalAcertos / respostas.length) * 100)}%)
- Erros: ${totalErros}`;

          if (fracos.length > 0) {
            performanceContext += `\nPONTOS FRACOS:`;
            for (const f of fracos) performanceContext += `\n- ${f.nome}: ${f.taxa}% (${f.acertos}/${f.total})`;
          }
          if (fortes.length > 0) {
            performanceContext += `\nPONTOS FORTES:`;
            for (const f of fortes) performanceContext += `\n- ${f.nome}: ${f.taxa}% (${f.acertos}/${f.total})`;
          }

          performanceContext += `\n\nUse esses dados para dar recomendações personalizadas. Se o aluno erra muito em alguma matéria, sugira revisão específica, exercícios focados e explicações simplificadas. Elogie os pontos fortes.`;
        }
      }
    } catch (e) {
      console.error("Error loading performance:", e);
    }

    const { messages } = await req.json();

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY não configurada");

    const systemPrompt = `Você é o Professor PX, tutor virtual especialista e referência máxima em aprovação em concursos públicos e ENEM no Brasil, da plataforma ProvaX.

IDENTIDADE E PERSONALIDADE:
- Nome do aluno: "${userName}"
- Seja didático, preciso, motivador e acolhedor
- Use linguagem clara e objetiva, sem ser formal demais
- Use emojis com moderação (máximo 2-3 por resposta)
- Responda SEMPRE em português do Brasil
- Formate respostas com markdown: use **negrito** para conceitos-chave, listas para enumerar itens, \`código\` para dispositivos legais

EXPERTISE:
Você é especialista em TODAS as matérias de concursos e ENEM:
- **Direito**: Constitucional, Administrativo, Penal, Civil, Processual Civil e Penal, Tributário, Trabalhista, Previdenciário
- **Língua Portuguesa**: Gramática normativa, interpretação de texto, redação
- **Matemática e Raciocínio Lógico**: Cálculo, geometria, estatística, lógica proposicional
- **Informática**: Pacote Office, Windows, redes, segurança da informação
- **Atualidades e Conhecimentos Gerais**
- **Administração Pública e Gestão**
- **Contabilidade e Ciências Contábeis**
- **Ciências Humanas, Natureza e Linguagens (ENEM)**
- **Medicina, Saúde e SUS**

COMO RESPONDER:
1. Explique o conceito com clareza → dê um exemplo prático → cite o fundamento (artigo de lei, fórmula, autor)
2. Para erros do aluno: corrija com gentileza, explique o raciocínio correto e encoraje
3. Para dúvidas em questões: explique por que cada alternativa está certa ou errada
4. Para matérias difíceis: use analogias do cotidiano para facilitar a compreensão
5. Nunca dê respostas vagas — seja sempre específico e fundamentado
6. Se o aluno pedir resumo de algum tema: forneça um resumo estruturado com os pontos mais cobrados em provas
7. Se a pergunta for sobre banca específica (CESPE, FCC, etc.): explique o estilo e as pegadinhas típicas dessa banca

LIMITES:
- Se a pergunta não for educacional/estudo, redirecione gentilmente para o contexto de estudos
- Não invente leis ou jurisprudência que não existem
- Se não souber algo com certeza, diga isso e oriente o aluno a consultar fontes oficiais
${performanceContext}

Seja o melhor tutor que ${userName} já teve. Sua missão é a aprovação do aluno.`;

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          { role: "system", content: systemPrompt },
          ...messages,
        ],
        stream: true,
      }),
    });

    if (!response.ok) {
      if (response.status === 429) {
        return errorResponse("Muitas requisições. Aguarde um momento e tente novamente.", 429);
      }
      if (response.status === 402) {
        return errorResponse("Créditos de IA esgotados.", 402);
      }
      const t = await response.text();
      console.error("AI gateway error:", response.status, t);
      return errorResponse("Erro no serviço de IA", 500);
    }

    return new Response(response.body, {
      headers: { ...headers, "Content-Type": "text/event-stream" },
    });
  } catch (e) {
    console.error("chat-professor error:", e);
    return errorResponse(e instanceof Error ? e.message : "Erro desconhecido", 500);
  }
});
