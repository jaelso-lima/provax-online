import { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import AppHeader from "@/components/AppHeader";
import AppFooter from "@/components/AppFooter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { Loader2, AlertTriangle, ChevronLeft, ChevronRight, ArrowLeft, CheckCircle2, XCircle, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import QuestionComments from "@/components/QuestionComments";
import CustomProvaModal from "@/components/CustomProvaModal";
import {
  fetchAreas, fetchCarreiras, fetchBancas, fetchStates,
  fetchEsferas, fetchTopics, fetchSubtopics, fetchMateriasByArea, hasBancaDistribuicao,
  type FilterOption,
} from "@/services/simuladoRepository";
import {
  getProvaCompletaConfig, buildProvaCompletaPromptContext,
  type SimuladoTipoMode, type AdaptativoTipoMode,
} from "@/services/simuladoService";

const ENEM_AREAS = [
  { id: "linguagens", nome: "Linguagens" },
  { id: "matematica", nome: "Matemática" },
  { id: "humanas", nome: "Ciências Humanas" },
  { id: "natureza", nome: "Ciências da Natureza" },
];

// Free daily limits
const FREE_DAILY_LIMIT = 15;
// Prova completa: block at question 12 (index 11) for free users
const FREE_PROVA_COMPLETA_LIMIT = 12;

interface Questao {
  id?: string;
  enunciado: string;
  alternativas: { letra: string; texto: string }[];
  resposta_correta: string;
  explicacao?: string;
  materia_nome?: string;
  topic_nome?: string;
}

// Metadata context for displaying on question cards
interface SimuladoMeta {
  banca_nome?: string;
  area_nome?: string;
  carreira_nome?: string;
  ano?: string;
  estado_nome?: string;
  materia_nome?: string;
  topic_nome?: string;
  subtopic_nome?: string;
}

export default function Simulado() {
  const { user, profile, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const modo = searchParams.get("modo") || "concurso";
  const continuarId = searchParams.get("continuar");
  const autostart = searchParams.get("autostart") === "true";
  const editalParam = searchParams.get("edital");
  const paramBancaNome = searchParams.get("banca_nome");
  const paramAreaNome = searchParams.get("area_nome");
  const paramNivel = searchParams.get("nivel");
  const paramEstado = searchParams.get("estado");
  const paramCadernoId = searchParams.get("caderno_id");
  const [autostartTriggered, setAutostartTriggered] = useState(false);
  const [editalConfig, setEditalConfig] = useState<any>(null);
  const [tipoResposta, setTipoResposta] = useState("multipla_escolha");

  const [nivel, setNivel] = useState("");
  const [quantidade, setQuantidade] = useState("5");
  const [loading, setLoading] = useState(false);
  const [resumeLoading, setResumeLoading] = useState(!!continuarId);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showConfirmSair, setShowConfirmSair] = useState(false);
  const [showInsuficiente, setShowInsuficiente] = useState(false);

  // Reference data
  const [carreiras, setCarreiras] = useState<FilterOption[]>([]);
  const [materias, setMaterias] = useState<FilterOption[]>([]);
  const [bancas, setBancas] = useState<FilterOption[]>([]);
  const [states, setStates] = useState<FilterOption[]>([]);
  const [esferas, setEsferas] = useState<FilterOption[]>([]);
  const [areas, setAreas] = useState<FilterOption[]>([]);
  const [topics, setTopics] = useState<FilterOption[]>([]);
  const [subtopics, setSubtopics] = useState<FilterOption[]>([]);

  // Filter selections
  const [carreiraId, setCarreiraId] = useState("");
  const [materiaId, setMateriaId] = useState("");
  const [bancaId, setBancaId] = useState("");
  const [stateId, setStateId] = useState("");
  const [esferaId, setEsferaId] = useState("");
  const [areaId, setAreaId] = useState("");
  const [anoConcurso, setAnoConcurso] = useState("");
  const [areaEnem, setAreaEnem] = useState("");
  const [anoEnem, setAnoEnem] = useState("");
  const [topicId, setTopicId] = useState("");
  const [subtopicId, setSubtopicId] = useState("");
  // Livre mode: seleção múltipla de tópicos (divide as questões entre os tópicos escolhidos)
  const [multiTopicIds, setMultiTopicIds] = useState<string[]>([]);

  // Simulado type mode (concurso)
  const [tipoMode, setTipoMode] = useState<SimuladoTipoMode>("disciplina");
  const [provaCompletaAvailable, setProvaCompletaAvailable] = useState(false);
  const [provaCompletaLoading, setProvaCompletaLoading] = useState(false);

  // Simulado state
  const [simuladoId, setSimuladoId] = useState<string | null>(null);
  const [questoes, setQuestoes] = useState<Questao[]>([]);
  const [respostas, setRespostas] = useState<Record<number, string>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [finalizando, setFinalizando] = useState(false);
  const [resultado, setResultado] = useState<any>(null);
  const [startTime, setStartTime] = useState(Date.now());
  const [tempoAcumulado, setTempoAcumulado] = useState(0);
  const finalizarRef = useRef<HTMLDivElement>(null);
  const [simuladoMeta, setSimuladoMeta] = useState<SimuladoMeta>({});

  const isFreePlan = !profile?.plano || profile.plano === "free";
  const isPremiumUser = profile?.plano && profile.plano !== "free";

  // Modal isolado: Prova Personalizada (não interfere no fluxo existente)
  const [showCustomProva, setShowCustomProva] = useState(false);

  // Animated loading messages
  const loadingMessages = [
    "🧠 Preparando questões com IA...",
    "📚 Selecionando conteúdos relevantes...",
    "✍️ Elaborando enunciados e alternativas...",
    "🔍 Verificando qualidade das questões...",
    "⚡ Quase pronto, finalizando...",
  ];
  const [loadingMsgIdx, setLoadingMsgIdx] = useState(0);
  useEffect(() => {
    if (!loading) { setLoadingMsgIdx(0); return; }
    const interval = setInterval(() => {
      setLoadingMsgIdx((prev) => (prev + 1) % loadingMessages.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [loading]);

  // Resume an in-progress simulado
  useEffect(() => {
    if (!continuarId || !user) return;
    const resume = async () => {
      setResumeLoading(true);
      try {
        const { data: sim } = await supabase
          .from("simulados").select("*, bancas:banca_id(nome), areas:area_id(nome), carreiras:carreira_id(nome), states:state_id(nome), materias:materia_id(nome), topics:topic_id(nome)")
          .eq("id", continuarId).eq("user_id", user.id).eq("status", "em_andamento").single();

        if (!sim) {
          toast({ title: "Simulado não encontrado ou já finalizado", variant: "destructive" });
          navigate("/dashboard"); return;
        }

        // Build metadata from saved simulado relations
        const resumeMeta: SimuladoMeta = {};
        if ((sim as any).bancas?.nome) resumeMeta.banca_nome = (sim as any).bancas.nome;
        if ((sim as any).areas?.nome) resumeMeta.area_nome = (sim as any).areas.nome;
        if ((sim as any).carreiras?.nome) resumeMeta.carreira_nome = (sim as any).carreiras.nome;
        if ((sim as any).states?.nome) resumeMeta.estado_nome = (sim as any).states.nome;
        if ((sim as any).materias?.nome) resumeMeta.materia_nome = (sim as any).materias.nome;
        if ((sim as any).topics?.nome) resumeMeta.topic_nome = (sim as any).topics.nome;
        setSimuladoMeta(resumeMeta);

        const { data: existingRespostas } = await supabase
          .from("respostas").select("*, questoes(id, enunciado, alternativas, resposta_correta, explicacao, materia_nome, materias:materia_id(nome), topics:topic_id(nome))")
          .eq("simulado_id", continuarId).order("created_at");

        let allQuestoes: Questao[] = [];
        const savedRespostas: Record<number, string> = {};

        if (existingRespostas && existingRespostas.length > 0) {
          allQuestoes = existingRespostas
            .map((r: any) => ({
              id: r.questoes?.id, enunciado: r.questoes?.enunciado || "",
              alternativas: Array.isArray(r.questoes?.alternativas) ? r.questoes.alternativas : [],
              resposta_correta: r.questoes?.resposta_correta || "", explicacao: r.questoes?.explicacao,
              materia_nome: r.questoes?.materias?.nome || r.questoes?.materia_nome || undefined,
              topic_nome: r.questoes?.topics?.nome || undefined,
            })).filter((q: Questao) => q.id && q.enunciado);

          existingRespostas.forEach((r: any, i: number) => {
            if (r.resposta_usuario) savedRespostas[i] = r.resposta_usuario;
          });
        }

        if (allQuestoes.length === 0) {
          // Simulado sem questões (geração interrompida): cancela em vez de finalizar com nota zero,
          // para não aparecer no histórico como se o aluno tivesse errado tudo.
          toast({ title: "Este simulado não foi gerado corretamente", description: "Ele foi removido. Gere um novo simulado.", variant: "destructive" });
          await supabase.from("simulados").update({ status: "cancelado", finished_at: new Date().toISOString() }).eq("id", continuarId);
          navigate(`/simulado?modo=${sim.modo}`); return;
        }

        // Detect if this is a prova_completa for gate logic
        if (sim.tipo === "prova_completa") setTipoMode("prova_completa");

        setSimuladoId(sim.id); setQuestoes(allQuestoes); setRespostas(savedRespostas);
        setTempoAcumulado(sim.tempo_gasto || 0); setStartTime(Date.now());
        const answeredCount = Object.keys(savedRespostas).length;
        setCurrentIdx(answeredCount < allQuestoes.length ? answeredCount : allQuestoes.length - 1);
        toast({ title: "Simulado retomado! Continue de onde parou." });
      } catch (err: any) {
        toast({ title: "Erro ao retomar simulado", description: err.message, variant: "destructive" });
        navigate("/dashboard");
      }
      setResumeLoading(false);
    };
    resume();
  }, [continuarId, user]);

  // Auto-save progress
  useEffect(() => {
    if (!simuladoId || resultado) return;
    const interval = setInterval(async () => {
      const respondidas = Object.keys(respostas).length;
      const tempoTotal = tempoAcumulado + Math.round((Date.now() - startTime) / 1000);
      await supabase.from("simulados").update({ ultima_questao_respondida: respondidas, tempo_gasto: tempoTotal }).eq("id", simuladoId);
    }, 30000);
    return () => clearInterval(interval);
  }, [simuladoId, respostas, resultado, startTime, tempoAcumulado]);

  const handleAnswer = async (letra: string) => {
    const newRespostas = { ...respostas, [currentIdx]: letra };
    setRespostas(newRespostas);
    if (simuladoId && questoes[currentIdx]?.id) {
      const q = questoes[currentIdx];
      await supabase.from("respostas").update({ resposta_usuario: letra, acertou: letra === q.resposta_correta }).eq("simulado_id", simuladoId).eq("questao_id", q.id);
      await supabase.from("simulados").update({ ultima_questao_respondida: Object.keys(newRespostas).length }).eq("id", simuladoId);
    }
  };

  // ─── Load reference data ──────────────────────────────────────
  useEffect(() => {
    if (continuarId) return;
    if (modo === "concurso") {
      Promise.all([fetchCarreiras(), fetchBancas(), fetchStates(), fetchEsferas(), fetchAreas("concurso")])
        .then(([c, b, s, e, a]) => {
          setCarreiras(c); setBancas(b); setStates(s); setEsferas(e); setAreas(a);
          if (autostart && !autostartTriggered) {
            if (paramBancaNome) {
              const matchedBanca = b.find((x: FilterOption) => x.nome.toLowerCase() === paramBancaNome.toLowerCase());
              if (matchedBanca) setBancaId(matchedBanca.id);
            }
            if (paramAreaNome) {
              const matchedArea = a.find((x: FilterOption) => x.nome.toLowerCase() === paramAreaNome.toLowerCase());
              if (matchedArea) setAreaId(matchedArea.id);
            }
            if (paramEstado) {
              const matchedState = s.find((x: FilterOption) => x.nome.toLowerCase() === paramEstado.toLowerCase() || (x as any).sigla?.toLowerCase() === paramEstado.toLowerCase());
              if (matchedState) setStateId(matchedState.id);
            }
            if (paramNivel) setNivel(paramNivel);
            setTipoMode("livre");
          }
        });
    }
  }, [modo, continuarId]);

  // Load edital config from sessionStorage
  useEffect(() => {
    if (editalParam !== "true") return;
    try {
      const raw = sessionStorage.getItem("edital_simulado_config");
      if (raw) setEditalConfig(JSON.parse(raw));
    } catch (e) { console.error("edital config parse error:", e); }
  }, [editalParam]);

  // Auto-start: trigger generation once filters are set
  useEffect(() => {
    if (!autostart || autostartTriggered || !user || !profile) return;
    if (modo === "concurso" && areaId && bancas.length > 0 && areas.length > 0) {
      setAutostartTriggered(true);
      setTimeout(() => { setShowConfirm(true); }, 500);
    }
  }, [autostart, autostartTriggered, areaId, bancaId, bancas, areas, user, profile]);

  // Edital auto-start: trigger when edital config is loaded
  useEffect(() => {
    if (editalParam !== "true" || !editalConfig || !user || !profile || autostartTriggered) return;
    setAutostartTriggered(true);
    setTipoMode("prova_completa");
    setTimeout(() => setShowConfirm(true), 500);
  }, [editalParam, editalConfig, user, profile, autostartTriggered]);

  // Cascading: área → matérias (concurso)
  useEffect(() => {
    if (continuarId) return;
    setMateriaId(""); setTopicId(""); setSubtopicId(""); setTopics([]); setSubtopics([]); setMultiTopicIds([]);
    if (!areaId) { setMaterias([]); return; }
    fetchMateriasByArea(areaId).then(setMaterias);
  }, [areaId, continuarId]);

  // Load topics when materia selected
  useEffect(() => {
    if (continuarId) return;
    setTopicId(""); setSubtopicId(""); setSubtopics([]); setMultiTopicIds([]);
    if (!materiaId) { setTopics([]); return; }
    fetchTopics(materiaId).then(setTopics);
  }, [materiaId, continuarId]);

  // Load subtopics when topic selected
  useEffect(() => {
    if (continuarId) return;
    setSubtopicId("");
    if (!topicId) { setSubtopics([]); return; }
    fetchSubtopics(topicId).then(setSubtopics);
  }, [topicId, continuarId]);

  // Check prova completa availability when banca + area selected (concurso)
  useEffect(() => {
    if (modo !== "concurso" || !bancaId || !areaId) {
      setProvaCompletaAvailable(false); return;
    }
    setProvaCompletaLoading(true);
    hasBancaDistribuicao(bancaId, areaId)
      .then((available) => setProvaCompletaAvailable(available))
      .finally(() => setProvaCompletaLoading(false));
  }, [bancaId, areaId, modo]);

  // New coin logic: Free users get FREE_DAILY_LIMIT questions/day for free
  // Beyond that, they need coins (1 coin = 1 question)
  // Premium users: unlimited, no coins needed
  const getCusto = () => {
    if (isPremiumUser) return 0;
    if (tipoMode === "prova_completa") return 0; // Free to start, gated at Q12
    return 0; // Free daily limit handles it
  };
  const custo = getCusto();

  const [showUpgradeGate, setShowUpgradeGate] = useState(false);

  const validarFiltros = () => {
    if (modo === "concurso") {
      if (tipoMode === "adaptativo") {
        // Adaptive mode needs no filters — uses performance data
        return true;
      }
      if (tipoMode === "prova_completa") {
        if (!stateId) { toast({ title: "Selecione o estado", variant: "destructive" }); return false; }
        if (!areaId) { toast({ title: "Selecione a área", variant: "destructive" }); return false; }
        if (!bancaId) { toast({ title: "Selecione a banca para prova completa", variant: "destructive" }); return false; }
      } else {
        if (!areaId) { toast({ title: "Selecione a área", variant: "destructive" }); return false; }
        if (tipoMode === "disciplina" && !materiaId) { toast({ title: "Selecione a matéria", variant: "destructive" }); return false; }
      }
    } else {
      if (!areaEnem) { toast({ title: "Selecione a área do ENEM", variant: "destructive" }); return false; }
    }
    return true;
  };

  const handleGerarClick = async () => {
    if (!validarFiltros()) return;

    // Check daily limit for free users (non prova_completa)
    if (isFreePlan && tipoMode !== "prova_completa") {
      const { data: limitData } = await supabase.rpc("check_daily_limit", { _user_id: user!.id });
      const limit = limitData as any;
      if (limit && !limit.pode_gerar) {
        // Check if user has coins to continue
        const qtd = parseInt(quantidade);
        if ((profile?.saldo_moedas ?? 0) < qtd) {
          setShowInsuficiente(true);
          return;
        }
        // Will use coins
      }
    }

    setShowConfirm(true);
  };

  const handleConfirmarGerar = async () => {
    setShowConfirm(false);
    setLoading(true);
    try {
      // Check daily limit and deduct coins if needed for free users
      if (isFreePlan && tipoMode !== "prova_completa") {
        const { data: limitData } = await supabase.rpc("check_daily_limit", { _user_id: user!.id });
        const limit = limitData as any;
        const qtd = parseInt(quantidade);
        
        if (limit && !limit.pode_gerar) {
          // Beyond daily limit — use coins (1 coin = 1 question)
          const coinCost = qtd;
          if ((profile?.saldo_moedas ?? 0) < coinCost) {
            setShowInsuficiente(true);
            setLoading(false);
            return;
          }
          const { error: moedaErr } = await supabase.rpc("descontar_moedas", { _user_id: user!.id, _valor: coinCost, _descricao: `Simulado extra ${qtd} questões (além do limite diário)` });
          if (moedaErr) throw new Error(moedaErr.message);
        }
      }

      let qtd = tipoMode === "disciplina" ? 40 : parseInt(quantidade);
      let bodyPayload: any = { quantidade: qtd, nivel: nivel || "medio", modo, tipo_resposta: tipoResposta };
      let provaCompletaContext = "";

      // Fetch previously answered question enunciados to avoid repeats
      let excludeEnunciados: string[] = [];
      if (tipoMode === "disciplina" && materiaId && user) {
        try {
          const { data: finishedSims } = await supabase
            .from("simulados").select("id")
            .eq("user_id", user.id).eq("status", "finalizado");
          const simIds = finishedSims?.map((s: any) => s.id) || [];
          if (simIds.length > 0) {
            const { data: prevQuestoes } = await supabase
              .from("respostas")
              .select("questao_id, questoes!inner(enunciado, materia_id)")
              .eq("questoes.materia_id", materiaId)
              .in("simulado_id", simIds)
              .limit(200);
            if (prevQuestoes && prevQuestoes.length > 0) {
              excludeEnunciados = prevQuestoes
                .map((r: any) => r.questoes?.enunciado?.slice(0, 100))
                .filter(Boolean);
            }
          }
        } catch (e) {
          console.warn("Erro ao buscar questões anteriores:", e);
        }
      }

      // Build metadata context from selected filters
      const meta: SimuladoMeta = {};
      if (modo === "concurso") {
        if (bancaId) meta.banca_nome = bancas.find(b => b.id === bancaId)?.nome;
        if (areaId) meta.area_nome = areas.find(a => a.id === areaId)?.nome;
        if (carreiraId) meta.carreira_nome = carreiras.find(c => c.id === carreiraId)?.nome;
        if (stateId) meta.estado_nome = states.find(s => s.id === stateId)?.nome;
        if (anoConcurso) meta.ano = anoConcurso;
        if (materiaId) meta.materia_nome = materias.find(m => m.id === materiaId)?.nome;
        if (topicId) meta.topic_nome = topics.find(t => t.id === topicId)?.nome;
        if (subtopicId) meta.subtopic_nome = subtopics.find(s => s.id === subtopicId)?.nome;
        if (!topicId && multiTopicIds.length > 0) {
          meta.topic_nome = multiTopicIds.length === 1
            ? topics.find(t => t.id === multiTopicIds[0])?.nome
            : `${multiTopicIds.length} tópicos`;
        }
      } else {
        if (areaEnem) meta.area_nome = ENEM_AREAS.find(a => a.id === areaEnem)?.nome;
        if (anoEnem) meta.ano = anoEnem;
      }
      setSimuladoMeta(meta);

      if (editalParam === "true" && editalConfig) {
        const distribuicaoJson = editalConfig.distribuicao_json || [];
        const totalQuestoes = editalConfig.total_questoes || distribuicaoJson.reduce((s: number, d: any) => s + (d.quantidade || 10), 0);
        qtd = totalQuestoes;
        const editalNome = editalConfig.cargo || editalConfig.edital_nome || "Simulado por Edital";
        setSimuladoMeta({ area_nome: editalNome });
        bodyPayload = {
          ...bodyPayload,
          quantidade: qtd,
          provaCompleta: true,
          usar_banco_real: true,
          distribuicao_json: distribuicaoJson,
        };
      } else if (tipoMode === "prova_completa" && modo === "concurso") {
        const config = await getProvaCompletaConfig(bancaId, areaId, carreiraId || undefined);
        if (config.totalQuestoes === 0) {
          toast({ title: "Nenhuma distribuição encontrada", variant: "destructive" }); setLoading(false); return;
        }
        qtd = config.totalQuestoes;
        provaCompletaContext = buildProvaCompletaPromptContext(config.distribuicao);
        bodyPayload = {
          ...bodyPayload,
          quantidade: qtd,
          banca: bancaId || undefined,
          carreira: carreiraId || undefined,
          area: areaId || undefined,
          state: stateId || undefined,
          esfera: esferaId || undefined,
          provaCompleta: true,
          distribuicao: provaCompletaContext,
        };
      } else if (tipoMode === "adaptativo" && modo === "concurso") {
        // Adaptive mode: fetch weak areas and generate questions targeting them
        const { data: pontosFrageis } = await supabase.rpc("get_pontos_fracos", { _user_id: user!.id, _limit: 5 });
        const weakAreas = (pontosFrageis as any[]) || [];
        const adaptiveContext = weakAreas.length > 0
          ? `FOQUE NAS SEGUINTES ÁREAS FRACAS DO ALUNO (priorize questões desses assuntos):\n${weakAreas.map((p: any) => `- ${p.materia_nome}${p.topic_nome ? ' > ' + p.topic_nome : ''}${p.subtopic_nome ? ' > ' + p.subtopic_nome : ''} (taxa de acerto: ${p.taxa_acerto}%)`).join('\n')}`
          : '';
        bodyPayload = {
          ...bodyPayload,
          quantidade: parseInt(quantidade),
          area: areaId || undefined,
          adaptativo: true,
          adaptive_context: adaptiveContext,
        };
        // Set metadata
        const adaptMeta: SimuladoMeta = { area_nome: "Simulado Adaptativo" };
        setSimuladoMeta(adaptMeta);
      } else if (modo === "concurso") {
        // Caso especial (livre): usuário escolheu múltiplos tópicos → dividir a quantidade entre eles
        const usaMultiTopicos =
          tipoMode === "livre" && materiaId && multiTopicIds.length >= 2 && !topicId;
        if (usaMultiTopicos) {
          const total = parseInt(quantidade);
          const k = multiTopicIds.length;
          const base = Math.floor(total / k);
          const resto = total - base * k;
          const materiaNome = materias.find(m => m.id === materiaId)?.nome || "";
          const topicosSelecionados = multiTopicIds.map((tid, i) => {
            const nome = topics.find(t => t.id === tid)?.nome || "";
            const qtdTopico = base + (i < resto ? 1 : 0);
            return { nome, quantidade: qtdTopico };
          }).filter(t => t.quantidade > 0);

          const distribuicaoText = topicosSelecionados
            .map(t => `${t.quantidade} questões de ${materiaNome}\n  Tópicos OBRIGATÓRIOS (use APENAS este assunto, NÃO gere nada fora):\n- ${t.nome}`)
            .join("\n\n");

          bodyPayload = {
            ...bodyPayload,
            quantidade: total,
            materia: materiaId || undefined,
            banca: bancaId || undefined,
            carreira: carreiraId || undefined,
            area: areaId || undefined,
            state: stateId || undefined,
            esfera: esferaId || undefined,
            ano: anoConcurso ? parseInt(anoConcurso) : undefined,
            provaCompleta: true,
            distribuicao: distribuicaoText,
            distribuicao_json: topicosSelecionados.map(t => ({
              quantidade: t.quantidade,
              materia_nome: materiaNome,
              topicos: [t.nome],
            })),
            ...(excludeEnunciados.length > 0 ? { exclude_enunciados: excludeEnunciados } : {}),
          };
        } else {
          bodyPayload = {
            ...bodyPayload,
            materia: materiaId || undefined,
            banca: bancaId || undefined,
            carreira: carreiraId || undefined,
            area: areaId || undefined,
            state: stateId || undefined,
            esfera: esferaId || undefined,
            ano: anoConcurso ? parseInt(anoConcurso) : undefined,
            topic: topicId || (multiTopicIds.length === 1 ? multiTopicIds[0] : undefined),
            subtopic: subtopicId || undefined,
            ...(excludeEnunciados.length > 0 ? { exclude_enunciados: excludeEnunciados } : {}),
          };
        }
      } else {
        bodyPayload = { ...bodyPayload, area: ENEM_AREAS.find(a => a.id === areaEnem)?.nome, ano: anoEnem || undefined };
      }

      const abortController = new AbortController();
      const timeoutId = setTimeout(() => abortController.abort(), 120000); // 2 min timeout
      
      let aiData: any;
      let aiError: any;
      try {
        console.log("Calling generate-questions with payload:", JSON.stringify(bodyPayload));
        const result = await supabase.functions.invoke("generate-questions", { 
          body: bodyPayload,
        });
        aiData = result.data;
        aiError = result.error;
        console.log("generate-questions response:", { hasData: !!aiData, hasError: !!aiError, questoesCount: aiData?.questoes?.length });
      } catch (invokeErr: any) {
        clearTimeout(timeoutId);
        console.error("generate-questions invoke error:", invokeErr);
        if (invokeErr.name === "AbortError") throw new Error("Tempo esgotado. Tente com menos questões.");

        let extractedMessage: string | null = null;
        const edgeContext = invokeErr?.context;

        if (edgeContext?.clone) {
          try {
            const errorJson = await edgeContext.clone().json();
            if (typeof errorJson?.error === "string") extractedMessage = errorJson.error;
            else if (typeof errorJson?.message === "string") extractedMessage = errorJson.message;
          } catch (_jsonErr) {
            try {
              const errorText = await edgeContext.clone().text();
              if (errorText) {
                try {
                  const parsed = JSON.parse(errorText);
                  if (typeof parsed?.error === "string") extractedMessage = parsed.error;
                  else if (typeof parsed?.message === "string") extractedMessage = parsed.message;
                  else extractedMessage = errorText;
                } catch {
                  extractedMessage = errorText;
                }
              }
            } catch (_textErr) {
              // no-op
            }
          }
        }

        throw new Error(extractedMessage || invokeErr?.message || "Erro ao gerar questões");
      }
      clearTimeout(timeoutId);
      
      if (aiError) {
        console.error("AI function error:", aiError);
        throw new Error(typeof aiError === 'string' ? aiError : aiError.message || "Erro ao gerar questões");
      }
      if (aiData?.error) {
        console.error("AI data error:", aiData.error);
        throw new Error(aiData.error);
      }

      // Handle case where response is not parsed JSON
      if (!aiData || typeof aiData !== 'object') {
        console.error("Unexpected aiData type:", typeof aiData, aiData);
        throw new Error("Resposta inválida do servidor. Tente novamente.");
      }

      const generatedQuestoes: Questao[] = (aiData.questoes || []).map((q: any) => ({
        ...q,
        // Fallback: if AI didn't return materia_nome, use selected matéria name
        materia_nome: q.materia_nome || (materiaId ? materias.find(m => m.id === materiaId)?.nome : undefined),
      }));
      if (generatedQuestoes.length === 0) {
        toast({ title: "IA não retornou questões", description: "Tente novamente ou altere os filtros.", variant: "destructive" });
        setLoading(false); return;
      }

      // Increment daily usage (for missão/meta diária)
      // Mantém regra antiga do free para prova completa (não contabiliza nesse modo)
      const isEditalMode = editalParam === "true" && editalConfig;
      if (!isFreePlan || (tipoMode !== "prova_completa" && !isEditalMode)) {
        await supabase.rpc("incrementar_uso_diario", { _user_id: user!.id, _quantidade: generatedQuestoes.length });
      }

      const simTipo = (tipoMode === "prova_completa" || isEditalMode) ? "prova_completa" : "normal";
      const { data: sim, error: sErr } = await supabase.from("simulados").insert({
        user_id: user!.id, tipo: simTipo, quantidade: generatedQuestoes.length, total_questoes: generatedQuestoes.length,
        carreira_id: carreiraId || null, materia_id: materiaId || null, banca_id: bancaId || null,
        state_id: stateId || null, esfera_id: esferaId || null, area_id: areaId || null, modo,
        topic_id: topicId || null,
        subtopic_id: subtopicId || null,
      }).select().single();
      if (sErr) throw sErr;

      // Questões que já vêm do servidor com id (banco compartilhado) não precisam ser salvas de novo.
      const questoesInsert = generatedQuestoes.filter(q => !q.id).map(q => ({
        enunciado: q.enunciado, alternativas: q.alternativas as any, resposta_correta: q.resposta_correta,
        explicacao: q.explicacao || null, modo, materia_id: materiaId || null,
        area_id: areaId || null,
        topic_id: topicId || null, banca_id: bancaId || null, subtopic_id: subtopicId || null, source: "ai_generated",
      }));
      let savedQuestoes: { id: string }[] | null = null;
      if (questoesInsert.length > 0) {
        const { data: savedData, error: qErr } = await supabase.from("questoes").insert(questoesInsert).select("id");
        if (qErr) console.error("Erro ao salvar questões:", qErr);
        savedQuestoes = savedData as { id: string }[] | null;
      }

      let novaIdx = 0;
      const questoesComId = generatedQuestoes.map((q) => q.id ? q : ({ ...q, id: savedQuestoes?.[novaIdx++]?.id || undefined }));
      const respostasInsert = questoesComId.filter(q => q.id).map(q => ({
        simulado_id: sim.id, questao_id: q.id!, resposta_usuario: null, acertou: null, tempo_resposta: 0,
      }));
      let respErr: any = null;
      if (respostasInsert.length > 0) {
        const { error } = await supabase.from("respostas").insert(respostasInsert);
        respErr = error;
      }
      // Se nenhuma questão foi vinculada ao simulado, cancela para não deixar um simulado vazio
      // (que depois seria arquivado como se o aluno tivesse errado tudo).
      if (respostasInsert.length === 0 || respErr) {
        console.error("Falha ao vincular questões ao simulado:", respErr);
        await supabase.from("simulados").update({ status: "cancelado", finished_at: new Date().toISOString() }).eq("id", sim.id);
        throw new Error("Não foi possível salvar as questões do simulado. Tente novamente.");
      }

      setSimuladoId(sim.id); setQuestoes(questoesComId); setCurrentIdx(0);
      setRespostas({}); setStartTime(Date.now()); setTempoAcumulado(0);
      await refreshProfile();
      toast({ title: `Simulado gerado! ${generatedQuestoes.length} questões.` });
    } catch (err: any) { toast({ title: "Erro ao gerar simulado", description: err.message, variant: "destructive" }); }
    setLoading(false);
  };

  const handleVoltar = () => {
    if (simuladoId && questoes.length > 0 && !resultado) { setShowConfirmSair(true); }
    else { navigate("/dashboard"); }
  };

  const handleSairSalvando = async () => {
    setShowConfirmSair(false);
    if (simuladoId) {
      const tempoTotal = tempoAcumulado + Math.round((Date.now() - startTime) / 1000);
      await supabase.from("simulados").update({ ultima_questao_respondida: Object.keys(respostas).length, tempo_gasto: tempoTotal }).eq("id", simuladoId);
    }
    navigate("/dashboard");
  };

  const handleFinalizar = async () => {
    setFinalizando(true);
    try {
      let acertos = 0;
      const tempoTotal = tempoAcumulado + Math.round((Date.now() - startTime) / 1000);
      for (let i = 0; i < questoes.length; i++) { if (respostas[i] === questoes[i].resposta_correta) acertos++; }
      const nota = Math.round((acertos / questoes.length) * 100);

      // XP: 1 point per correct answer only
      const xpGanho = acertos;
      if (xpGanho > 0) await supabase.rpc("adicionar_xp", { _user_id: user!.id, _xp_ganho: xpGanho });
      await supabase.from("simulados").update({ pontuacao: nota, acertos, tempo_gasto: tempoTotal, status: "finalizado", finished_at: new Date().toISOString(), ultima_questao_respondida: questoes.length }).eq("id", simuladoId!);

      // Update performance tracking per question
      for (let i = 0; i < questoes.length; i++) {
        const q = questoes[i];
        if (q?.id) {
          const acertou = respostas[i] === q.resposta_correta;
          await supabase.from("respostas").update({ resposta_usuario: respostas[i] || null, acertou }).eq("simulado_id", simuladoId!).eq("questao_id", q.id);
          // Track performance - fire and forget
          if (materiaId) {
            supabase.rpc("atualizar_desempenho", {
              _user_id: user!.id,
              _materia_id: materiaId,
              _topic_id: topicId || null,
              _subtopic_id: subtopicId || null,
              _acertou: acertou,
            }).then(() => {});
          }
        }
      }

      await refreshProfile();
      setResultado({ nota, acertos, total: questoes.length, xpGanho, tempoTotal, tempoMedioPorQuestao: Math.round(tempoTotal / questoes.length) });
      toast({ title: `Simulado finalizado! Nota: ${nota}%` });
    } catch (err: any) { toast({ title: "Erro ao finalizar", description: err.message, variant: "destructive" }); }
    setFinalizando(false);
  };

  // ─── Render: Loading state ────────────────────────────────────
  if (resumeLoading) {
    return (
      <div className="flex min-h-screen flex-col bg-background"><AppHeader />
        <main className="container flex flex-1 items-center justify-center">
          <div className="text-center space-y-3">
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <p className="text-muted-foreground">Carregando seu simulado...</p>
          </div>
        </main>
      <AppFooter /></div>
    );
  }

  // ─── Render: Resultado ────────────────────────────────────────
  if (resultado) {
    return (
      <div className="flex min-h-screen flex-col bg-background"><AppHeader /><main className="container max-w-3xl lg:max-w-4xl flex-1 py-8">
        <Button variant="ghost" className="mb-4 gap-2" onClick={() => navigate("/dashboard")}><ArrowLeft className="h-4 w-4" /> Voltar ao Dashboard</Button>
        <Card><CardHeader className="text-center"><CardTitle className="font-display text-3xl">📊 Relatório do Simulado</CardTitle></CardHeader><CardContent className="space-y-6">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          <div className="rounded-lg bg-primary/10 p-4 text-center"><p className="text-sm text-muted-foreground">Nota</p><p className="text-3xl font-bold text-primary">{resultado.nota}%</p></div>
          <div className="rounded-lg bg-accent/10 p-4 text-center"><p className="text-sm text-muted-foreground">Acertos</p><p className="text-3xl font-bold text-accent">{resultado.acertos}/{resultado.total}</p></div>
          <div className="rounded-lg bg-warning/10 p-4 text-center"><p className="text-sm text-muted-foreground">XP Ganho</p><p className="text-3xl font-bold text-warning">+{resultado.xpGanho}</p></div>
        </div>
        <div><h3 className="mb-3 font-display text-lg font-semibold">Correção Detalhada</h3><div className="space-y-3">{questoes.map((q, i) => { const resp = respostas[i]; const correta = resp === q.resposta_correta; const materiaNome = q.materia_nome || simuladoMeta.materia_nome; const topicNome = q.topic_nome || simuladoMeta.topic_nome; return (<Card key={i} className={`border-l-4 ${correta ? "border-l-accent" : "border-l-destructive"}`}><CardContent className="pt-4">
          <div className="mb-1.5 flex flex-wrap gap-1">
            {simuladoMeta.area_nome && <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">📂 {simuladoMeta.area_nome}</span>}
            {materiaNome && <span className="text-[10px] font-medium text-primary bg-primary/10 rounded-full px-2 py-0.5">📚 {materiaNome}</span>}
            {topicNome && <span className="text-[10px] font-medium text-accent-foreground bg-accent/10 rounded-full px-2 py-0.5">📖 {topicNome}</span>}
            {simuladoMeta.banca_nome && <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">🏛️ {simuladoMeta.banca_nome}</span>}
            {simuladoMeta.carreira_nome && <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">💼 {simuladoMeta.carreira_nome}</span>}
            {simuladoMeta.estado_nome && <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">📍 {simuladoMeta.estado_nome}</span>}
            {simuladoMeta.ano && <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5">📅 {simuladoMeta.ano}</span>}
          </div>
          <p className="mb-2 text-sm font-medium">{i+1}. {q.enunciado}</p><p className="text-xs"><span className={resp ? (correta ? "text-accent" : "text-destructive") : "text-muted-foreground"}>Sua: {resp || "—"}</span> | <span className="font-medium text-accent">Correta: {q.resposta_correta}</span></p>{q.explicacao && <p className="mt-2 text-xs text-muted-foreground italic">{q.explicacao}</p>}</CardContent></Card>); })}</div></div>
        <div className="flex gap-3 justify-center"><Button onClick={() => navigate("/dashboard")}>Voltar</Button><Button variant="outline" onClick={() => { setResultado(null); setSimuladoId(null); setQuestoes([]); }}>Novo Simulado</Button></div>
      </CardContent></Card></main><AppFooter /></div>
    );
  }

  // ─── Render: Active quiz ──────────────────────────────────────
  if (simuladoId && questoes.length > 0) {
    const q = questoes[currentIdx]; const respondidas = Object.keys(respostas).length; const progresso = Math.round((respondidas / questoes.length) * 100);
    const isProvaCompleta = tipoMode === "prova_completa";
    const isDisciplina = tipoMode === "disciplina";
    // Free users: limited to FREE_PROVA_COMPLETA_LIMIT for prova_completa, FREE_DAILY_LIMIT for disciplina
    const freeAnswerLimit = isProvaCompleta ? FREE_PROVA_COMPLETA_LIMIT : (isDisciplina ? FREE_DAILY_LIMIT : questoes.length);
    const isLockedQuestion = isFreePlan && currentIdx >= freeAnswerLimit;
    const effectiveLimit = isFreePlan ? freeAnswerLimit : questoes.length;
    const allAnswered = Object.keys(respostas).filter(k => parseInt(k) < effectiveLimit).length >= effectiveLimit;
    const isLastQuestion = currentIdx === effectiveLimit - 1;

    return (
      <div className="flex min-h-screen flex-col bg-background"><AppHeader /><main className="container max-w-2xl lg:max-w-3xl flex-1 py-8">
        <Button variant="ghost" className="mb-4 gap-2" onClick={handleVoltar}><ArrowLeft className="h-4 w-4" /> Voltar</Button>
        <div className="mb-4 space-y-2"><div className="flex items-center justify-between"><span className="text-sm text-muted-foreground">Questão {currentIdx+1} de {questoes.length}</span><span className="text-xs text-muted-foreground">{respondidas}/{questoes.length} respondidas</span></div><Progress value={progresso} className="h-2" /></div>
        
        {isLockedQuestion ? (
          <Card className="border-primary/30">
            <CardContent className="pt-6 text-center space-y-4">
              <div className="text-4xl">🔒</div>
              <h3 className="font-display text-xl font-bold">
                {isProvaCompleta ? "Para continuar a prova completa, assine o Plano Pro." : "Você atingiu o limite do seu plano."}
              </h3>
              <p className="text-sm text-muted-foreground">
                Você respondeu <strong>{freeAnswerLimit} questões</strong>{isProvaCompleta ? " da Prova Completa" : " do simulado"}.
                Para desbloquear todas as <strong>{questoes.length} questões</strong>, assine um plano.
              </p>
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                💡 Com um plano pago você responde todas as {questoes.length} questões sem limite!
              </div>
              <div className="flex gap-3 justify-center">
                <Button variant="outline" onClick={() => setCurrentIdx(freeAnswerLimit - 1)}>Voltar às questões</Button>
                <Button onClick={() => navigate("/planos")}>Ver Planos</Button>
              </div>
              <Button variant="ghost" size="sm" className="text-xs text-muted-foreground" onClick={handleFinalizar} disabled={finalizando}>
                {finalizando && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}Finalizar com {Math.min(respondidas, freeAnswerLimit)} questões
              </Button>
            </CardContent>
          </Card>
        ) : (
          <QuestionCard
            question={q}
            currentIdx={currentIdx}
            selectedAnswer={respostas[currentIdx]}
            onAnswer={handleAnswer}
            simuladoMeta={simuladoMeta}
          />
        )}

        <div className="mt-4 flex justify-between">
          <Button variant="outline" disabled={currentIdx === 0} onClick={() => setCurrentIdx(i => i-1)}>
            <ChevronLeft className="mr-1 h-4 w-4" />Anterior
          </Button>
          {allAnswered && isLastQuestion ? (
            <Button onClick={handleFinalizar} disabled={finalizando} className="bg-green-600 hover:bg-green-700 text-white gap-1.5">
              {finalizando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              Finalizar Simulado
            </Button>
          ) : (
            <Button disabled={isLastQuestion || (isFreePlan && currentIdx >= freeAnswerLimit - 1)} onClick={() => setCurrentIdx(i => i+1)}>
              Próxima<ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-1 justify-center">{questoes.map((_, i) => {
          const locked = isFreePlan && i >= freeAnswerLimit;
          return (<button key={i} onClick={() => !locked && setCurrentIdx(i)} className={`h-8 w-8 rounded text-xs font-medium transition-colors ${locked ? "bg-muted text-muted-foreground/50 cursor-not-allowed" : i === currentIdx ? "bg-primary text-primary-foreground" : respostas[i] ? "bg-accent/20 text-accent" : "bg-secondary text-muted-foreground"}`}>{locked ? "🔒" : i+1}</button>);
        })}</div>
        {!(allAnswered && isLastQuestion) && (
          <div ref={finalizarRef} className="mt-6 flex justify-center">
            <Button variant="outline" size="sm" className="text-destructive border-destructive/40 hover:bg-destructive/10 text-sm" onClick={handleFinalizar} disabled={finalizando}>
              {finalizando && <Loader2 className="mr-2 h-3 w-3 animate-spin" />}Finalizar ({respondidas}/{effectiveLimit})
            </Button>
          </div>
        )}
      </main><AppFooter /></div>
    );
  }

  // ─── Render: Configuration form ───────────────────────────────
  return (
    <div className="flex min-h-screen flex-col bg-background"><AppHeader /><main className="container max-w-lg lg:max-w-2xl flex-1 py-8">
      <Button variant="ghost" className="mb-4 gap-2" onClick={() => navigate("/dashboard")}><ArrowLeft className="h-4 w-4" /> Voltar ao Dashboard</Button>
      <h1 className="mb-6 font-display text-2xl font-bold">{modo === "enem" ? "🎓 Simulado ENEM" : "🎯 Gerar Simulado"}</h1>
      <p className="mb-4 text-sm text-muted-foreground">Selecione os filtros abaixo para gerar um simulado personalizado.</p>
      <Card><CardContent className="space-y-4 pt-6">

        {/* ─── CONCURSO MODE ─────────────────────────────────── */}
        {modo === "concurso" ? (<>
          {/* Botão isolado: Prova Personalizada (não interfere nos modos existentes) */}
          <div className="rounded-lg border border-primary/30 bg-gradient-to-r from-primary/5 to-accent/5 p-3">
            <Button
              variant="outline"
              className="w-full justify-start gap-2 border-primary/40 hover:bg-primary/10"
              onClick={() => setShowCustomProva(true)}
              type="button"
            >
              🛠️ <span className="font-medium">Montar Prova Personalizada</span>
              <span className="ml-auto text-xs text-muted-foreground">Defina questões por matéria</span>
            </Button>
          </div>

          {/* Tipo de simulado */}
          <div className="space-y-2">
            <Label className="font-semibold">Tipo de Simulado</Label>
            <RadioGroup value={tipoMode} onValueChange={(v) => setTipoMode(v as SimuladoTipoMode)} className="flex flex-col gap-2">
              <div className="flex items-center space-x-2 rounded-lg border p-3 cursor-pointer hover:bg-secondary/50" onClick={() => setTipoMode("livre")}>
                <RadioGroupItem value="livre" id="tipo-livre" />
                <Label htmlFor="tipo-livre" className="cursor-pointer flex-1">
                  <span className="font-medium">🔘 Simulado Livre</span>
                  <p className="text-xs text-muted-foreground">Questões da área sem filtro de disciplina</p>
                </Label>
              </div>
              <div className="flex items-center space-x-2 rounded-lg border p-3 cursor-pointer hover:bg-secondary/50" onClick={() => setTipoMode("disciplina")}>
                <RadioGroupItem value="disciplina" id="tipo-disciplina" />
                <Label htmlFor="tipo-disciplina" className="cursor-pointer flex-1">
                  <span className="font-medium">🔘 Por Matéria + Assunto</span>
                  <p className="text-xs text-muted-foreground">Foco em uma matéria e assunto específico</p>
                </Label>
              </div>
              <div className="flex items-center space-x-2 rounded-lg border p-3 cursor-pointer hover:bg-secondary/50" onClick={() => setTipoMode("prova_completa")}>
                <RadioGroupItem value="prova_completa" id="tipo-prova" />
                <Label htmlFor="tipo-prova" className="cursor-pointer flex-1">
                  <span className="font-medium">🔘 Prova Completa por Banca</span>
                  <p className="text-xs text-muted-foreground">Distribuição realista baseada em editais</p>
                </Label>
              </div>
              <div className="flex items-center space-x-2 rounded-lg border border-primary/30 bg-primary/5 p-3 cursor-pointer hover:bg-primary/10" onClick={() => setTipoMode("adaptativo")}>
                <RadioGroupItem value="adaptativo" id="tipo-adaptativo" />
                <Label htmlFor="tipo-adaptativo" className="cursor-pointer flex-1">
                  <span className="font-medium">🧠 Simulado Adaptativo</span>
                  <p className="text-xs text-muted-foreground">IA foca nos seus pontos fracos (60% fraco, 30% médio, 10% forte)</p>
                </Label>
              </div>
            </RadioGroup>
          </div>

          {/* Adaptativo: minimal config */}
          {tipoMode === "adaptativo" ? (<>
            <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 space-y-2">
              <p className="text-sm font-medium">🧠 Como funciona o Simulado Adaptativo?</p>
              <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4">
                <li><strong>60%</strong> das questões focam nos seus pontos fracos</li>
                <li><strong>30%</strong> em temas de desempenho médio</li>
                <li><strong>10%</strong> em áreas já dominadas (revisão)</li>
              </ul>
              <p className="text-xs text-muted-foreground italic">Quanto mais simulados você fizer, mais inteligente ele fica!</p>
            </div>
          </>) : tipoMode === "prova_completa" ? (<>
            <div className="space-y-2"><Label>Estado *</Label><Select value={stateId} onValueChange={setStateId}><SelectTrigger><SelectValue placeholder="Selecione o estado" /></SelectTrigger><SelectContent>{states.map(s => <SelectItem key={s.id} value={s.id}>{s.nome} ({(s as any).sigla})</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Esfera</Label><Select value={esferaId} onValueChange={setEsferaId}><SelectTrigger><SelectValue placeholder="Todas" /></SelectTrigger><SelectContent>{esferas.map(e => <SelectItem key={e.id} value={e.id}>{e.nome}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Área *</Label><Select value={areaId} onValueChange={setAreaId}><SelectTrigger><SelectValue placeholder="Selecione a área" /></SelectTrigger><SelectContent>{areas.map(a => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Carreira (opcional)</Label><Select value={carreiraId} onValueChange={setCarreiraId}><SelectTrigger><SelectValue placeholder="Todas" /></SelectTrigger><SelectContent>{carreiras.map(c => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Banca *</Label><Select value={bancaId} onValueChange={setBancaId}><SelectTrigger><SelectValue placeholder="Selecione a banca" /></SelectTrigger><SelectContent>{bancas.map(b => <SelectItem key={b.id} value={b.id}>{b.nome}</SelectItem>)}</SelectContent></Select></div>
            
            {bancaId && areaId && (
              <div className={`rounded-lg border p-3 text-sm ${provaCompletaAvailable ? "border-accent bg-accent/5 text-accent" : "border-primary/20 bg-primary/5 text-foreground"}`}>
                {provaCompletaLoading ? (
                  <span className="flex items-center gap-2"><Loader2 className="h-3 w-3 animate-spin" /> Verificando distribuição...</span>
                ) : provaCompletaAvailable ? (
                  "✅ Distribuição oficial disponível para esta banca/área"
                ) : (
                  "📋 Será gerada uma distribuição balanceada automática para esta combinação"
                )}
              </div>
            )}
          </>) : (<>
            {/* Livre / Disciplina: filtros completos */}
            <div className="space-y-2"><Label>Área *</Label><Select value={areaId} onValueChange={setAreaId}><SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger><SelectContent>{areas.map(a => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}</SelectContent></Select></div>
            
            {/* Matéria filter — available for both livre and disciplina */}
            {(tipoMode === "disciplina" || tipoMode === "livre") && (
              <>
                <div className="space-y-2"><Label>{tipoMode === "disciplina" ? "Matéria *" : "Matéria (opcional)"}</Label><Select value={materiaId} onValueChange={setMateriaId} disabled={!areaId}><SelectTrigger><SelectValue placeholder={areaId ? (tipoMode === "livre" ? "Todas as matérias" : "Selecione") : "Selecione a área primeiro"} /></SelectTrigger><SelectContent>{materias.map(m => <SelectItem key={m.id} value={m.id}>{m.nome}</SelectItem>)}</SelectContent></Select></div>
                {topics.length > 0 && tipoMode === "disciplina" && (
                  <div className="space-y-2"><Label>Tópico (opcional)</Label><Select value={topicId} onValueChange={setTopicId}><SelectTrigger><SelectValue placeholder="Todos os tópicos" /></SelectTrigger><SelectContent>{topics.map(t => <SelectItem key={t.id} value={t.id}>{t.nome}</SelectItem>)}</SelectContent></Select></div>
                )}
                {topics.length > 0 && tipoMode === "livre" && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label>Tópicos (opcional)</Label>
                      {multiTopicIds.length > 0 && (
                        <button
                          type="button"
                          className="text-xs text-primary hover:underline"
                          onClick={() => setMultiTopicIds([])}
                        >
                          Limpar
                        </button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto rounded-md border border-input bg-background p-2 space-y-1">
                      {topics.map(t => {
                        const checked = multiTopicIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className="flex items-center gap-2 rounded px-2 py-1.5 text-sm cursor-pointer hover:bg-muted/50"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(v) => {
                                setMultiTopicIds(prev =>
                                  v ? [...prev, t.id] : prev.filter(id => id !== t.id)
                                );
                              }}
                            />
                            <span className="flex-1">{t.nome}</span>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {multiTopicIds.length === 0
                        ? "Selecione quantos tópicos quiser — as questões serão divididas igualmente entre eles."
                        : multiTopicIds.length === 1
                          ? "1 tópico selecionado — todas as questões serão deste tópico."
                          : `${multiTopicIds.length} tópicos selecionados — ${quantidade} questões serão divididas entre eles.`}
                    </p>
                  </div>
                )}
                {subtopics.length > 0 && tipoMode === "disciplina" && (
                  <div className="space-y-2"><Label>Subtópico (opcional)</Label><Select value={subtopicId} onValueChange={setSubtopicId}><SelectTrigger><SelectValue placeholder="Todos os subtópicos" /></SelectTrigger><SelectContent>{subtopics.map(s => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}</SelectContent></Select></div>
                )}
              </>
            )}

            <div className="space-y-2"><Label>Banca</Label><Select value={bancaId} onValueChange={setBancaId}><SelectTrigger><SelectValue placeholder="Todas" /></SelectTrigger><SelectContent>{bancas.map(b => <SelectItem key={b.id} value={b.id}>{b.nome}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Estado</Label><Select value={stateId} onValueChange={setStateId}><SelectTrigger><SelectValue placeholder="Todos" /></SelectTrigger><SelectContent>{states.map(s => <SelectItem key={s.id} value={s.id}>{s.nome} ({(s as any).sigla})</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Carreira</Label><Select value={carreiraId} onValueChange={setCarreiraId}><SelectTrigger><SelectValue placeholder="Todas" /></SelectTrigger><SelectContent>{carreiras.map(c => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-2"><Label>Ano (opcional)</Label><Select value={anoConcurso} onValueChange={setAnoConcurso}><SelectTrigger><SelectValue placeholder="Qualquer" /></SelectTrigger><SelectContent>{[2026,2025,2024,2023,2022,2021,2020].map(a => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent></Select></div>
          </>)}
        </>) : (<>
          {/* ─── ENEM MODE ────────────────────────────────────── */}
          <div className="space-y-2"><Label>Área do ENEM *</Label><Select value={areaEnem} onValueChange={setAreaEnem}><SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger><SelectContent>{ENEM_AREAS.map(a => <SelectItem key={a.id} value={a.id}>{a.nome}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-2"><Label>Ano (opcional)</Label><Select value={anoEnem} onValueChange={setAnoEnem}><SelectTrigger><SelectValue placeholder="Qualquer" /></SelectTrigger><SelectContent>{[2026,2025,2024,2023,2022,2021,2020].map(a => <SelectItem key={a} value={String(a)}>{a}</SelectItem>)}</SelectContent></Select></div>
        </>)}

        {/* Common fields */}
        <div className="space-y-2"><Label>Dificuldade</Label><Select value={nivel} onValueChange={setNivel}><SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger><SelectContent><SelectItem value="misto">🎲 Misto (Fácil + Médio + Difícil)</SelectItem><SelectItem value="facil">Fácil</SelectItem><SelectItem value="medio">Médio</SelectItem><SelectItem value="dificil">Difícil</SelectItem></SelectContent></Select></div>
        
        <div className="space-y-2"><Label>Tipo de Questão</Label><Select value={tipoResposta} onValueChange={setTipoResposta}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="multipla_escolha">📝 Múltipla Escolha (A, B, C, D, E)</SelectItem><SelectItem value="certo_errado">✅❌ Certo ou Errado</SelectItem><SelectItem value="ambos">🔀 Ambos (Misturado)</SelectItem></SelectContent></Select></div>
        
        {tipoMode === "livre" && (
          <div className="space-y-2"><Label>Quantidade</Label><Select value={quantidade} onValueChange={setQuantidade}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="5">5 questões</SelectItem><SelectItem value="10">10 questões</SelectItem><SelectItem value="20">20 questões</SelectItem><SelectItem value="30">30 questões</SelectItem><SelectItem value="50">50 questões</SelectItem><SelectItem value="100">100 questões</SelectItem></SelectContent></Select></div>
        )}


        {loading ? (
          <div className="flex flex-col items-center justify-center space-y-4 py-6">
            <Loader2 className="h-10 w-10 animate-spin text-primary" />
            <p className="text-sm font-medium text-foreground animate-pulse">{loadingMessages[loadingMsgIdx]}</p>
            <p className="text-xs text-muted-foreground">Isso pode levar alguns segundos...</p>
          </div>
        ) : (
          <Button className="w-full" onClick={handleGerarClick}>
            {tipoMode === "prova_completa" ? "Gerar Prova Completa" : "Gerar Simulado"}
          </Button>
        )}
      </CardContent></Card>
    </main>
    <Dialog open={showConfirm} onOpenChange={setShowConfirm}><DialogContent><DialogHeader><DialogTitle>Confirmar Simulado</DialogTitle><DialogDescription>{editalParam === "true" && editalConfig ? `Será gerado um simulado com ${editalConfig.total_questoes || "todas as"} questões das matérias do edital${editalConfig.cargo ? ` (${editalConfig.cargo})` : ""}.` : tipoMode === "prova_completa" ? "Será gerada uma prova completa com distribuição realista." : tipoMode === "disciplina" ? "Serão geradas 100 questões focadas na matéria selecionada. Você poderá responder conforme o limite do seu plano." : `Serão geradas ${quantidade} questões.`}</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setShowConfirm(false)}>Cancelar</Button><Button onClick={handleConfirmarGerar}>Confirmar</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={showInsuficiente} onOpenChange={setShowInsuficiente}><DialogContent><DialogHeader><DialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warning" />Limite diário atingido 🔥</DialogTitle><DialogDescription>Você chegou ao limite de {FREE_DAILY_LIMIT} questões grátis por dia. Alunos aprovados treinam todos os dias sem limite. Desbloqueie agora!</DialogDescription></DialogHeader><div className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-center">💡 Com um plano pago você responde questões ilimitadas e acelera sua aprovação!</div><DialogFooter><Button variant="outline" onClick={() => setShowInsuficiente(false)}>Fechar</Button><Button variant="outline" onClick={() => { setShowInsuficiente(false); navigate("/comprar-moedas"); }}>Comprar Moedas</Button><Button onClick={() => { setShowInsuficiente(false); navigate("/planos"); }}>Desbloquear acesso</Button></DialogFooter></DialogContent></Dialog>
    <Dialog open={showConfirmSair} onOpenChange={setShowConfirmSair}><DialogContent><DialogHeader><DialogTitle>Sair do Simulado?</DialogTitle><DialogDescription>Seu progresso será salvo automaticamente. Você poderá continuar de onde parou no Dashboard.</DialogDescription></DialogHeader><DialogFooter><Button variant="outline" onClick={() => setShowConfirmSair(false)}>Continuar respondendo</Button><Button onClick={handleSairSalvando}>Salvar e sair</Button></DialogFooter></DialogContent></Dialog>
    <CustomProvaModal open={showCustomProva} onOpenChange={setShowCustomProva} modo={modo} />
    <AppFooter />
    </div>
  );
}

// Discrete question card with "ver resposta" toggle
function QuestionCard({
  question, currentIdx, selectedAnswer, onAnswer, simuladoMeta,
}: {
  question: Questao;
  currentIdx: number;
  selectedAnswer?: string;
  onAnswer: (letra: string) => void;
  simuladoMeta: SimuladoMeta;
}) {
  const [showAnswer, setShowAnswer] = useState(false);
  const [struckOut, setStruckOut] = useState<Set<string>>(new Set());
  const isCorrect = selectedAnswer === question.resposta_correta;

  // Reset showAnswer and strikethrough when question changes
  useEffect(() => {
    setShowAnswer(false);
    setStruckOut(new Set());
  }, [currentIdx]);

  const toggleStrike = (letra: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (showAnswer) return;
    setStruckOut(prev => {
      const next = new Set(prev);
      if (next.has(letra)) next.delete(letra); else next.add(letra);
      return next;
    });
  };

  return (
    <Card>
      <CardContent className="pt-6">
        {/* Matéria em destaque no topo */}
        {(() => {
          const materiaNome = question.materia_nome || simuladoMeta.materia_nome;
          if (!materiaNome) return null;
          return (
            <div className="-mx-6 -mt-6 mb-4 rounded-t-lg bg-gradient-to-r from-primary/15 to-primary/5 border-b border-primary/20 px-6 py-2.5 flex items-center gap-2">
              <span className="text-base">📚</span>
              <div className="flex-1 min-w-0">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">Matéria</p>
                <p className="text-sm font-bold text-primary truncate">{materiaNome}</p>
              </div>
            </div>
          );
        })()}
        {/* Metadata badges — always show all available info */}
        {(() => {
          const materiaNome = question.materia_nome || simuladoMeta.materia_nome;
          const topicNome = question.topic_nome || simuladoMeta.topic_nome;
          const hasBadges = materiaNome || simuladoMeta.area_nome || simuladoMeta.banca_nome || simuladoMeta.carreira_nome || simuladoMeta.estado_nome || simuladoMeta.ano || topicNome;
          if (!hasBadges) return null;
          return (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {simuladoMeta.area_nome && <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">📂 {simuladoMeta.area_nome}</span>}
              {topicNome && <span className="inline-flex items-center rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-medium text-accent-foreground">📖 {topicNome}</span>}
              {simuladoMeta.banca_nome && <span className="inline-flex items-center rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">🏛️ {simuladoMeta.banca_nome}</span>}
              {simuladoMeta.carreira_nome && <span className="inline-flex items-center rounded-full bg-accent/10 px-2.5 py-0.5 text-xs font-medium text-accent-foreground">💼 {simuladoMeta.carreira_nome}</span>}
              {simuladoMeta.estado_nome && <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">📍 {simuladoMeta.estado_nome}</span>}
              {simuladoMeta.ano && <span className="inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">📅 {simuladoMeta.ano}</span>}
            </div>
          );
        })()}
        <p className="mb-6 text-sm leading-relaxed">{question.enunciado}</p>

        <p className="mb-2 text-[10px] text-muted-foreground/50 select-none">💡 Toque no ❌ ao lado da alternativa para eliminá-la</p>

        <div className="space-y-2">
          {question.alternativas.map(o => {
            const isCertoErrado = question.alternativas.length === 2 && ["C", "E"].includes(question.alternativas[0]?.letra);
            const isStruck = struckOut.has(o.letra);
            let classes = "flex-1 rounded-lg border p-3 text-left text-sm transition-colors ";
            if (showAnswer && selectedAnswer) {
              if (o.letra === question.resposta_correta) {
                classes += "border-green-500 bg-green-500/10 font-medium text-green-700 dark:text-green-400";
              } else if (o.letra === selectedAnswer && !isCorrect) {
                classes += "border-destructive bg-destructive/10 font-medium text-destructive";
              } else {
                classes += "opacity-50";
              }
            } else if (selectedAnswer === o.letra) {
              classes += "border-primary bg-primary/10 font-medium";
            } else if (isStruck) {
              classes += "opacity-40 border-dashed";
            } else {
              classes += "hover:bg-secondary";
            }

            const displayText = isCertoErrado
              ? (o.letra === "C" ? "✅ Certo" : "❌ Errado")
              : `${o.letra}) ${o.texto}`;

            return (
              <div key={o.letra} className="flex items-stretch gap-1.5">
                {/* Botão de eliminação */}
                {!showAnswer && !isCertoErrado && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); toggleStrike(o.letra, e); }}
                    className={`flex-shrink-0 w-8 h-auto flex items-center justify-center rounded-md border text-xs transition-colors ${
                      isStruck
                        ? "bg-destructive/15 border-destructive/30 text-destructive"
                        : "bg-muted/50 border-border text-muted-foreground/60 hover:bg-destructive/10 hover:text-destructive"
                    }`}
                    aria-label={isStruck ? "Desmarcar eliminação" : "Eliminar alternativa"}
                  >
                    {isStruck ? "↩" : "✕"}
                  </button>
                )}
                {/* Alternativa */}
                <button
                  className={classes}
                  onClick={() => !showAnswer && !isStruck && onAnswer(o.letra)}
                  onContextMenu={(e) => { e.preventDefault(); if (!isCertoErrado) toggleStrike(o.letra, e); }}
                  disabled={showAnswer}
                >
                  <span className={`${isStruck ? "line-through decoration-2 decoration-destructive/60" : ""}`}>
                    {isCertoErrado ? (
                      <span className="font-semibold">{displayText}</span>
                    ) : (
                      <><span className="mr-2 font-semibold">{o.letra})</span>{o.texto}</>
                    )}
                  </span>
                  {showAnswer && o.letra === question.resposta_correta && (
                    <CheckCircle2 className="inline ml-2 h-4 w-4 text-green-600" />
                  )}
                  {showAnswer && o.letra === selectedAnswer && !isCorrect && o.letra !== question.resposta_correta && (
                    <XCircle className="inline ml-2 h-4 w-4 text-destructive" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Discrete "ver resposta" toggle */}
        {selectedAnswer && (
          <div className="mt-3 flex justify-end">
            <button
              onClick={() => setShowAnswer(!showAnswer)}
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground/60 hover:text-muted-foreground transition-colors"
            >
              <Eye className="h-3 w-3" />
              {showAnswer ? "Ocultar resposta" : "Ver resposta"}
            </button>
          </div>
        )}

        {/* Show explanation when answer is revealed */}
        {showAnswer && question.explicacao && (
          <div className="mt-3 rounded-md bg-muted/50 p-3 text-xs text-muted-foreground leading-relaxed border-l-2 border-primary/30">
            <span className="font-medium text-foreground">Explicação:</span> {question.explicacao}
          </div>
        )}

        {/* Comments section - show after answering */}
        {showAnswer && question.id && (
          <QuestionComments questaoId={question.id} />
        )}
      </CardContent>
    </Card>
  );
}
