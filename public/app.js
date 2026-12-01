const titles = {
  'ai-diagnostic': 'Análise de Modelo BPMN',
  chatbot:    'Chatbot de Consultoria',
  overview:   'Visão Geral',
  company:    'Quem Somos',
  asis:       'Diagnóstico AS-IS',
  tobe:       'Diagnóstico To-Be',
  indicators: 'Indicadores e Gráficos',
  roadmap:       'Plano de Ação',
  history:       'Histórico de Análises',
  documentation: 'Documentação',
  workshop:      'Laboratório BPMN',
  sources:       'Fontes e conceitos'
};

let currentBpmnXml = '';
let currentFileName = '';
let currentParsedSummary = null;
let currentModelId = null;
let currentAiMarkdown = '';
let activeAbortController = null;
let bpmnViewerInstance = null;
let activeDiagnosticReport = null;

// Navegação entre páginas
function showPage(id) {
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === id));

  // Atualiza botões do menu principal e sub-menus
  document.querySelectorAll('.nav > button, .nav-group-label, .nav-sub button').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === id);
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  // Carrega histórico automaticamente ao abrir a aba
  if (id === 'history') loadHistory();
  if (id === 'documentation') loadDocumentationPdf();
}

// Adiciona listener a todos os botões de navegação (incluindo sub-menus)
document.querySelectorAll('.nav > button, .nav-group-label, .nav-sub button').forEach((b) =>
  b.addEventListener('click', () => showPage(b.dataset.page))
);

// Configuração de Upload (Clique e Drag & Drop)
const dropZone = document.getElementById('dropZone');
const fileInput = document.getElementById('bpmnFileInput');

dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});

dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));

dropZone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  if (e.dataTransfer.files?.length) {
    handleBpmnFile(e.dataTransfer.files[0]);
  }
});

fileInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    handleBpmnFile(e.target.files[0]);
  }
});

async function handleBpmnFile(file) {
  const validExt = /\.(bpmn|bmpn|xml)$/i.test(file.name);
  if (!validExt) {
    toast('Formato inválido. Envie um arquivo .bpmn, .bmpn ou .xml.');
    return;
  }

  try {
    const xmlText = await file.text();
    processLoadedXml(xmlText, file.name);
  } catch (err) {
    toast('Erro ao ler o arquivo: ' + err.message);
  }
}

async function processLoadedXml(xmlText, fileName, options = {}) {
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');

  if (xmlDoc.querySelector('parsererror')) {
    toast('O arquivo enviado não possui uma estrutura XML BPMN válida.');
    return;
  }

  currentBpmnXml = xmlText;
  currentFileName = fileName;
  currentParsedSummary = extractBpmnContext(xmlDoc);
  currentModelId = options.modelId || null;

  // Persiste o modelo BPMN no SQLite quando carregado pelo usuário
  if (options.saveToDb !== false) {
    try {
      const res = await fetch('/api/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          processName: currentParsedSummary?.processes?.[0]?.name || fileName,
          parsedSummary: currentParsedSummary,
          bpmnXml: xmlText
        })
      });
      if (res.ok) {
        const saved = await res.json();
        currentModelId = saved.id;
        loadSavedModelsList(saved.id);
      }
    } catch (err) {
      console.warn('Não foi possível salvar o modelo BPMN no banco:', err);
    }
  }

  // Atualiza UI
  document.getElementById('fileLabel').textContent = `Arquivo carregado: ${fileName}`;
  const pill = document.getElementById('xmlStatusPill');
  pill.className = 'pill green';
  pill.textContent = 'XML BPMN Válido';

  document.getElementById('statTasks').textContent = currentParsedSummary.tasks.length;
  document.getElementById('statManualTasks').textContent = `${currentParsedSummary.manualOrUserTasksCount} humanas/manuais`;
  document.getElementById('statGateways').textContent = currentParsedSummary.gateways.length;
  document.getElementById('statLanes').textContent = currentParsedSummary.lanes.length;
  document.getElementById('statFlows').textContent = currentParsedSummary.sequenceFlows.length;

  renderExtractedPreview(currentParsedSummary);
  renderVisualDiagram(xmlText, currentParsedSummary);

  document.getElementById('btnAnalyzeBpmn').disabled = false;
  toast(`Processo "${fileName}" carregado com sucesso!`);
}

// Extrai metadados semânticos de qualquer BPMN 2.0 (independente de prefixo XML)
function extractBpmnContext(xmlDoc) {
  const allElements = Array.from(xmlDoc.getElementsByTagName('*'));
  const taskTypes = new Set([
    'task',
    'userTask',
    'serviceTask',
    'manualTask',
    'scriptTask',
    'businessRuleTask',
    'sendTask',
    'receiveTask',
    'subProcess',
    'callActivity'
  ]);
  const gatewayTypes = new Set([
    'exclusiveGateway',
    'parallelGateway',
    'inclusiveGateway',
    'eventBasedGateway',
    'complexGateway'
  ]);

  const processes = [];
  const lanes = [];
  const tasks = [];
  const gateways = [];
  const events = [];
  const sequenceFlows = [];
  const annotations = [];
  const nodeNameById = {};

  allElements.forEach((el) => {
    const type = el.localName;
    const id = el.getAttribute('id') || '';
    const name = (el.getAttribute('name') || '').replace(/\s+/g, ' ').trim();

    if (id && name) {
      nodeNameById[id] = name;
    }

    if (type === 'process') {
      processes.push({ id, name: name || id });
    } else if (type === 'lane') {
      const flowNodeRefs = Array.from(el.getElementsByTagName('*'))
        .filter((child) => child.localName === 'flowNodeRef')
        .map((ref) => ref.textContent.trim());
      lanes.push({ id, name: name || 'Raia sem nome', flowNodeRefs });
    } else if (taskTypes.has(type)) {
      tasks.push({ id, type, name: name || `[${type}]` });
    } else if (gatewayTypes.has(type)) {
      gateways.push({ id, type, name: name || 'Decisão sem rótulo' });
    } else if (type === 'startEvent' || type === 'endEvent' || type === 'intermediateThrowEvent' || type === 'intermediateCatchEvent') {
      events.push({ id, type, name: name || type });
    } else if (type === 'sequenceFlow') {
      sequenceFlows.push({
        id,
        name,
        sourceRef: el.getAttribute('sourceRef') || '',
        targetRef: el.getAttribute('targetRef') || ''
      });
    } else if (type === 'textAnnotation') {
      const textEl = Array.from(el.getElementsByTagName('*')).find((c) => c.localName === 'text');
      if (textEl?.textContent?.trim()) {
        annotations.push(textEl.textContent.trim());
      }
    }
  });

  // Associa setor (lane) a cada tarefa/gateway
  const laneByNodeId = {};
  lanes.forEach((lane) => {
    lane.flowNodeRefs.forEach((nodeId) => {
      laneByNodeId[nodeId] = lane.name;
    });
  });

  tasks.forEach((t) => {
    t.lane = laneByNodeId[t.id] || 'Não atribuído';
  });

  const readableFlows = sequenceFlows.map((f) => ({
    de: nodeNameById[f.sourceRef] || f.sourceRef,
    para: nodeNameById[f.targetRef] || f.targetRef,
    condicao: f.name || ''
  }));

  const manualOrUserTasksCount = tasks.filter(
    (t) => t.type === 'manualTask' || t.type === 'userTask' || t.type === 'task'
  ).length;

  return {
    processes,
    lanes: lanes.map((l) => l.name),
    tasks,
    gateways,
    events,
    sequenceFlows: readableFlows,
    annotations,
    manualOrUserTasksCount
  };
}

function renderExtractedPreview(summary) {
  const box = document.getElementById('extractedElementsPreview');
  const lanesHtml = summary.lanes.length
    ? summary.lanes.map((l) => `<span class="chip">${escapeHtml(l)}</span>`).join('')
    : '<span class="muted">Nenhuma raia explícita</span>';

  const tasksHtml = summary.tasks.length
    ? summary.tasks
        .map((t) => `<span class="chip">${escapeHtml(t.name)} <small style="opacity:.7">(${escapeHtml(t.lane)})</small></span>`)
        .join('')
    : '<span class="muted">Nenhuma atividade encontrada</span>';

  const gatewaysHtml = summary.gateways.length
    ? summary.gateways.map((g) => `<span class="chip" style="border-color:#f6c76b">◇ ${escapeHtml(g.name)}</span>`).join('')
    : '<span class="muted">Nenhum gateway</span>';

  box.innerHTML = `
    <div><strong>Raias / Setores:</strong><div class="chip-group">${lanesHtml}</div></div>
    <div style="margin-top:10px"><strong>Atividades Mapeadas:</strong><div class="chip-group">${tasksHtml}</div></div>
    <div style="margin-top:10px"><strong>Gateways / Decisões:</strong><div class="chip-group">${gatewaysHtml}</div></div>
  `;
}

// Renderiza visualmente com bpmn-js (se houver BPMNDI) ou fallback SVG automático
async function renderVisualDiagram(xmlText, summary) {
  const card = document.getElementById('visualPreviewCard');
  const container = document.getElementById('bpmnCanvas');
  const subtitle = document.getElementById('diagramSubtitle');
  card.classList.remove('hidden');
  container.innerHTML = '';

  const hasDiagramLayout = /BPMNDiagram/i.test(xmlText);

  if (window.BpmnJS && hasDiagramLayout) {
    try {
      subtitle.textContent = 'Diagrama BPMN 2.0 renderizado diretamente das coordenadas do arquivo';
      bpmnViewerInstance = new window.BpmnJS({ container });
      await bpmnViewerInstance.importXML(xmlText);
      const canvas = bpmnViewerInstance.get('canvas');
      canvas.zoom('fit-viewport');
      return;
    } catch (err) {
      console.warn('Fallback para renderização SVG simplificada:', err);
    }
  }

  // Fallback SVG limpo caso o XML não contenha tags gráficas BPMNDI
  subtitle.textContent = 'Visualização esquemática gerada a partir da sequência lógica do XML';
  container.style.background = '#0d1525';
  container.style.padding = '16px';

  const nodes = [
    ...summary.events.filter((e) => e.type === 'startEvent'),
    ...summary.tasks,
    ...summary.gateways,
    ...summary.events.filter((e) => e.type === 'endEvent')
  ];

  container.innerHTML = `
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      ${nodes
        .map((n, idx) => {
          const isGateway = n.type.includes('Gateway');
          const isEvent = n.type.includes('Event');
          const border = isGateway ? '#f6c76b' : isEvent ? '#55d6d0' : '#6d9cff';
          const icon = isGateway ? '◇' : isEvent ? '◯' : '▭';
          return `
            <div style="padding:10px 14px;background:#18233a;border:1px solid ${border};border-radius:10px;color:#edf3ff;min-width:140px;text-align:center">
              <div style="color:${border};font-size:18px">${icon}</div>
              <strong style="font-size:13px">${escapeHtml(n.name)}</strong>
              ${n.lane ? `<div style="font-size:11px;color:#9aabc7">${escapeHtml(n.lane)}</div>` : ''}
            </div>
            ${idx < nodes.length - 1 ? '<span style="color:#55d6d0;font-size:20px">→</span>' : ''}
          `;
        })
        .join('')}
    </div>
  `;
}

// Streaming em Tempo Real com Node.js + Gemini Flash
async function startRealtimeDiagnosis() {
  if (!currentBpmnXml) {
    toast('Carregue um arquivo .bpmn primeiro.');
    return;
  }

  const resultCard = document.getElementById('aiResultCard');
  const outputEl = document.getElementById('aiStreamOutput');
  const statusText = document.getElementById('streamStatusText');
  const liveBadge = document.getElementById('liveBadge');
  const btnAnalyze = document.getElementById('btnAnalyzeBpmn');
  const btnStop = document.getElementById('btnStopStream');
  const quickLinks = document.getElementById('aiQuickLinks');

  resultCard.classList.remove('hidden');
  quickLinks?.classList.add('hidden');
  outputEl.innerHTML = '<p class="muted cursor-blink">Enviando diagrama BPMN para o modelo Gemini Flash...</p>';
  statusText.textContent = 'Conectando ao stream em tempo real...';
  liveBadge.className = 'pill green';
  liveBadge.textContent = '● GERANDO AO VIVO';

  btnAnalyze.disabled = true;
  btnStop.classList.remove('hidden');

  currentAiMarkdown = '';
  activeAbortController = new AbortController();

  try {
    const response = await fetch('/api/analyze-bpmn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: activeAbortController.signal,
      body: JSON.stringify({
        fileName: currentFileName,
        bpmnXml: currentBpmnXml,
        parsedSummary: currentParsedSummary,
        analysisMode: document.getElementById('analysisMode').value,
        userContext: document.getElementById('businessContext').value,
        modelId: currentModelId
      })
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || `Erro HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    statusText.textContent = 'Gerando diagnóstico estruturado (AS-IS, TO-BE e Indicadores)...';
    resultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const payload = JSON.parse(line.slice(6));

        if (payload.error) {
          throw new Error(payload.error);
        }

        if (payload.progressChars) {
          outputEl.innerHTML = `<p class="muted cursor-blink">Gerando diagnóstico estruturado para AS-IS, TO-BE e Indicadores... (${payload.progressChars} caracteres recebidos)</p>`;
        }

        if (payload.text) {
          currentAiMarkdown += payload.text;
          outputEl.innerHTML = renderMarkdownSafe(currentAiMarkdown) + '<span class="cursor-blink"></span>';
        }

        if (payload.done) {
          if (payload.result_markdown) {
            currentAiMarkdown = payload.result_markdown;
          }
          outputEl.innerHTML = renderMarkdownSafe(currentAiMarkdown);
          statusText.textContent = `Diagnóstico #${payload.analysisId || ''} concluído e salvo no banco.`;
          liveBadge.textContent = '✓ CONCLUÍDO';

          if (payload.structured_data) {
            applyDiagnosticReport({
              id: payload.analysisId,
              file_name: currentFileName,
              created_at: new Date().toISOString(),
              structured_data: payload.structured_data
            });
            quickLinks?.classList.remove('hidden');
            refreshReportSelectors(payload.analysisId);
            toast('Diagnóstico concluído! Páginas AS-IS, TO-BE e Indicadores atualizadas.');
          }
        }
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') {
      outputEl.innerHTML = renderMarkdownSafe(currentAiMarkdown);
      statusText.textContent = 'Geração interrompida pelo usuário.';
      liveBadge.className = 'pill amber';
      liveBadge.textContent = '■ INTERROMPIDO';
    } else {
      outputEl.innerHTML = `<p style="color:#ff7777"><strong>Erro na análise:</strong> ${escapeHtml(err.message)}</p>`;
      statusText.textContent = 'Falha na comunicação com o servidor.';
      liveBadge.className = 'pill';
      liveBadge.textContent = '✕ ERRO';
    }
  } finally {
    btnAnalyze.disabled = false;
    btnStop.classList.add('hidden');
    activeAbortController = null;
  }
}

function stopRealtimeDiagnosis() {
  if (activeAbortController) {
    activeAbortController.abort();
  }
}

function resetBpmnUpload() {
  currentBpmnXml = '';
  currentFileName = '';
  currentParsedSummary = null;
  currentModelId = null;
  fileInput.value = '';
  document.getElementById('fileLabel').textContent = 'Clique para selecionar ou arraste o arquivo .bpmn / .bmpn';
  const pill = document.getElementById('xmlStatusPill');
  pill.className = 'pill amber';
  pill.textContent = 'Aguardando arquivo';
  document.getElementById('statTasks').textContent = '0';
  document.getElementById('statManualTasks').textContent = '0 manuais / humanas';
  document.getElementById('statGateways').textContent = '0';
  document.getElementById('statLanes').textContent = '0';
  document.getElementById('statFlows').textContent = '0';
  document.getElementById('extractedElementsPreview').innerHTML = '<p class="muted">Nenhum arquivo carregado.</p>';
  document.getElementById('visualPreviewCard').classList.add('hidden');
  document.getElementById('aiResultCard').classList.add('hidden');
  document.getElementById('aiQuickLinks')?.classList.add('hidden');
  document.getElementById('btnAnalyzeBpmn').disabled = true;
}

// Exemplo de arquivo .bpmn pronto para teste imediato
function loadSampleBpmn() {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions_NovaTech" targetNamespace="http://novatech.com.br/bpmn">
  <bpmn:process id="Process_Pedido_ASIS" name="Fluxo de Atendimento de Pedidos AS-IS" isExecutable="false">
    <bpmn:laneSet id="LaneSet_1">
      <bpmn:lane id="Lane_Vendas" name="Vendas">
        <bpmn:flowNodeRef>StartEvent_1</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_DigitarPlanilha</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_ConfirmarPrazo</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_Estoque" name="Estoque">
        <bpmn:flowNodeRef>Task_ConsultarSaldo</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Gateway_Saldo</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_Compras" name="Compras">
        <bpmn:flowNodeRef>Task_SolicitarEmail</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>Task_CotacaoManual</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_Financeiro" name="Financeiro">
        <bpmn:flowNodeRef>Task_ConferirCredito</bpmn:flowNodeRef>
      </bpmn:lane>
      <bpmn:lane id="Lane_Expedicao" name="Expedição">
        <bpmn:flowNodeRef>Task_Expedir</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>EndEvent_1</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="StartEvent_1" name="Pedido Recebido" />
    <bpmn:manualTask id="Task_DigitarPlanilha" name="Digitar pedido em planilha local" />
    <bpmn:manualTask id="Task_ConsultarSaldo" name="Consultar saldo manualmente" />
    <bpmn:exclusiveGateway id="Gateway_Saldo" name="Há estoque disponível?" />
    <bpmn:manualTask id="Task_SolicitarEmail" name="Solicitar compra urgente por e-mail" />
    <bpmn:userTask id="Task_CotacaoManual" name="Cotar fornecedor sem alçada padrão" />
    <bpmn:userTask id="Task_ConfirmarPrazo" name="Confirmar prazo ao cliente sem validação" />
    <bpmn:userTask id="Task_ConferirCredito" name="Conferir crédito após promessa de venda" />
    <bpmn:manualTask id="Task_Expedir" name="Separar e expedir via e-mail informal" />
    <bpmn:endEvent id="EndEvent_1" name="Pedido Entregue" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="StartEvent_1" targetRef="Task_DigitarPlanilha" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Task_DigitarPlanilha" targetRef="Task_ConsultarSaldo" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Task_ConsultarSaldo" targetRef="Gateway_Saldo" />
    <bpmn:sequenceFlow id="Flow_4" name="Não" sourceRef="Gateway_Saldo" targetRef="Task_SolicitarEmail" />
    <bpmn:sequenceFlow id="Flow_5" sourceRef="Task_SolicitarEmail" targetRef="Task_CotacaoManual" />
    <bpmn:sequenceFlow id="Flow_6" sourceRef="Task_CotacaoManual" targetRef="Task_ConfirmarPrazo" />
    <bpmn:sequenceFlow id="Flow_7" name="Sim" sourceRef="Gateway_Saldo" targetRef="Task_ConfirmarPrazo" />
    <bpmn:sequenceFlow id="Flow_8" sourceRef="Task_ConfirmarPrazo" targetRef="Task_ConferirCredito" />
    <bpmn:sequenceFlow id="Flow_9" sourceRef="Task_ConferirCredito" targetRef="Task_Expedir" />
    <bpmn:sequenceFlow id="Flow_10" sourceRef="Task_Expedir" targetRef="EndEvent_1" />
  </bpmn:process>
</bpmn:definitions>`;

  processLoadedXml(sampleXml, 'novatech_processo_atual.bpmn');
}

// Conversor simples de Markdown para HTML seguro
function renderMarkdownSafe(md) {
  let html = escapeHtml(md);

  // Separadores e títulos
  html = html.replace(/^---$/gm, '<hr>');
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');

  // Listas com marcador
  html = html.replace(/^\s*[-*]\s+(.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>.*<\/li>\n?)+/g, (match) => `<ul>${match}</ul>`);

  // Negrito, itálico e código inline
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s.,;:!?)]|$)/gm, '$1<em>$2</em>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Parágrafos
  html = html
    .split(/\n{2,}/)
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return '';
      if (/^<(h1|h2|h3|ul|ol|table|pre|hr)/.test(trimmed)) return trimmed;
      return `<p>${trimmed.replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n');

  return html;
}

// Laboratório BPMN -> Converte fluxo montado em XML BPMN e envia para o Gemini Flash
const builderSteps = [];

function addBuilderStep() {
  const name = document.getElementById('stepName').value.trim();
  if (!name) {
    toast('Digite o nome da etapa.');
    return;
  }
  builderSteps.push({
    type: document.getElementById('stepType').value,
    name,
    owner: document.getElementById('stepOwner').value
  });
  document.getElementById('stepName').value = '';
  renderBuilder();
}

function clearBuilder() {
  builderSteps.length = 0;
  renderBuilder();
}

function renderBuilder() {
  const canvas = document.getElementById('builderCanvas');
  document.getElementById('stepCounter').textContent = `${builderSteps.length} etapa(s)`;
  if (!builderSteps.length) {
    canvas.innerHTML = '<p class="muted">Seu fluxo está vazio. Adicione a primeira etapa para começar.</p>';
    return;
  }
  canvas.innerHTML =
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
    builderSteps
      .map(
        (s, i) =>
          `<div style="padding:10px;background:#182943;border:1px solid #55d6d0;border-radius:8px"><strong>${escapeHtml(s.name)}</strong><div class="muted" style="font-size:11px">${escapeHtml(s.owner)}</div></div>${i < builderSteps.length - 1 ? '<span>→</span>' : ''}`
      )
      .join('') +
    '</div>';
}

function sendBuilderToGemini() {
  if (builderSteps.length < 2) {
    toast('Adicione pelo menos 2 etapas antes de diagnosticar.');
    return;
  }

  const nodesXml = builderSteps
    .map((s, i) => {
      const tag =
        s.type === 'start'
          ? 'bpmn:startEvent'
          : s.type === 'end'
          ? 'bpmn:endEvent'
          : s.type === 'gateway'
          ? 'bpmn:exclusiveGateway'
          : 'bpmn:task';
      return `<${tag} id="Node_${i}" name="${escapeHtml(s.name)} (${escapeHtml(s.owner)})" />`;
    })
    .join('\n    ');

  const flowsXml = builderSteps
    .slice(0, -1)
    .map((_, i) => `<bpmn:sequenceFlow id="Flow_${i}" sourceRef="Node_${i}" targetRef="Node_${i + 1}" />`)
    .join('\n    ');

  const generatedXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Custom_Lab" name="Fluxo Criado no Laboratório BPMN">
    ${nodesXml}
    ${flowsXml}
  </bpmn:process>
</bpmn:definitions>`;

  showPage('ai-diagnostic');
  processLoadedXml(generatedXml, 'laboratorio_customizado.bpmn');
  startRealtimeDiagnosis();
}

// Exportação PDF
function exportAiDiagnosisPdf() {
  if (!currentAiMarkdown) {
    toast('Gere um diagnóstico antes de exportar.');
    return;
  }
  if (!window.jspdf) {
    window.print();
    return;
  }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const margin = 16;
  let y = 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(`NOVATECH | DIAGNÓSTICO BPMN (${currentFileName})`, margin, y);
  y += 10;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const plain = currentAiMarkdown.replace(/[#*`]/g, '');
  const lines = doc.splitTextToSize(plain, 178);

  lines.forEach((line) => {
    if (y > 280) {
      doc.addPage();
      y = 18;
    }
    doc.text(line, margin, y);
    y += 4.8;
  });

  doc.save(`Diagnostico_BPMN_${currentFileName || 'NovaTech'}.pdf`);
  toast('PDF do diagnóstico gerado!');
}

function makeReport(id) {
  const el = document.getElementById(id);
  if (!el || !window.jspdf) return window.print();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(`NOVATECH | ${(titles[id] || id).toUpperCase()}`, 16, 20);
  doc.setFontSize(10);
  const lines = doc.splitTextToSize(el.textContent.replace(/\s{2,}/g, ' ').trim(), 178);
  let y = 30;
  lines.forEach((l) => {
    if (y > 280) {
      doc.addPage();
      y = 18;
    }
    doc.text(l, 16, y);
    y += 4.5;
  });
  doc.save(`NovaTech_${id.toUpperCase()}.pdf`);
}

function generalReport() {
  makeReport('overview');
}

// ============================================================
// CHATBOT
// ============================================================
let chatHistory = [];

async function sendChatMessage() {
  const input = document.getElementById('chatInput');
  const msg = input.value.trim();
  if (!msg) return;

  input.value = '';
  appendChatBubble('user', `<p>${escapeHtml(msg)}</p>`);
  chatHistory.push({ role: 'user', content: msg });

  const typingId = appendChatBubble('bot', '<em class="muted">Digitando...</em>', true);
  document.getElementById('btnSendChat').disabled = true;

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: msg, history: chatHistory })
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || `Erro HTTP ${response.status}`);
    }

    const data = await response.json();
    const reply = data.reply || 'Sem resposta do servidor.';
    chatHistory.push({ role: 'assistant', content: reply });

    const bubble = document.getElementById(typingId);
    if (bubble) {
      bubble.querySelector('.chat-text').innerHTML = renderMarkdownSafe(reply);
    }
  } catch (err) {
    const bubble = document.getElementById(typingId);
    if (bubble) {
      bubble.querySelector('.chat-text').innerHTML = `<span style="color:var(--red)">Erro: ${escapeHtml(err.message)}</span>`;
    }
  } finally {
    document.getElementById('btnSendChat').disabled = false;
    document.getElementById('chatMessages').scrollTop = document.getElementById('chatMessages').scrollHeight;
  }
}

function appendChatBubble(role, htmlContent) {
  const container = document.getElementById('chatMessages');
  const id = 'bubble_' + Date.now();
  const label = role === 'user' ? 'Você' : 'Assistente IA';
  const div = document.createElement('div');
  div.className = `chat-bubble ${role}`;
  div.id = id;
  div.innerHTML = `<strong>${label}</strong><div class="chat-text">${htmlContent}</div>`;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return id;
}

function useSuggestion(text) {
  document.getElementById('chatInput').value = text;
  document.getElementById('chatInput').focus();
  return false;
}

function clearChat() {
  chatHistory = [];
  document.getElementById('chatMessages').innerHTML = `
    <div class="chat-bubble bot">
      <strong>Assistente IA</strong>
      <div class="chat-text"><p>Olá! Sou seu assistente de consultoria em processos. Como posso ajudar?</p></div>
    </div>`;
}

// Enviar com Enter (Shift+Enter = nova linha)
const chatInputEl = document.getElementById('chatInput');
if (chatInputEl) {
  chatInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  setTimeout(() => (t.style.display = 'none'), 3200);
}


// ============================================================
// HISTÓRICO DE ANÁLISES (SQLite via API REST)
// ============================================================
let histPage   = 0;
const HIST_LIMIT = 15;
let histTotal  = 0;

async function loadHistory() {
  const offset = histPage * HIST_LIMIT;
  try {
    const res  = await fetch(`/api/analyses?limit=${HIST_LIMIT}&offset=${offset}`);
    const data = await res.json();
    histTotal  = data.total;

    // Estatísticas rápidas
    document.getElementById('histTotal').textContent = data.total;
    if (data.data.length > 0) {
      const first = data.data[0];
      document.getElementById('histLastDate').textContent = formatDate(first.created_at);
      document.getElementById('histLastFile').textContent  = first.file_name;
    }

    // Tabela
    const tbody = document.getElementById('historyTbody');
    if (data.data.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="muted" style="padding:24px;text-align:center">Nenhuma análise registrada ainda. Realize uma análise de arquivo BPMN para começar.</td></tr>`;
    } else {
      tbody.innerHTML = data.data.map(row => `
        <tr>
          <td><span class="pill" style="font-size:11px">#${row.id}</span></td>
          <td><strong>${escapeHtml(row.file_name)}</strong></td>
          <td><span class="chip">${modeLabel(row.mode)}</span></td>
          <td>${row.tasks_count}</td>
          <td>${row.lanes_count}</td>
          <td style="font-size:12px;color:var(--muted)">${formatDate(row.created_at)}</td>
          <td>
            <div class="actions" style="gap:6px">
              ${row.has_structured ? `<button class="btn primary" style="padding:5px 10px;font-size:12px" onclick="loadReportIntoDiagnostics(${row.id})">📊 Usar</button>` : ''}
              <button class="btn" style="padding:5px 10px;font-size:12px" onclick="openAnalysis(${row.id})">👁 Ver</button>
              <button class="btn ghost" style="padding:5px 10px;font-size:12px;color:var(--red)" onclick="confirmDeleteAnalysis(${row.id}, '${escapeHtml(row.file_name)}')">✕</button>
            </div>
          </td>
        </tr>
      `).join('');
    }

    // Paginação
    const totalPages = Math.ceil(histTotal / HIST_LIMIT);
    document.getElementById('histPageInfo').textContent =
      `Página ${histPage + 1} de ${Math.max(1, totalPages)} · ${histTotal} registro(s)`;
    document.getElementById('histPrevBtn').disabled = histPage === 0;
    document.getElementById('histNextBtn').disabled = (histPage + 1) >= totalPages;

  } catch (err) {
    document.getElementById('historyTbody').innerHTML =
      `<tr><td colspan="7" style="color:var(--red);padding:16px">Erro ao carregar histórico: ${escapeHtml(err.message)}</td></tr>`;
  }
}

function histChangePage(dir) {
  histPage = Math.max(0, histPage + dir);
  loadHistory();
}

function modeLabel(mode) {
  return { full: 'Completo', asis: 'AS-IS', tobe: 'TO-BE', kpis: 'KPIs' }[mode] || mode;
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  } catch { return iso; }
}

async function openAnalysis(id) {
  document.getElementById('modalBody').innerHTML = '<p class="muted">Carregando…</p>';
  document.getElementById('modalTitle').textContent = `Análise #${id}`;
  document.getElementById('modalMeta').textContent  = '';
  document.getElementById('analysisModal').classList.remove('hidden');

  try {
    const res  = await fetch(`/api/analyses/${id}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro desconhecido');

    document.getElementById('modalTitle').textContent =
      `Análise #${data.id} · ${escapeHtml(data.file_name)}`;
    document.getElementById('modalMeta').textContent  =
      `${modeLabel(data.mode)} · ${formatDate(data.created_at)} · ${data.tasks_count} tarefas · ${data.lanes_count} raias`;

    document.getElementById('modalBody').innerHTML =
      data.result_markdown
        ? renderMarkdownSafe(data.result_markdown)
        : '<p class="muted">Resultado não disponível para esta análise.</p>';
  } catch (err) {
    document.getElementById('modalBody').innerHTML =
      `<p style="color:var(--red)">Erro: ${escapeHtml(err.message)}</p>`;
  }
}

function closeAnalysisModal() {
  document.getElementById('analysisModal').classList.add('hidden');
}

// Fecha modal ao clicar fora dele
document.getElementById('analysisModal')?.addEventListener('click', (e) => {
  if (e.target.id === 'analysisModal') closeAnalysisModal();
});

async function confirmDeleteAnalysis(id, name) {
  if (!confirm(`Excluir análise #${id} (${name})?\nEsta ação não pode ser desfeita.`)) return;
  try {
    const res = await fetch(`/api/analyses/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error((await res.json()).error || 'Erro');
    toast(`Análise #${id} excluída.`);
    loadHistory();
  } catch (err) {
    toast(`Erro ao excluir: ${err.message}`);
  }
}

// Carrega histórico automaticamente ao navegar para a aba

// ============================================================
// MODELOS BPMN SALVOS (SQLite)
// ============================================================
async function loadSavedModelsList(selectedId = '') {
  const select = document.getElementById('savedModelsSelect');
  if (!select) return;

  try {
    const res = await fetch('/api/models?limit=50');
    const json = await res.json();
    const models = json.data || [];

    if (!models.length) {
      select.innerHTML = '<option value="">Nenhum modelo BPMN salvo ainda</option>';
      return;
    }

    select.innerHTML = '<option value="">-- Selecione um modelo BPMN salvo --</option>' +
      models.map((m) =>
        `<option value="${m.id}">#${m.id} · ${escapeHtml(m.file_name)} (${m.tasks_count} tarefas · ${formatDate(m.created_at)})</option>`
      ).join('');

    if (selectedId) {
      select.value = String(selectedId);
    }
  } catch (err) {
    console.warn('Erro ao listar modelos BPMN:', err);
  }
}

async function loadSelectedSavedModel() {
  const select = document.getElementById('savedModelsSelect');
  const id = select?.value;
  if (!id) {
    toast('Selecione um modelo salvo na lista.');
    return;
  }

  try {
    const res = await fetch(`/api/models/${id}`);
    const model = await res.json();
    if (!res.ok) throw new Error(model.error || 'Erro ao carregar modelo');

    await processLoadedXml(model.bpmn_xml, model.file_name, {
      saveToDb: false,
      modelId: model.id
    });
  } catch (err) {
    toast('Erro ao carregar modelo: ' + err.message);
  }
}

async function deleteSelectedSavedModel() {
  const select = document.getElementById('savedModelsSelect');
  const id = select?.value;
  if (!id) {
    toast('Selecione um modelo para excluir.');
    return;
  }
  if (!confirm(`Excluir o modelo BPMN #${id} do banco de dados?`)) return;

  try {
    const res = await fetch(`/api/models/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error((await res.json()).error || 'Erro ao excluir');
    toast(`Modelo #${id} removido.`);
    loadSavedModelsList();
  } catch (err) {
    toast('Erro ao excluir modelo: ' + err.message);
  }
}

// ============================================================
// PÁGINAS DE DIAGNÓSTICO DINÂMICAS (AS-IS, TO-BE, INDICADORES)
// ============================================================
const DEFAULT_NOVATECH_DATA = {
  asis: {
    descricao_geral: 'Operação desconectada entre Vendas, Estoque, Compras, Financeiro e Expedição, baseada em planilhas locais e e-mails informais.',
    falhas_identificadas: [
      { titulo: 'Dados duplicados', setor: 'Vendas / Financeiro', descricao: 'O pedido é digitado em mais de um controle manual.' },
      { titulo: 'Estoque desatualizado', setor: 'Estoque', descricao: 'Vendas consulta planilha que pode não refletir reservas em andamento.' },
      { titulo: 'Compras reativas', setor: 'Compras', descricao: 'A reposição começa somente após a falta do item ser percebida.' },
      { titulo: 'Financeiro tardio', setor: 'Financeiro', descricao: 'Crédito e compromissos são conferidos depois da promessa ao cliente.' }
    ],
    gargalos: [
      { etapa: 'Conferência manual de saldo', motivo: 'Planilha sem atualização em tempo real', impacto: 'Alto' },
      { etapa: 'Cotação urgente por e-mail', motivo: 'Ausência de ponto de reposição e alçadas digitais', impacto: 'Alto' },
      { etapa: 'Validação tardia de crédito', motivo: 'Financeiro não integrado ao fluxo de entrada do pedido', impacto: 'Médio' }
    ],
    efeitos_negocio: [
      'Atrasos e cancelamentos de pedidos.',
      'Compras emergenciais com maior custo.',
      'Retrabalho para corrigir dados e notas fiscais.'
    ]
  },
  tobe: {
    descricao_solucao: 'Fluxo futuro integrado em ERP único, com reserva automática de estoque, requisições por ponto de reposição e validação financeira prévia.',
    solucoes_propostas: [
      { titulo: 'Cadastro único de pedido', descricao: 'Registro centralizado em ERP integrado eliminando redigitação.' },
      { titulo: 'Reserva automática de estoque', descricao: 'Consulta e bloqueio automático de saldo disponível em tempo real.' },
      { titulo: 'Reposição automatizada', descricao: 'Geração automática de requisição de compra ao atingir ponto de reposição.' },
      { titulo: 'Validação financeira prévia', descricao: 'Análise de crédito automática antes da confirmação final ao cliente.' }
    ],
    regras_negocio: [
      'Pedido só avança com dados obrigatórios completos.',
      'Saldo disponível = saldo físico − reservas − bloqueios.',
      'Compra acima da alçada exige aprovação do gestor.',
      'Expedição só recebe pedido liberado pelo sistema.'
    ],
    fluxo_tobe: [
      { tipo: 'start', nome: 'Pedido Recebido', setor: 'Vendas' },
      { tipo: 'task', nome: 'Registrar Pedido no ERP', setor: 'Vendas' },
      { tipo: 'task', nome: 'Validar Crédito Automático', setor: 'Financeiro' },
      { tipo: 'gateway', nome: 'Estoque Disponível?', setor: 'Sistema ERP' },
      { tipo: 'task', nome: 'Gerar Requisição de Compra', setor: 'Compras', condicao: 'Não' },
      { tipo: 'task', nome: 'Reservar Saldo Automático', setor: 'Estoque', condicao: 'Sim' },
      { tipo: 'task', nome: 'Separar e Faturar Pedido', setor: 'Expedição' },
      { tipo: 'end', nome: 'Pedido Entregue', setor: 'Expedição' }
    ]
  },
  indicadores: {
    resumo_comparativo: 'Comparação entre a linha de base atual (AS-IS) e as metas projetadas para 6 meses após implantação do processo TO-BE.',
    kpis: [
      { nome: 'Tempo médio do pedido', antes_valor: 5, depois_valor: 2, unidade: 'dias', antes_texto: '5 dias', depois_texto: '2 dias', melhoria_texto: '5 → 2 dias', percentual_barra: 60, formula: 'Média(Data Entrega - Data Pedido)' },
      { nome: 'Pedidos com retrabalho', antes_valor: 18, depois_valor: 6, unidade: '%', antes_texto: '18%', depois_texto: '6%', melhoria_texto: '18 → 6%', percentual_barra: 67, formula: '(Pedidos Retrabalhados / Total) * 100' },
      { nome: 'Acuracidade do estoque', antes_valor: 82, depois_valor: 98, unidade: '%', antes_texto: '82%', depois_texto: '98%', melhoria_texto: '82 → 98%', percentual_barra: 98, formula: '(Itens Corretos / Total Inventariado) * 100' },
      { nome: 'Entrega no prazo (OTD)', antes_valor: 78, depois_valor: 95, unidade: '%', antes_texto: '78%', depois_texto: '95%', melhoria_texto: '78 → 95%', percentual_barra: 95, formula: '(Entregas no Prazo / Total Entregas) * 100' },
      { nome: 'Pedidos rastreáveis', antes_valor: 40, depois_valor: 100, unidade: '%', antes_texto: '40%', depois_texto: '100%', melhoria_texto: '40 → 100%', percentual_barra: 100, formula: '(Pedidos com Rastreio Completo / Total) * 100' }
    ]
  }
};

async function refreshReportSelectors(selectedId = null) {
  const selects = document.querySelectorAll('.report-select');
  if (!selects.length) return;

  try {
    const res = await fetch('/api/analyses?limit=50');
    const json = await res.json();
    const structuredReports = (json.data || []).filter((r) => r.has_structured);

    const optionsHtml = '<option value="">Exemplo padrão NovaTech</option>' +
      structuredReports.map((r) =>
        `<option value="${r.id}">#${r.id} · ${escapeHtml(r.file_name)} (${formatDate(r.created_at)})</option>`
      ).join('');

    const targetValue = selectedId !== null
      ? String(selectedId || '')
      : (activeDiagnosticReport?.id ? String(activeDiagnosticReport.id) : '');

    selects.forEach((sel) => {
      sel.innerHTML = optionsHtml;
      sel.value = targetValue;
    });
  } catch (err) {
    console.warn('Erro ao atualizar seletores de relatórios:', err);
  }
}

async function selectDiagnosticReport(analysisId) {
  if (!analysisId) {
    applyDiagnosticReport(null);
    return;
  }
  await loadReportIntoDiagnostics(analysisId, false);
}

async function loadReportIntoDiagnostics(analysisId, navigateToAsis = true) {
  try {
    const res = await fetch(`/api/analyses/${analysisId}`);
    const row = await res.json();
    if (!res.ok) throw new Error(row.error || 'Análise não encontrada');

    if (!row.structured_data) {
      toast('Esta análise antiga não possui dados estruturados para as páginas dinâmicas.');
      return;
    }

    applyDiagnosticReport(row);
    document.querySelectorAll('.report-select').forEach((s) => {
      s.value = String(row.id);
    });

    if (navigateToAsis) {
      showPage('asis');
      toast(`Relatório #${row.id} (${row.file_name}) carregado nos diagnósticos!`);
    }
  } catch (err) {
    toast('Erro ao carregar relatório: ' + err.message);
  }
}

function applyDiagnosticReport(report) {
  activeDiagnosticReport = report;
  const label = report
    ? `#${report.id} · ${report.file_name} (${formatDate(report.created_at)})`
    : 'Exemplo padrão NovaTech';

  document.querySelectorAll('.active-report-badge').forEach((el) => {
    el.textContent = label;
  });
  document.querySelectorAll('.report-select').forEach((sel) => {
    sel.value = report?.id ? String(report.id) : '';
  });

  renderDiagnosticPages(report?.structured_data || null);
}

function renderDiagnosticPages(data) {
  const source = data || DEFAULT_NOVATECH_DATA;
  renderAsisSection(source.asis);
  renderTobeSection(source.tobe);
  renderIndicatorsSection(source.indicadores);
}

function renderAsisSection(asis) {
  const container = document.getElementById('asisContent');
  if (!container || !asis) return;

  const falhasHtml = (asis.falhas_identificadas || []).map((f) =>
    `<li><b>${escapeHtml(f.titulo)}</b> <span class="chip" style="font-size:11px">${escapeHtml(f.setor || 'Geral')}</span><br><span class="muted">${escapeHtml(f.descricao)}</span></li>`
  ).join('');

  const efeitosHtml = (asis.efeitos_negocio || []).map((e) =>
    `<li>${escapeHtml(e)}</li>`
  ).join('');

  const gargalosRows = (asis.gargalos || []).map((g) => {
    const imp = (g.impacto || 'Médio').toLowerCase();
    const pillClass = imp.includes('alto') ? 'pill' : imp.includes('méd') || imp.includes('med') ? 'pill amber' : 'pill green';
    return `
      <tr>
        <td><strong>${escapeHtml(g.etapa)}</strong></td>
        <td>${escapeHtml(g.motivo)}</td>
        <td><span class="${pillClass}">${escapeHtml(g.impacto)}</span></td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card" style="margin-bottom:15px">
      <h3>Panorama do Processo Atual (AS-IS)</h3>
      <p>${escapeHtml(asis.descricao_geral || '')}</p>
    </div>
    <div class="two">
      <div class="card">
        <h3>Falhas identificadas</h3>
        <ul class="list">${falhasHtml || '<li class="muted">Nenhuma falha listada.</li>'}</ul>
      </div>
      <div class="card">
        <h3>Efeitos no negócio</h3>
        <ul class="list">${efeitosHtml || '<li class="muted">Nenhum efeito listado.</li>'}</ul>
      </div>
    </div>
    <div class="card" style="margin-top:15px">
      <h3>Gargalos e Pontos Críticos</h3>
      <table class="table">
        <tr><th>Etapa / Atividade</th><th>Causa / Motivo</th><th>Impacto</th></tr>
        ${gargalosRows || '<tr><td colspan="3" class="muted">Nenhum gargalo mapeado.</td></tr>'}
      </table>
    </div>
  `;
}

function renderTobeSection(tobe) {
  const container = document.getElementById('tobeContent');
  if (!container || !tobe) return;

  const solucoesHtml = (tobe.solucoes_propostas || []).map((s) =>
    `<li><b>${escapeHtml(s.titulo)}:</b> ${escapeHtml(s.descricao)}</li>`
  ).join('');

  const regrasHtml = (tobe.regras_negocio || []).map((r) =>
    `<li>${escapeHtml(r)}</li>`
  ).join('');

  const flowNodes = tobe.fluxo_tobe || [];
  const flowHtml = flowNodes.map((n, idx) => {
    const tipo = (n.tipo || 'task').toLowerCase();
    const icon = tipo === 'start' ? '▶' : tipo === 'end' ? '⏹' : tipo === 'gateway' ? '◇' : '▭';
    return `
      <div class="tobe-node ${escapeHtml(tipo)}">
        <div class="tobe-node-icon">${icon}</div>
        <strong style="font-size:13px">${escapeHtml(n.nome)}</strong>
        <div class="tobe-node-sector">${escapeHtml(n.setor || '')}</div>
      </div>
      ${idx < flowNodes.length - 1 ? `<div class="tobe-arrow"><span>→</span>${flowNodes[idx + 1]?.condicao ? `<small>${escapeHtml(flowNodes[idx + 1].condicao)}</small>` : ''}</div>` : ''}
    `;
  }).join('');

  container.innerHTML = `
    <div class="card" style="margin-bottom:15px">
      <h3>Visão Geral da Solução TO-BE</h3>
      <p>${escapeHtml(tobe.descricao_solucao || '')}</p>
    </div>
    <div class="card" style="margin-bottom:15px">
      <div class="section-head" style="margin-top:0">
        <div>
          <h3>Modelo Gráfico BPMN TO-BE Proposto</h3>
          <p>Fluxo otimizado gerado com responsáveis e pontos de decisão</p>
        </div>
        <span class="pill green">TO-BE</span>
      </div>
      <div class="tobe-flow-wrap">
        ${flowHtml || '<p class="muted">Nenhum fluxo TO-BE gerado.</p>'}
      </div>
    </div>
    <div class="two">
      <div class="card">
        <h3>Soluções propostas</h3>
        <ul class="list">${solucoesHtml || '<li class="muted">Nenhuma solução listada.</li>'}</ul>
      </div>
      <div class="card">
        <h3>Regras de negócio e controles</h3>
        <ul class="list">${regrasHtml || '<li class="muted">Nenhuma regra listada.</li>'}</ul>
      </div>
    </div>
  `;
}

function renderIndicatorsSection(ind) {
  const container = document.getElementById('indicatorsContent');
  if (!container || !ind) return;

  const kpis = ind.kpis || [];
  const barsHtml = kpis.map((k) => {
    const maxVal = Math.max(Number(k.antes_valor) || 0, Number(k.depois_valor) || 0, 1);
    const asisPct = Math.min(100, Math.max(6, Math.round(((Number(k.antes_valor) || 0) / maxVal) * 100)));
    const tobePct = Math.min(100, Math.max(6, Math.round(((Number(k.depois_valor) || 0) / maxVal) * 100)));
    return `
      <div class="kpi-compare-item">
        <div class="kpi-compare-head">
          <strong>${escapeHtml(k.nome)}</strong>
          <span class="pill green">${escapeHtml(k.melhoria_texto || `${k.antes_texto} → ${k.depois_texto}`)}</span>
        </div>
        <div class="kpi-dual-tracks">
          <div class="kpi-track-row">
            <span class="muted">AS-IS</span>
            <div class="track"><div class="kpi-fill-asis" style="width:${asisPct}%"></div></div>
            <b style="color:var(--red);text-align:right">${escapeHtml(k.antes_texto)}</b>
          </div>
          <div class="kpi-track-row">
            <span class="muted">TO-BE</span>
            <div class="track"><div class="kpi-fill-tobe" style="width:${tobePct}%"></div></div>
            <b style="color:var(--green);text-align:right">${escapeHtml(k.depois_texto)}</b>
          </div>
        </div>
        <div class="muted" style="font-size:12px;margin-top:8px">Fórmula: <code>${escapeHtml(k.formula || '')}</code></div>
      </div>
    `;
  }).join('');

  const tableRows = kpis.map((k) => `
    <tr>
      <td><strong>${escapeHtml(k.nome)}</strong></td>
      <td style="color:var(--red)">${escapeHtml(k.antes_texto)}</td>
      <td style="color:var(--green)"><strong>${escapeHtml(k.depois_texto)}</strong></td>
      <td><code>${escapeHtml(k.formula || '—')}</code></td>
    </tr>
  `).join('');

  container.innerHTML = `
    <div class="card" style="margin-bottom:15px">
      <h3>Resumo Comparativo (Antes vs Depois)</h3>
      <p>${escapeHtml(ind.resumo_comparativo || '')}</p>
    </div>
    <div class="card" style="margin-bottom:15px">
      <h3>Gráfico Comparativo AS-IS × TO-BE</h3>
      <div class="kpi-compare-bars" style="margin-top:14px">
        ${barsHtml || '<p class="muted">Nenhum indicador disponível.</p>'}
      </div>
    </div>
    <div class="card">
      <h3>Tabela de Governança dos KPIs</h3>
      <table class="table">
        <tr><th>Indicador</th><th>Antes (AS-IS)</th><th>Meta (TO-BE)</th><th>Fórmula</th></tr>
        ${tableRows || '<tr><td colspan="4" class="muted">Sem dados.</td></tr>'}
      </table>
    </div>
  `;
}

// ============================================================
// DOCUMENTAÇÃO PDF
// ============================================================
function loadDocumentationPdf() {
  const frame = document.getElementById('documentationFrame');
  if (!frame || frame.dataset.loaded === 'true') return;

  frame.src = 'docs/doc_a3_arquitetura_empresarial.pdf#view=FitH';
  frame.dataset.loaded = 'true';
}

// Inicialização ao carregar a página
document.addEventListener('DOMContentLoaded', () => {
  loadSavedModelsList();
  refreshReportSelectors();
  renderDiagnosticPages(null);
});
