# Arquitetura Empresarial — Documentação do Projeto (Versão 2.0)

## 1. Escopo do Projeto

### 1.1 Identificação

- **Instituição de Ensino:** Universidade Anhembi Morumbi
- **Disciplina:** Arquitetura Empresarial
- **Docente Responsável:** Prof. João Batista
- **Projeto:** NovaTech BPMN + Gemini Flash — Diagnóstico Inteligente de Processos em Tempo Real (`novatech-bpmn-gemini-diagnostic`, v2.0.0)

### Integrantes do grupo

- Caroline Campos Ciciliato — `12525232261`
- Fernanda dos Santos Silva — `12526158617`
- Gabriel Rodrigues de Lima — `12524142939`
- Giovanna Bortoluzzi — `12526158375`
- Julia Mergulhão Nunes — `12526132193`
- Matheus Coimbra Pereira — `12526132806`
- Matheus de Oliveira Barbarotti Maria — `12525215204`
- Matheus Herget do Evangelho — `12525170374`
- Matheus Moraes R Santos — `12526154168`
- Vitor Manoel Nery da Silva Souza — `12525218363`
- Yago Fernando Marques Ferreira — `12525131898`

### 1.2 Objetivo

O objetivo do projeto é disponibilizar uma aplicação web interativa que conecta a gestão de processos de negócio (BPM / BPMN 2.0) aos princípios da Arquitetura Empresarial, permitindo importar ou selecionar modelos BPMN, visualizar diagramas, diagnosticar fluxos organizacionais em tempo real com Inteligência Artificial generativa (Gemini Flash), armazenar histórico e modelos em banco de dados local e acompanhar indicadores comparativos entre o cenário atual (AS-IS) e o cenário otimizado (TO-BE).

Na perspectiva da Arquitetura Empresarial, a solução apoia:

- **Alinhamento entre Negócio, Processos e Aplicações:** conecta atividades, raias/setores (`lanes`), eventos, gateways e regras de negócio aos objetivos operacionais da organização (usando como caso de referência a NovaTech Distribuidora Ltda.).
- **Identificação de Gargalos, Falhas e Riscos Operacionais:** diagnostica retrabalhos, tarefas manuais sem integração, pontos de falha e impactos no negócio em cenários de certeza, risco e incerteza.
- **Redesenho e Governança Orientada a Dados:** gera propostas TO-BE estruturadas com fluxo gráfico, regras de negócio, indicadores de desempenho (KPIs) comparativos e persistência histórica para apoiar a tomada de decisão e a melhoria contínua.

---

## 2. Arquitetura Tecnológica e Ferramentas

A aplicação segue uma arquitetura cliente-servidor em Node.js com persistência local em SQLite e interface web estática em HTML5, CSS3 e JavaScript puro:

### 2.1 Backend e Runtime

- **Runtime:** Node.js com módulos ES (`"type": "module"`).
- **Servidor Web:** Express.js (`^4.21.2`) responsável por servir os arquivos estáticos da pasta `public/` (incluindo a documentação em `public/docs/`) e expor as APIs REST e de streaming em `/api/*`.
- **Inteligência Artificial:** SDK oficial Google GenAI (`@google/genai`, `^1.0.0`), utilizando o modelo configurável pela variável `GEMINI_MODEL` (padrão `gemini-2.5-flash`) com saída estruturada em JSON (`responseSchema`) e transmissão de progresso em tempo real via Server-Sent Events (SSE).
- **Banco de Dados Local:** SQLite com `better-sqlite3` (`^13.2.0`), armazenado em `data/novatech.db`, operando em modo `WAL` (Write-Ahead Logging) e com integridade referencial ativada (`foreign_keys = ON`).
- **Configuração e Segurança:** `dotenv` (`^16.4.7`) para gerenciamento de variáveis de ambiente (`PORT`, `GEMINI_API_KEY`, `GEMINI_MODEL`) e `cors` (`^2.8.5`).

### 2.2 Frontend e Bibliotecas Visuais

- **Interface Web:** SPA modular em `public/index.html`, `public/styles.css` e `public/app.js`, organizada em navegação lateral por módulos.
- **Renderização BPMN 2.0:** `bpmn-js` (`bpmn-viewer@17.11.1`) para exibição gráfica de diagramas que contenham coordenadas `BPMNDiagram`, com fallback esquemático automático em HTML/CSS quando o XML não possui layout gráfico.
- **Exportação de Relatórios:** `jsPDF` (`2.5.1`) para geração client-side de relatórios PDF do diagnóstico da IA, das seções individuais do sistema e da própria documentação.

---

## 3. Arquitetura de Dados (SQLite — `db.js`)

A camada de persistência é gerenciada pelo módulo `db.js`, que cria automaticamente a pasta `data/`, aplica migrações seguras de schema e mantém três tabelas principais:

- **`bpmn_models`:** armazena modelos BPMN carregados pelos usuários (`id`, `created_at`, `file_name`, `process_name`, `tasks_count`, `gateways_count`, `lanes_count`, `flows_count`, `summary_json` e `bpmn_xml`).
- **`analyses`:** registra todas as execuções de diagnóstico realizadas pela IA (`id`, `created_at`, `file_name`, `mode`, `user_context`, `tasks_count`, `gateways_count`, `lanes_count`, `flows_count`, `result_markdown`, `structured_json`, `bpmn_xml` e `model_id` com referência opcional a `bpmn_models(id)` via `ON DELETE SET NULL`).
- **`chat_messages`:** persiste o histórico de conversas do chatbot consultivo (`id`, `created_at`, `role` `user`/`assistant`, `content` e `session_id`).

---

## 4. Desenvolvimento e Funcionamento da Aplicação

A aplicação atua na interseção entre **Arquitetura de Processos (BPM/BPMN)**, **Arquitetura de Aplicações e Dados** e **Governança por Indicadores**:

### 4.1 APIs e Integração Backend (`server.js`)

- **Gestão de Modelos BPMN (`/api/models`):** `POST /api/models` salva o XML BPMN e o resumo estrutural extraído no SQLite; `GET /api/models` e `GET /api/models/:id` listam e recuperam o XML completo; `DELETE /api/models/:id` exclui um modelo armazenado.
- **Diagnóstico em Tempo Real (`/api/analyze-bpmn`):** valida `GEMINI_API_KEY` e `bpmnXml`, cria o registro inicial no SQLite e abre um canal SSE (`text/event-stream`). Envia o XML, os metadados extraídos (`parsedSummary`), o contexto operacional (`userContext`) e o foco escolhido (`analysisMode`: `full`, `asis`, `tobe` ou `kpis`) ao modelo Gemini Flash com `responseMimeType: 'application/json'` e `analysisResponseSchema`, gerando `resumo_executivo`, `asis`, `tobe` (com `fluxo_tobe`) e `indicadores` (`kpis`), além da versão Markdown (`structuredToMarkdown`) persistida no SQLite.
- **Histórico de Análises (`/api/analyses`):** `GET /api/analyses`, `GET /api/analyses/:id` e `DELETE /api/analyses/:id` permitem consulta paginada, leitura detalhada, exclusão e recarregamento de diagnósticos anteriores nas abas visuais.
- **Chatbot Consultivo (`/api/chat`):** `POST /api/chat` responde dúvidas com instrução de sistema especializada em BPM, BPMN 2.0 e no contexto da NovaTech Distribuidora, persistindo mensagens no SQLite; `GET /api/chat/history`, `GET /api/chat/sessions` e `DELETE /api/chat/sessions/:session_id` gerenciam sessões e histórico.

### 4.2 Módulos da Interface Web (`public/`)

- **Análise de Modelo BPMN (`ai-diagnostic`):** upload por clique ou drag-and-drop de arquivos `.bpmn`, `.bmpn` e `.xml` (até 10 MB), carregamento do exemplo integrado da NovaTech ou seleção de modelos salvos no SQLite. O parser semântico `extractBpmnContext` extrai tarefas, gateways, raias/setores, eventos, fluxos de sequência e anotações; o `bpmn-js` renderiza o diagrama visualmente e o usuário acompanha o diagnóstico em tempo real com opção de interrupção (`AbortController`) e exportação em PDF.
- **Chatbot (`chatbot`):** assistente interativo para dúvidas sobre BPMN 2.0, gargalos, priorização de melhorias e KPIs, com sugestões rápidas de perguntas.
- **Visão Geral (`overview`) e Quem Somos (`company`):** contextualiza a NovaTech Distribuidora Ltda. (empresa de médio porte com 32 colaboradores simulados e setores desconectados: Vendas, Estoque, Compras, Financeiro e Expedição) e apresenta os indicadores de linha de base e metas.
- **Módulos Dinâmicos de Diagnóstico (`asis`, `tobe`, `indicators`):** atualizados automaticamente após cada análise ou pela seleção de relatórios estruturados do histórico (com fallback para o exemplo padrão NovaTech). Incluem panorama e falhas AS-IS, tabela de gargalos com nível de impacto, fluxo gráfico TO-BE proposto, regras de negócio, barras comparativas AS-IS vs. TO-BE e tabela de governança dos KPIs com fórmulas.
- **Plano de Ação (`roadmap`):** cronograma de implantação em 4 etapas ao longo de 12 semanas (Diagnóstico, Padronização, Tecnologia e Piloto/Go-Live).
- **Histórico de Análises (`history`):** métricas do banco SQLite, tabela paginada, modal de leitura completa do relatório e botão para aplicar uma análise salva diretamente nos painéis AS-IS, TO-BE e Indicadores.
- **Documentação (`documentation`):** aba dedicada à visualização da documentação atualizada em Markdown (`public/docs/doc_a3_arquitetura_empresarial.md`), com suporte a download do arquivo `.md` e exportação formatada em PDF.
- **Recursos Complementares no Código (`workshop` e `sources`):** o projeto também contém seções auxiliares no HTML/JS para montagem manual de fluxos em XML BPMN 2.0 (Laboratório BPMN) e referências metodológicas BPMN 2.0 (OMG).

---

## 5. Evolução dos Objetivos: Esperado vs. Alcançado

Na primeira versão da documentação, estavam previstos como objetivos futuros a **integração de um banco de dados estruturado** para histórico de análises AS-IS/TO-BE e a **adição de métricas e indicadores (KPIs)** para mensurar a efetividade das mudanças. Na versão atual do projeto, esses objetivos foram integralmente concretizados e expandidos:

- **Diagnóstico Estruturado e Inteligente (AS-IS e TO-BE):** análise automatizada de arquivos XML BPMN 2.0 com retorno JSON validado por schema, alimentando diretamente painéis dedicados de falhas, gargalos, fluxo TO-BE e regras de negócio.
- **Persistência Completa em Banco Relacional (SQLite):** armazenamento contínuo de modelos BPMN, análises completas (Markdown, JSON estruturado e XML) e histórico de conversas do chatbot em `data/novatech.db`.
- **Governança e Comparativo Visual de KPIs:** extração e exibição comparativa de indicadores antes e depois da otimização, acompanhados de fórmulas de cálculo e gráficos em barras.
- **Experiência Interativa Integrada:** visualização gráfica de diagramas (`bpmn-js`), streaming de progresso via SSE, chatbot consultivo, exportação de relatórios e documentação em PDF (`jsPDF`).
