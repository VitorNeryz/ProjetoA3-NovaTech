/**
 * db.js — Módulo de persistência SQLite para o Projeto A3 / NovaTech
 * Utiliza better-sqlite3 (síncrono, sem callbacks, ESM-compatível via createRequire)
 */

import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const require  = createRequire(import.meta.url);
const Database = require('better-sqlite3');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH   = path.join(__dirname, 'data', 'novatech.db');

// Garante que a pasta data/ existe
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });

const db = new Database(DB_PATH);

// Ativa WAL para maior performance em leituras concorrentes
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ── SCHEMA ────────────────────────────────────────────────────────────────────

db.exec(`
  CREATE TABLE IF NOT EXISTS bpmn_models (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    file_name       TEXT    NOT NULL,
    process_name    TEXT,
    tasks_count     INTEGER DEFAULT 0,
    gateways_count  INTEGER DEFAULT 0,
    lanes_count     INTEGER DEFAULT 0,
    flows_count     INTEGER DEFAULT 0,
    summary_json    TEXT,
    bpmn_xml        TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS analyses (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    file_name        TEXT    NOT NULL,
    mode             TEXT    NOT NULL DEFAULT 'full',
    user_context     TEXT,
    tasks_count      INTEGER DEFAULT 0,
    gateways_count   INTEGER DEFAULT 0,
    lanes_count      INTEGER DEFAULT 0,
    flows_count      INTEGER DEFAULT 0,
    result_markdown  TEXT,
    structured_json  TEXT,
    bpmn_xml         TEXT,
    model_id         INTEGER REFERENCES bpmn_models(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    role        TEXT    NOT NULL CHECK(role IN ('user','assistant')),
    content     TEXT    NOT NULL,
    session_id  TEXT    NOT NULL DEFAULT 'default'
  );

  CREATE INDEX IF NOT EXISTS idx_models_created   ON bpmn_models(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_analyses_created ON analyses(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_chat_session     ON chat_messages(session_id, created_at);
`);

// Migração segura caso a tabela analyses já exista sem as novas colunas
const existingCols = db.prepare(`PRAGMA table_info(analyses)`).all().map((c) => c.name);
if (!existingCols.includes('structured_json')) {
  db.exec(`ALTER TABLE analyses ADD COLUMN structured_json TEXT`);
}
if (!existingCols.includes('model_id')) {
  db.exec(`ALTER TABLE analyses ADD COLUMN model_id INTEGER`);
}

// ── BPMN MODELS ───────────────────────────────────────────────────────────────

const stmtInsertModel = db.prepare(`
  INSERT INTO bpmn_models
    (file_name, process_name, tasks_count, gateways_count, lanes_count, flows_count, summary_json, bpmn_xml)
  VALUES
    (@file_name, @process_name, @tasks_count, @gateways_count, @lanes_count, @flows_count, @summary_json, @bpmn_xml)
`);

const stmtListModels = db.prepare(`
  SELECT id, created_at, file_name, process_name, tasks_count, gateways_count, lanes_count, flows_count
  FROM bpmn_models
  ORDER BY created_at DESC
  LIMIT @limit OFFSET @offset
`);

const stmtGetModel = db.prepare(`
  SELECT * FROM bpmn_models WHERE id = @id
`);

const stmtDeleteModel = db.prepare(`
  DELETE FROM bpmn_models WHERE id = @id
`);

const stmtCountModels = db.prepare(`SELECT COUNT(*) AS total FROM bpmn_models`);

export function saveBpmnModel({ file_name, process_name, parsedSummary, bpmn_xml }) {
  const info = stmtInsertModel.run({
    file_name:      file_name || 'modelo.bpmn',
    process_name:   process_name || parsedSummary?.processes?.[0]?.name || file_name || 'Processo BPMN',
    tasks_count:    parsedSummary?.tasks?.length ?? 0,
    gateways_count: parsedSummary?.gateways?.length ?? 0,
    lanes_count:    parsedSummary?.lanes?.length ?? 0,
    flows_count:    parsedSummary?.sequenceFlows?.length ?? 0,
    summary_json:   parsedSummary ? JSON.stringify(parsedSummary) : null,
    bpmn_xml
  });
  return info.lastInsertRowid;
}

export function listBpmnModels({ limit = 50, offset = 0 } = {}) {
  return stmtListModels.all({ limit, offset });
}

export function getBpmnModel(id) {
  return stmtGetModel.get({ id });
}

export function deleteBpmnModel(id) {
  return stmtDeleteModel.run({ id });
}

export function countBpmnModels() {
  return stmtCountModels.get().total;
}

// ── ANALYSES ──────────────────────────────────────────────────────────────────

const stmtInsertAnalysis = db.prepare(`
  INSERT INTO analyses
    (file_name, mode, user_context, tasks_count, gateways_count, lanes_count, flows_count, result_markdown, structured_json, bpmn_xml, model_id)
  VALUES
    (@file_name, @mode, @user_context, @tasks_count, @gateways_count, @lanes_count, @flows_count, @result_markdown, @structured_json, @bpmn_xml, @model_id)
`);

const stmtListAnalyses = db.prepare(`
  SELECT id, created_at, file_name, mode, tasks_count, gateways_count, lanes_count, flows_count,
         model_id,
         CASE WHEN structured_json IS NOT NULL THEN 1 ELSE 0 END AS has_structured,
         substr(result_markdown, 1, 300) AS preview
  FROM analyses
  ORDER BY created_at DESC
  LIMIT @limit OFFSET @offset
`);

const stmtGetAnalysis = db.prepare(`
  SELECT * FROM analyses WHERE id = @id
`);

const stmtDeleteAnalysis = db.prepare(`
  DELETE FROM analyses WHERE id = @id
`);

const stmtCountAnalyses = db.prepare(`SELECT COUNT(*) AS total FROM analyses`);

export function saveAnalysis({ file_name, mode, user_context, parsedSummary, model_id = null }) {
  const info = stmtInsertAnalysis.run({
    file_name,
    mode:            mode || 'full',
    user_context:    user_context || null,
    tasks_count:     parsedSummary?.tasks?.length ?? 0,
    gateways_count:  parsedSummary?.gateways?.length ?? 0,
    lanes_count:     parsedSummary?.lanes?.length ?? 0,
    flows_count:     parsedSummary?.sequenceFlows?.length ?? 0,
    result_markdown: null,
    structured_json: null,
    bpmn_xml:        null,
    model_id:        model_id || null
  });
  return info.lastInsertRowid;
}

export function finalizeAnalysis(id, { result_markdown, structured_json, bpmn_xml }) {
  db.prepare(`
    UPDATE analyses
    SET result_markdown = @result_markdown,
        structured_json = @structured_json,
        bpmn_xml = @bpmn_xml
    WHERE id = @id
  `).run({
    id,
    result_markdown: result_markdown || null,
    structured_json: structured_json || null,
    bpmn_xml:        bpmn_xml || null
  });
}

export function listAnalyses({ limit = 20, offset = 0 } = {}) {
  return stmtListAnalyses.all({ limit, offset });
}

export function getAnalysis(id) {
  return stmtGetAnalysis.get({ id });
}

export function deleteAnalysis(id) {
  return stmtDeleteAnalysis.run({ id });
}

export function countAnalyses() {
  return stmtCountAnalyses.get().total;
}

// ── CHAT ──────────────────────────────────────────────────────────────────────

const stmtInsertMsg = db.prepare(`
  INSERT INTO chat_messages (role, content, session_id)
  VALUES (@role, @content, @session_id)
`);

const stmtListMsgs = db.prepare(`
  SELECT id, created_at, role, content
  FROM chat_messages
  WHERE session_id = @session_id
  ORDER BY created_at ASC
  LIMIT @limit
`);

const stmtListSessions = db.prepare(`
  SELECT session_id, COUNT(*) AS messages,
         MIN(created_at) AS started_at, MAX(created_at) AS last_at
  FROM chat_messages
  GROUP BY session_id
  ORDER BY last_at DESC
  LIMIT 50
`);

const stmtDeleteSession = db.prepare(`DELETE FROM chat_messages WHERE session_id = @session_id`);

export function saveChatMessage({ role, content, session_id = 'default' }) {
  return stmtInsertMsg.run({ role, content, session_id });
}

export function getChatHistory({ session_id = 'default', limit = 100 } = {}) {
  return stmtListMsgs.all({ session_id, limit });
}

export function listChatSessions() {
  return stmtListSessions.all();
}

export function deleteChatSession(session_id) {
  return stmtDeleteSession.run({ session_id });
}

export default db;
