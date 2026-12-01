import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

import {
  saveBpmnModel,
  listBpmnModels,
  getBpmnModel,
  deleteBpmnModel,
  countBpmnModels,
  saveAnalysis,
  finalizeAnalysis,
  listAnalyses,
  getAnalysis,
  deleteAnalysis,
  countAnalyses,
  saveChatMessage,
  getChatHistory,
  listChatSessions,
  deleteChatSession
} from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const app        = express();
const PORT       = process.env.PORT || 3000;
const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// ── HELPER ───────────────────────────────────────────────────────────────────
function requireApiKey(res) {
  if (!process.env.GEMINI_API_KEY) {
    res.status(500).json({ error: 'Variável GEMINI_API_KEY não configurada no servidor (.env).' });
    return false;
  }
  return true;
}

// Schema estruturado para alimentar individualmente AS-IS, TO-BE e Indicadores
const analysisResponseSchema = {
  type: Type.OBJECT,
  properties: {
    resumo_executivo: {
      type: Type.STRING,
      description: 'Resumo executivo direto da análise do processo BPMN e do contexto fornecido.'
    },
    asis: {
      type: Type.OBJECT,
      description: 'Diagnóstico do processo atual (AS-IS) com falhas, gargalos e efeitos no negócio.',
      properties: {
        descricao_geral: { type: Type.STRING },
        falhas_identificadas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              titulo:    { type: Type.STRING },
              descricao: { type: Type.STRING },
              setor:     { type: Type.STRING }
            },
            required: ['titulo', 'descricao', 'setor']
          }
        },
        gargalos: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              etapa:   { type: Type.STRING },
              motivo:  { type: Type.STRING },
              impacto: { type: Type.STRING, description: 'Alto, Médio ou Baixo' }
            },
            required: ['etapa', 'motivo', 'impacto']
          }
        },
        efeitos_negocio: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        }
      },
      required: ['descricao_geral', 'falhas_identificadas', 'gargalos', 'efeitos_negocio']
    },
    tobe: {
      type: Type.OBJECT,
      description: 'Proposta de processo otimizado (TO-BE), regras de negócio e fluxo gráfico BPMN futuro.',
      properties: {
        descricao_solucao: { type: Type.STRING },
        solucoes_propostas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              titulo:    { type: Type.STRING },
              descricao: { type: Type.STRING }
            },
            required: ['titulo', 'descricao']
          }
        },
        regras_negocio: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        fluxo_tobe: {
          type: Type.ARRAY,
          description: 'Sequência ordenada de etapas do modelo gráfico BPMN TO-BE proposto (entre 5 e 10 nós).',
          items: {
            type: Type.OBJECT,
            properties: {
              tipo:     { type: Type.STRING, description: 'start, task, gateway ou end' },
              nome:     { type: Type.STRING },
              setor:    { type: Type.STRING },
              condicao: { type: Type.STRING, description: 'Opcional, usado após gateways' }
            },
            required: ['tipo', 'nome', 'setor']
          }
        }
      },
      required: ['descricao_solucao', 'solucoes_propostas', 'regras_negocio', 'fluxo_tobe']
    },
    indicadores: {
      type: Type.OBJECT,
      description: 'Comparativo de indicadores (KPIs) Antes (AS-IS) vs Depois (TO-BE).',
      properties: {
        resumo_comparativo: { type: Type.STRING },
        kpis: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nome:             { type: Type.STRING },
              antes_valor:      { type: Type.NUMBER, description: 'Valor numérico atual (AS-IS)' },
              depois_valor:     { type: Type.NUMBER, description: 'Valor numérico projetado (TO-BE)' },
              unidade:          { type: Type.STRING, description: 'Ex.: dias, %, horas, min' },
              antes_texto:      { type: Type.STRING, description: 'Ex.: 5 dias' },
              depois_texto:     { type: Type.STRING, description: 'Ex.: 2 dias' },
              melhoria_texto:   { type: Type.STRING, description: 'Ex.: 5 → 2 dias' },
              percentual_barra: { type: Type.NUMBER, description: 'Progresso visual de 0 a 100 representando o nível meta alcançado' },
              formula:          { type: Type.STRING }
            },
            required: ['nome', 'antes_valor', 'depois_valor', 'unidade', 'antes_texto', 'depois_texto', 'melhoria_texto', 'percentual_barra', 'formula']
          }
        }
      },
      required: ['resumo_comparativo', 'kpis']
    }
  },
  required: ['resumo_executivo', 'asis', 'tobe', 'indicadores']
};

function structuredToMarkdown(data, fileName) {
  const lines = [];
  lines.push(`## Resumo Executivo (${fileName || 'Processo BPMN'})`);
  lines.push(data.resumo_executivo || '');

  if (data.asis) {
    lines.push(`\n## 1. Diagnóstico AS-IS (Processo Atual)`);
    lines.push(data.asis.descricao_geral || '');
    if (data.asis.falhas_identificadas?.length) {
      lines.push(`\n### Falhas Identificadas`);
      data.asis.falhas_identificadas.forEach((f) => {
        lines.push(`- **${f.titulo}** (${f.setor}): ${f.descricao}`);
      });
    }
    if (data.asis.gargalos?.length) {
      lines.push(`\n### Gargalos e Riscos`);
      data.asis.gargalos.forEach((g) => {
        lines.push(`- **${g.etapa}** [Impacto ${g.impacto}]: ${g.motivo}`);
      });
    }
    if (data.asis.efeitos_negocio?.length) {
      lines.push(`\n### Efeitos no Negócio`);
      data.asis.efeitos_negocio.forEach((e) => lines.push(`- ${e}`));
    }
  }

  if (data.tobe) {
    lines.push(`\n## 2. Proposta de Otimização TO-BE`);
    lines.push(data.tobe.descricao_solucao || '');
    if (data.tobe.solucoes_propostas?.length) {
      lines.push(`\n### Soluções Propostas`);
      data.tobe.solucoes_propostas.forEach((s) => {
        lines.push(`- **${s.titulo}:** ${s.descricao}`);
      });
    }
    if (data.tobe.regras_negocio?.length) {
      lines.push(`\n### Regras de Negócio`);
      data.tobe.regras_negocio.forEach((r) => lines.push(`- ${r}`));
    }
  }

  if (data.indicadores) {
    lines.push(`\n## 3. Indicadores de Desempenho (AS-IS vs TO-BE)`);
    lines.push(data.indicadores.resumo_comparativo || '');
    if (data.indicadores.kpis?.length) {
      data.indicadores.kpis.forEach((k) => {
        lines.push(`- **${k.nome}:** ${k.melhoria_texto} — *Fórmula:* \`${k.formula}\``);
      });
    }
  }

  return lines.join('\n');
}

// ── MODELOS BPMN ARMAZENADOS ─────────────────────────────────────────────────

// POST /api/models — salva um modelo BPMN carregado pelo usuário
app.post('/api/models', (req, res) => {
  try {
    const { fileName, processName, parsedSummary, bpmnXml } = req.body;
    if (!bpmnXml || typeof bpmnXml !== 'string') {
      return res.status(400).json({ error: 'XML BPMN inválido ou ausente.' });
    }
    const id = saveBpmnModel({
      file_name:     fileName || 'modelo.bpmn',
      process_name:  processName || parsedSummary?.processes?.[0]?.name || fileName,
      parsedSummary: parsedSummary || {},
      bpmn_xml:      bpmnXml.slice(0, 500000)
    });
    res.status(201).json({ id, file_name: fileName || 'modelo.bpmn' });
  } catch (err) {
    console.error('Erro ao salvar modelo BPMN:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/models — lista modelos BPMN salvos
app.get('/api/models', (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit  || '50', 10), 100);
    const offset = Math.max(parseInt(req.query.offset || '0',  10), 0);
    const data   = listBpmnModels({ limit, offset });
    const total  = countBpmnModels();
    res.json({ total, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/models/:id — busca um modelo BPMN completo (com XML)
app.get('/api/models/:id', (req, res) => {
  try {
    const row = getBpmnModel(parseInt(req.params.id, 10));
    if (!row) return res.status(404).json({ error: 'Modelo BPMN não encontrado.' });
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/models/:id
app.delete('/api/models/:id', (req, res) => {
  try {
    const info = deleteBpmnModel(parseInt(req.params.id, 10));
    if (info.changes === 0) return res.status(404).json({ error: 'Modelo BPMN não encontrado.' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── ANALYZE BPMN (streaming de progresso + resposta estruturada + SQLite) ────
app.post('/api/analyze-bpmn', async (req, res) => {
  if (!requireApiKey(res)) return;

  const { bpmnXml, parsedSummary, userContext, analysisMode, fileName, modelId } = req.body;

  if (!bpmnXml || typeof bpmnXml !== 'string') {
    return res.status(400).json({ error: 'Nenhum conteúdo de arquivo .bpmn foi enviado para análise.' });
  }

  // Cria o registro no banco imediatamente
  const analysisId = saveAnalysis({
    file_name:     fileName || 'processo.bpmn',
    mode:          analysisMode || 'full',
    user_context:  userContext || null,
    parsedSummary: parsedSummary || {},
    model_id:      modelId || null
  });

  // SSE headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify({ analysisId, status: 'Iniciando análise estruturada...' })}\n\n`);

  const modeInstructions = {
    full:  'Dê profundidade equilibrada a todas as seções: Diagnóstico AS-IS completo, Proposta TO-BE com fluxo BPMN redesenhado, e Indicadores comparativos (Antes vs Depois).',
    asis:  'Aprofunde especialmente o diagnóstico AS-IS (falhas, gargalos e efeitos), mantendo TO-BE e Indicadores preenchidos de forma coerente.',
    tobe:  'Aprofunde especialmente o redesenho TO-BE (soluções, regras de negócio e fluxo_tobe detalhado), mantendo AS-IS e Indicadores preenchidos.',
    kpis:  'Aprofunde especialmente os Indicadores e Gráficos (KPIs mensuráveis com valores numéricos realistas Antes vs Depois e fórmulas), mantendo AS-IS e TO-BE preenchidos.'
  };

  const systemInstruction = `
Você é um Consultor Sênior especialista em BPM (Business Process Management), notação BPMN 2.0 e Otimização de Processos Empresariais.
Sua tarefa é analisar o arquivo XML BPMN enviado e o contexto operacional da empresa para alimentar individualmente três módulos de diagnóstico do sistema:
1. Diagnóstico AS-IS (como o processo opera hoje, falhas, gargalos e efeitos no negócio).
2. Diagnóstico TO-BE (soluções propostas, regras de negócio e o novo fluxo BPMN otimizado em etapas).
3. Indicadores e Gráficos (KPIs comparativos numéricos Antes/AS-IS vs Depois/TO-BE).

Regras obrigatórias:
- Responda em Português (Brasil) seguindo estritamente o schema JSON fornecido.
- Baseie-se nos elementos, raias (lanes), tarefas, eventos, gateways e fluxos reais presentes no XML BPMN e no contexto do usuário.
- Cite os nomes exatos das atividades, gateways e setores do diagrama.
- Em "fluxo_tobe", gere uma sequência lógica de 6 a 10 nós (iniciando com "start" e terminando com "end") que represente a solução TO-BE em BPMN.
- Em "indicadores.kpis", forneça de 4 a 6 KPIs com valores numéricos coerentes em "antes_valor", "depois_valor" e "percentual_barra" (0 a 100).
`.trim();

  const prompt = `
### DADOS DO ARQUIVO ANALISADO
- **Arquivo:** ${fileName || 'processo.bpmn'}
- **ID de Análise:** ${analysisId}
- **Foco Prioritário:** ${modeInstructions[analysisMode] || modeInstructions.full}
- **Contexto Operacional do Usuário:** ${userContext?.trim() || 'Nenhum contexto extra informado. Analise com base na estrutura do diagrama BPMN.'}

### ELEMENTOS EXTRAÍDOS DO XML
${JSON.stringify(parsedSummary || {}, null, 2)}

### CONTEÚDO COMPLETO DO ARQUIVO BPMN (XML)
\`\`\`xml
${bpmnXml.slice(0, 120000)}
\`\`\`
`.trim();

  let rawJson = '';

  try {
    const responseStream = await ai.models.generateContentStream({
      model:    MODEL_NAME,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.3,
        responseMimeType: 'application/json',
        responseSchema: analysisResponseSchema
      }
    });

    for await (const chunk of responseStream) {
      if (chunk.text) {
        rawJson += chunk.text;
        res.write(`data: ${JSON.stringify({ progressChars: rawJson.length })}\n\n`);
      }
    }

    const structuredData = JSON.parse(rawJson);
    const resultMarkdown = structuredToMarkdown(structuredData, fileName);

    // Persiste o resultado estruturado e o markdown no SQLite
    finalizeAnalysis(analysisId, {
      result_markdown: resultMarkdown,
      structured_json: JSON.stringify(structuredData),
      bpmn_xml:        bpmnXml.slice(0, 500000)
    });

    res.write(`data: ${JSON.stringify({
      done: true,
      analysisId,
      result_markdown: resultMarkdown,
      structured_data: structuredData
    })}\n\n`);
    res.end();
  } catch (error) {
    console.error('Erro na API Gemini:', error);
    if (rawJson) {
      finalizeAnalysis(analysisId, { result_markdown: rawJson, structured_json: null, bpmn_xml: null });
    }
    res.write(`data: ${JSON.stringify({ error: error.message || 'Falha ao processar o diagrama no modelo Gemini Flash.' })}\n\n`);
    res.end();
  }
});

// ── HISTÓRICO DE ANÁLISES ─────────────────────────────────────────────────────

app.get('/api/analyses', (req, res) => {
  try {
    const limit  = Math.min(parseInt(req.query.limit  || '20', 10), 100);
    const offset = Math.max(parseInt(req.query.offset || '0',  10), 0);
    const rows   = listAnalyses({ limit, offset });
    const total  = countAnalyses();
    res.json({ total, offset, limit, data: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/analyses/:id', (req, res) => {
  try {
    const row = getAnalysis(parseInt(req.params.id, 10));
    if (!row) return res.status(404).json({ error: 'Análise não encontrada.' });
    if (row.structured_json) {
      try {
        row.structured_data = JSON.parse(row.structured_json);
      } catch {
        row.structured_data = null;
      }
    }
    res.json(row);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/analyses/:id', (req, res) => {
  try {
    const info = deleteAnalysis(parseInt(req.params.id, 10));
    if (info.changes === 0) return res.status(404).json({ error: 'Análise não encontrada.' });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── CHATBOT (persiste mensagens no SQLite) ────────────────────────────────────
app.post('/api/chat', async (req, res) => {
  if (!requireApiKey(res)) return;

  const { message, history, session_id = 'default' } = req.body;
  if (!message) return res.status(400).json({ error: 'Mensagem não informada.' });

  saveChatMessage({ role: 'user', content: message, session_id });

  const systemInstruction = `
Você é um assistente especializado em consultoria de processos de negócio, modelagem BPMN 2.0, gestão por processos (BPM) e melhoria contínua.
Responda sempre em Português (Brasil), de forma clara, objetiva e didática.
Se a pergunta for sobre o projeto NovaTech Distribuidora, ajude com base no contexto: empresa de distribuição de TI, 32 colaboradores, problemas de integração entre Vendas, Estoque, Compras, Financeiro e Expedição.
  `.trim();

  try {
    const contents = [
      ...(Array.isArray(history) ? history.slice(-10).map(h => ({
        role:  h.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: h.content }]
      })) : []),
      { role: 'user', parts: [{ text: message }] }
    ];

    const response = await ai.models.generateContent({
      model:    MODEL_NAME,
      contents,
      config:   { systemInstruction, temperature: 0.5 }
    });

    const reply = response.text || 'Sem resposta gerada.';
    saveChatMessage({ role: 'assistant', content: reply, session_id });

    res.json({ reply, session_id });
  } catch (error) {
    console.error('Erro no chatbot:', error);
    res.status(500).json({ error: error.message || 'Falha ao gerar resposta.' });
  }
});

app.get('/api/chat/history', (req, res) => {
  try {
    const session_id = req.query.session_id || 'default';
    const limit      = Math.min(parseInt(req.query.limit || '100', 10), 500);
    const rows       = getChatHistory({ session_id, limit });
    res.json({ session_id, messages: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/chat/sessions', (req, res) => {
  try {
    res.json(listChatSessions());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/chat/sessions/:session_id', (req, res) => {
  try {
    deleteChatSession(req.params.session_id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── START ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Servidor NovaTech rodando em http://localhost:${PORT}`);
  console.log(`💾 Banco SQLite: data/novatech.db`);
});
