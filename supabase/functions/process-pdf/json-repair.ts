export interface PdfExtractionPayload {
  metadata: Record<string, unknown>;
  questoes: Array<Record<string, unknown>>;
  texto_resumo: string;
  [key: string]: unknown;
}

export interface PdfExtractionParseResult {
  data: PdfExtractionPayload;
  recovered: boolean;
}

const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;

/** Remove cercas de Markdown e repara caracteres/escapes que invalidam o JSON. */
function sanitizeJson(input: string): string {
  let output = "";
  let inString = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (!inString) {
      if (ch === '"') inString = true;
      if (ch === ",") {
        let next = i + 1;
        while (next < input.length && /\s/.test(input[next])) next++;
        if (input[next] === "}" || input[next] === "]") continue;
      }
      output += CONTROL_CHARS.test(ch) ? " " : ch;
      continue;
    }

    if (ch === '"') {
      inString = false;
      output += ch;
      continue;
    }

    if (ch === "\\") {
      const next = input[i + 1];
      if (next === undefined) {
        output += "\\\\";
      } else if ('"\\/bfnrt'.includes(next)) {
        output += ch + next;
        i++;
      } else if (next === "u" && /^[0-9a-fA-F]{4}$/.test(input.slice(i + 2, i + 6))) {
        output += input.slice(i, i + 6);
        i += 5;
      } else {
        // A IA às vezes produz escapes inválidos como \a ou \e.
        output += "\\\\" + next;
        i++;
      }
      continue;
    }

    if (ch === "\n") output += "\\n";
    else if (ch === "\r") output += "\\r";
    else if (ch === "\t") output += "\\t";
    else output += CONTROL_CHARS.test(ch) ? " " : ch;
  }

  return output;
}

/** Retorna o fim exclusivo de um objeto/array, ignorando chaves dentro de strings. */
function findBalancedEnd(text: string, start: number): number {
  const opening = text[start];
  if (opening !== "{" && opening !== "[") return -1;

  const stack: string[] = [];
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "}" : "]");
      continue;
    }
    if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

function findPropertyValue(text: string, property: string): number {
  const match = new RegExp(`"${property}"\\s*:`).exec(text);
  if (!match) return -1;
  const colon = match.index + match[0].length - 1;
  for (let i = colon + 1; i < text.length; i++) {
    if (!/\s/.test(text[i])) return i;
  }
  return -1;
}

function parseObjectAt(text: string, start: number): Record<string, unknown> | null {
  if (start < 0 || text[start] !== "{") return null;
  const end = findBalancedEnd(text, start);
  if (end === -1) return null;
  try {
    const value = JSON.parse(sanitizeJson(text.slice(start, end)));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function extractCompleteQuestions(text: string): Array<Record<string, unknown>> {
  const arrayStart = findPropertyValue(text, "questoes");
  if (arrayStart < 0 || text[arrayStart] !== "[") return [];

  const questions: Array<Record<string, unknown>> = [];
  let cursor = arrayStart + 1;

  while (cursor < text.length) {
    while (cursor < text.length && /[\s,]/.test(text[cursor])) cursor++;
    if (text[cursor] === "]") break;
    if (text[cursor] !== "{") break;

    const end = findBalancedEnd(text, cursor);
    if (end === -1) break; // A última questão ficou cortada; as anteriores continuam válidas.

    const question = parseObjectAt(text, cursor);
    if (question?.enunciado && question?.alternativas) questions.push(question);
    cursor = end;
  }

  return questions;
}

function extractStringProperty(text: string, property: string): string {
  const start = findPropertyValue(text, property);
  if (start < 0 || text[start] !== '"') return "";

  let escaped = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      try {
        return JSON.parse(sanitizeJson(text.slice(start, i + 1)));
      } catch {
        return "";
      }
    }
  }
  return "";
}

/**
 * Faz o parse da resposta da IA. Se o JSON estiver truncado, recupera os
 * metadados e somente os objetos de questões que terminaram completos.
 */
export function parsePdfExtractionResponse(content: string): PdfExtractionParseResult {
  const cleanContent = content.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const start = cleanContent.indexOf("{");
  if (start === -1) throw new Error("Nenhum JSON encontrado");

  const end = findBalancedEnd(cleanContent, start);
  if (end !== -1) {
    try {
      const parsed = JSON.parse(sanitizeJson(cleanContent.slice(start, end)));
      return {
        data: {
          ...parsed,
          metadata: parsed.metadata || {},
          questoes: Array.isArray(parsed.questoes) ? parsed.questoes : [],
          texto_resumo: parsed.texto_resumo || parsed.texto_extraido || "",
        },
        recovered: false,
      };
    } catch {
      // Se mesmo um JSON balanceado estiver malformado, tenta o resgate abaixo.
    }
  }

  const metadata = parseObjectAt(cleanContent, findPropertyValue(cleanContent, "metadata")) || {};
  const questoes = extractCompleteQuestions(cleanContent);
  const texto_resumo = extractStringProperty(cleanContent, "texto_resumo");

  if (questoes.length === 0 && Object.keys(metadata).length === 0 && !texto_resumo) {
    throw new Error("JSON incompleto: nenhuma questão completa pôde ser recuperada");
  }

  return { data: { metadata, questoes, texto_resumo }, recovered: true };
}
