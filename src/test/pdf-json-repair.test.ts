import { describe, expect, it } from "vitest";
import { parsePdfExtractionResponse } from "../../supabase/functions/process-pdf/json-repair";

const questao = (numero: number) => ({
  numero,
  enunciado: `Questão ${numero}`,
  alternativas: [{ letra: "A", texto: "Certa" }, { letra: "B", texto: "Errada" }],
  resposta_correta: "A",
});

describe("reparo do JSON da importação de PDF", () => {
  it("mantém uma resposta completa sem marcar recuperação", () => {
    const payload = { metadata: { ano: 2026 }, texto_resumo: "Resumo", questoes: [questao(1)] };
    const result = parsePdfExtractionResponse(`\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``);

    expect(result.recovered).toBe(false);
    expect(result.data.questoes).toHaveLength(1);
    expect(result.data.metadata.ano).toBe(2026);
  });

  it("recupera todas as questões completas antes do truncamento", () => {
    const completo = JSON.stringify({ metadata: { banca_organizadora: "FCC" }, questoes: [questao(1), questao(2), questao(3)] });
    const truncado = completo.slice(0, completo.lastIndexOf('{"numero":3')) + '{"numero":3,"enunciado":"cortad';

    const result = parsePdfExtractionResponse(truncado);

    expect(result.recovered).toBe(true);
    expect(result.data.questoes.map((q) => q.numero)).toEqual([1, 2]);
    expect(result.data.metadata.banca_organizadora).toBe("FCC");
  });

  it("ignora chaves e colchetes escritos dentro dos enunciados", () => {
    const q1 = { ...questao(1), enunciado: 'Use { "exemplo": [1, 2] } nesta questão.' };
    const texto = JSON.stringify({ metadata: {}, questoes: [q1, questao(2)] });
    const truncado = texto.slice(0, texto.lastIndexOf('{"numero":2')) + '{"numero":2,"enunciado":"incompleta"';

    const result = parsePdfExtractionResponse(truncado);

    expect(result.data.questoes).toHaveLength(1);
    expect(result.data.questoes[0].enunciado).toBe(q1.enunciado);
  });

  it("repara vírgulas finais e quebras de linha dentro de strings", () => {
    const conteudo = '{"metadata":{"ano":2026,},"questoes":[{"numero":1,"enunciado":"linha 1\nlinha 2","alternativas":[{"letra":"A","texto":"Sim"},{"letra":"B","texto":"Não"}],"resposta_correta":"A",},],}';
    const result = parsePdfExtractionResponse(conteudo);

    expect(result.data.questoes).toHaveLength(1);
    expect(result.data.questoes[0].enunciado).toBe("linha 1\nlinha 2");
  });

  it("recusa conteúdo sem nenhum dado recuperável", () => {
    expect(() => parsePdfExtractionResponse('{"questoes":[{"enunciado":"cortado"')).toThrow(/nenhuma questão completa/i);
  });
});
