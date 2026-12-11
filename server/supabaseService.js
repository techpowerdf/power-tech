/**
 * Supabase & PostgreSQL Cloud Integration Service
 * Configurado especificamente para Serverless (Vercel) e Transaction Pooler do Supabase.
 */

const fs = require('fs');
const path = require('path');
const tls = require('tls');
const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');

const DEFAULT_CA_CERT_PATH = path.resolve(__dirname, '..', 'certs', 'prod-ca-2021.crt');

let pgPool = null;
let supabaseClient = null;

function isVersionSchemaError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const msg = String(err.message || '');
  if (code === '42703' || code === 'PGRST204') {
    return /version/i.test(msg) || code === '42703';
  }
  return (
    /column\s+"?version"?/i.test(msg) ||
    /does not exist.*version|version.*does not exist/i.test(msg) ||
    /could not find.*'version'|'version'.*schema cache/i.test(msg)
  );
}

function createOccSchemaError(message, details = null) {
  const err = new Error(
    message ||
      'INFRAESTRUTURA_OCC_INCOMPATIVEL: A coluna obrigatória "version" em system_store está ausente, nula ou incompatível. Gravação bloqueada por política fail-closed.'
  );
  err.code = 'OCC_SCHEMA_INCOMPATIBLE';
  err.statusCode = 503;
  err.isSchemaError = true;
  if (details) err.details = details;
  return err;
}

function getPostgresUrl() {
  return (
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.SUPABASE_DB_URL ||
    null
  );
}

function getSupabaseUrl() {
  const raw = (
    process.env.SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    ''
  ).trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    // Retorna a origem limpa (ex: https://xyz.supabase.co), eliminando qualquer barra final ou subcaminhos como /rest/v1
    return parsed.origin;
  } catch (e) {
    return raw.replace(/\/+$/, '');
  }
}

function getSupabaseKey() {
  // Aceita exclusivamente a chave administrativa de serviço (SUPABASE_SERVICE_ROLE_KEY).
  // NUNCA aceita chaves públicas ou anônimas (SUPABASE_ANON_KEY).
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return key || null;
}

function isSupabaseConfigured() {
  return Boolean(getPostgresUrl() || (getSupabaseUrl() && getSupabaseKey()));
}

function resolvePgCaCertificatePath() {
  const customCa = (process.env.PGSSLROOTCERT || process.env.SSL_CA_PATH || '').trim();
  const targetPath = customCa ? path.resolve(customCa) : DEFAULT_CA_CERT_PATH;

  if (!fs.existsSync(targetPath)) {
    const err = new Error(
      `CERTIFICADO_TLS_AUSENTE: Arquivo de certificado CA obrigatório não encontrado (${path.basename(targetPath)}).`
    );
    err.code = 'PG_CA_CERT_NOT_FOUND';
    err.statusCode = 503;
    throw err;
  }

  const stat = fs.statSync(targetPath);
  if (!stat.isFile()) {
    const err = new Error(
      `CERTIFICADO_TLS_INVALIDO: O caminho de certificado CA não é um arquivo válido (${path.basename(targetPath)}).`
    );
    err.code = 'PG_CA_CERT_INVALID';
    err.statusCode = 503;
    throw err;
  }

  const pem = fs.readFileSync(targetPath, 'utf8');
  if (!pem || !pem.includes('BEGIN CERTIFICATE')) {
    const err = new Error(
      `CERTIFICADO_TLS_INVALIDO: Conteúdo inválido no certificado CA (${path.basename(targetPath)}).`
    );
    err.code = 'PG_CA_CERT_INVALID';
    err.statusCode = 503;
    throw err;
  }

  return { targetPath, pem };
}

function buildPgSslConfig(postgresUrl) {
  let hostname = '';
  try {
    hostname = new URL(String(postgresUrl || '').trim()).hostname.toLowerCase();
  } catch {
    hostname = '';
  }

  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') {
    return false;
  }

  const { pem } = resolvePgCaCertificatePath();
  return {
    rejectUnauthorized: true,
    ...(hostname ? { servername: hostname } : {}),
    ca: [...tls.rootCertificates, pem]
  };
}

function getPgPool() {
  const url = getPostgresUrl();
  if (!pgPool && url) {
    pgPool = new Pool({
      connectionString: url,
      ssl: buildPgSslConfig(url),
      connectionTimeoutMillis: 10000, // 10 segundos para handshake seguro em cold start
      idleTimeoutMillis: 10000,
      max: 1 // Apenas 1 conexão por contêiner serverless para o Transaction Pooler
    });

    pgPool.on('error', (err) => {
      console.error('[Supabase/Postgres Pool Error]', err.message);
    });
  }
  return pgPool;
}

function getSupabaseClient() {
  const url = getSupabaseUrl();
  const key = getSupabaseKey();
  if (!supabaseClient && url && key) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false }
    });
  }
  return supabaseClient;
}

/**
 * Obtém a versão numérica atual do registro 'main_database' no Supabase
 * Utilizado para validação de concorrência ultra-rápida (~2ms)
 */
async function getCloudVersion() {
  const pool = getPgPool();
  if (pool) {
    try {
      const res = await pool.query('SELECT version FROM system_store WHERE key = $1', ['main_database']);
      if (res.rows && res.rows.length > 0) {
        const ver = res.rows[0].version;
        if (ver === null || ver === undefined || !Number.isFinite(Number(ver))) {
          throw createOccSchemaError(
            'INFRAESTRUTURA_OCC_INCOMPATIVEL: O registro "main_database" possui coluna "version" nula ou inválida no PostgreSQL.'
          );
        }
        return Number(ver);
      }
      return null;
    } catch (err) {
      if (err && err.code === 'OCC_SCHEMA_INCOMPATIBLE') throw err;
      if (isVersionSchemaError(err)) {
        throw createOccSchemaError(
          `INFRAESTRUTURA_OCC_INCOMPATIVEL: Coluna "version" ausente/incompatível em system_store ao consultar versão (${err.message}).`
        );
      }
      throw err;
    }
  }

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('system_store')
      .select('version')
      .eq('key', 'main_database')
      .maybeSingle();
    if (error) {
      if (isVersionSchemaError(error)) {
        throw createOccSchemaError(
          `INFRAESTRUTURA_OCC_INCOMPATIVEL: Coluna "version" ausente/incompatível na API REST Supabase (${error.message}).`
        );
      }
      throw new Error(error.message);
    }
    if (data) {
      if (data.version === null || data.version === undefined || !Number.isFinite(Number(data.version))) {
        throw createOccSchemaError(
          'INFRAESTRUTURA_OCC_INCOMPATIVEL: O registro "main_database" possui coluna "version" nula ou inválida na API REST Supabase.'
        );
      }
      return Number(data.version);
    }
  }

  return null;
}

/**
 * Inicializa e carrega os dados e a versão do Supabase/PostgreSQL
 */
async function initSupabase(fallbackData) {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const pool = getPgPool();
  if (pool) {
    try {
      console.log('[Supabase] Conectando ao PostgreSQL via Transaction Pooler...');
      let res;
      try {
        res = await pool.query(
          'SELECT data, version FROM system_store WHERE key = $1',
          ['main_database']
        );
      } catch (queryErr) {
        if (isVersionSchemaError(queryErr)) {
          throw createOccSchemaError(
            `INFRAESTRUTURA_OCC_INCOMPATIVEL: A tabela system_store não possui a coluna obrigatória "version" (${queryErr.message}).`
          );
        }
        throw queryErr;
      }

      if (res.rows && res.rows.length > 0 && res.rows[0].data) {
        const loadedVersion = res.rows[0].version;
        if (loadedVersion === null || loadedVersion === undefined || !Number.isFinite(Number(loadedVersion))) {
          throw createOccSchemaError(
            'INFRAESTRUTURA_OCC_INCOMPATIVEL: Registro "main_database" encontrado com coluna "version" nula ou inválida.'
          );
        }
        console.log('[Supabase] Dados existentes carregados com sucesso do PostgreSQL.');
        return {
          data: res.rows[0].data,
          version: Number(loadedVersion)
        };
      }

      // Se a tabela estiver vazia e fallbackData for fornecido, grava registro inicial com version=1
      if (fallbackData) {
        console.log('[Supabase] Registro "main_database" não encontrado. Inicializando...');
        try {
          await pool.query(
            'INSERT INTO system_store (key, data, version, updated_at) VALUES ($1, $2, 1, now()) ON CONFLICT (key) DO NOTHING',
            ['main_database', JSON.stringify(fallbackData)]
          );
          const verify = await pool.query('SELECT data, version FROM system_store WHERE key = $1', ['main_database']);
          if (verify.rows && verify.rows.length > 0 && verify.rows[0].data) {
            return {
              data: verify.rows[0].data,
              version: Number(verify.rows[0].version || 1)
            };
          }
        } catch (insertErr) {
          if (isVersionSchemaError(insertErr)) {
            throw createOccSchemaError(
              `INFRAESTRUTURA_OCC_INCOMPATIVEL: Não foi possível inicializar system_store com coluna "version" (${insertErr.message}).`
            );
          }
          throw insertErr;
        }
        return { data: fallbackData, version: 1 };
      }
    } catch (err) {
      if (err && err.code === 'OCC_SCHEMA_INCOMPATIBLE') {
        throw err;
      }
      console.error('[Supabase] Falha ao consultar PostgreSQL Pool:', err.message);
      // Se a tabela não existir, cria e popula já com coluna version obrigatória
      if (err.message && err.message.includes('does not exist')) {
        try {
          await pool.query(`
            CREATE TABLE IF NOT EXISTS system_store (
              key text PRIMARY KEY,
              data jsonb NOT NULL,
              version bigint NOT NULL DEFAULT 1,
              updated_at timestamptz DEFAULT now()
            );
          `);
          if (fallbackData) {
            await pool.query(
              'INSERT INTO system_store (key, data, version, updated_at) VALUES ($1, $2, 1, now()) ON CONFLICT (key) DO NOTHING',
              ['main_database', JSON.stringify(fallbackData)]
            );
            return { data: fallbackData, version: 1 };
          }
        } catch (createErr) {
          console.error('[Supabase] Falha ao auto-criar tabela:', createErr.message);
        }
      }
      throw err;
    }
  }

  // Fallback REST exclusivo com SUPABASE_SERVICE_ROLE_KEY
  const client = getSupabaseClient();
  if (client) {
    try {
      console.log('[Supabase] Tentando carregar dados via API REST Supabase (Service Role)...');
      const { data, error } = await client
        .from('system_store')
        .select('data, version')
        .eq('key', 'main_database')
        .maybeSingle();

      if (error) {
        if (isVersionSchemaError(error)) {
          throw createOccSchemaError(
            `INFRAESTRUTURA_OCC_INCOMPATIVEL: Coluna "version" ausente/incompatível na API REST Supabase (${error.message}).`
          );
        }
        throw new Error(error.message);
      }

      if (data && data.data) {
        if (data.version === null || data.version === undefined || !Number.isFinite(Number(data.version))) {
          throw createOccSchemaError(
            'INFRAESTRUTURA_OCC_INCOMPATIVEL: Registro "main_database" carregado via REST sem coluna "version" válida.'
          );
        }
        console.log('[Supabase] Dados carregados com sucesso via API REST.');
        return {
          data: data.data,
          version: Number(data.version)
        };
      }

      if (fallbackData) {
        console.log('[Supabase] Gravando dados iniciais via API REST...');
        const { error: insertErr } = await client
          .from('system_store')
          .insert({
            key: 'main_database',
            data: fallbackData,
            version: 1,
            updated_at: new Date().toISOString()
          });
        if (!insertErr) {
          console.log('[Supabase] Dados iniciais persistidos via API REST.');
          return { data: fallbackData, version: 1 };
        }
        if (isVersionSchemaError(insertErr)) {
          throw createOccSchemaError(
            `INFRAESTRUTURA_OCC_INCOMPATIVEL: Falha ao inicializar coluna "version" via REST (${insertErr.message}).`
          );
        }
        console.error('[Supabase] Erro ao gravar via API REST:', insertErr.message);
        throw new Error(insertErr.message);
      }
    } catch (err) {
      if (err && err.code === 'OCC_SCHEMA_INCOMPATIBLE') {
        throw err;
      }
      console.error('[Supabase] Erro ao conectar via API REST:', err.message);
      throw err;
    }
  }

  return null;
}

/**
 * Salva os dados no Supabase / PostgreSQL com controle estrito de concorrência otimista (OCC).
 * Política Fail-Closed: nunca executa fallback de gravação sem coluna "version".
 */
async function saveToSupabase(data, expectedVersion = 1) {
  if (!isSupabaseConfigured() || !data) {
    return false;
  }

  const currentExp = Number(expectedVersion);
  if (!Number.isFinite(currentExp) || currentExp < 1) {
    const versionErr = new Error(
      `VERSAO_OCC_INVALIDA: expectedVersion inválido para gravação OCC (${expectedVersion}).`
    );
    versionErr.code = 'OCC_INVALID_EXPECTED_VERSION';
    versionErr.statusCode = 400;
    throw versionErr;
  }

  let lastError = null;
  const targetVersion = currentExp + 1;

  // 1. PostgreSQL Pool (OCC estrito por version = $4, sem fallback sem versão)
  const pool = getPgPool();
  if (pool) {
    try {
      let res;
      try {
        res = await pool.query(
          'UPDATE system_store SET data = $2, version = $3, updated_at = now() WHERE key = $1 AND version = $4 RETURNING version',
          ['main_database', JSON.stringify(data), targetVersion, currentExp]
        );
      } catch (updateErr) {
        if (isVersionSchemaError(updateErr)) {
          throw createOccSchemaError(
            `INFRAESTRUTURA_OCC_INCOMPATIVEL: Coluna "version" ausente/incompatível ao gravar no PostgreSQL (${updateErr.message}). Nenhuma alteração foi salva.`
          );
        }
        throw updateErr;
      }

      if (res.rowCount === 0) {
        // Verifica se o registro ainda não existe ou se a versão divergiu/está nula
        let check;
        try {
          check = await pool.query('SELECT version FROM system_store WHERE key = $1', ['main_database']);
        } catch (checkErr) {
          if (isVersionSchemaError(checkErr)) {
            throw createOccSchemaError(
              `INFRAESTRUTURA_OCC_INCOMPATIVEL: Falha ao verificar coluna "version" no PostgreSQL (${checkErr.message}).`
            );
          }
          throw checkErr;
        }

        if (check.rows.length === 0) {
          try {
            await pool.query(
              'INSERT INTO system_store (key, data, version, updated_at) VALUES ($1, $2, 1, now())',
              ['main_database', JSON.stringify(data)]
            );
            return { success: true, version: 1 };
          } catch (insertErr) {
            if (isVersionSchemaError(insertErr)) {
              throw createOccSchemaError(
                `INFRAESTRUTURA_OCC_INCOMPATIVEL: Não foi possível inserir registro inicial com coluna "version" (${insertErr.message}).`
              );
            }
            if (insertErr.code === '23505') {
              const conflictErr = new Error(
                'CONFLITO_CONCORRENCIA: Registro inicial criado simultaneamente por outra requisição.'
              );
              conflictErr.code = 'OCC_CONFLICT';
              throw conflictErr;
            }
            throw insertErr;
          }
        }

        const actualVersion = check.rows[0].version;
        if (actualVersion === null || actualVersion === undefined || !Number.isFinite(Number(actualVersion))) {
          throw createOccSchemaError(
            'INFRAESTRUTURA_OCC_INCOMPATIVEL: A linha "main_database" no PostgreSQL possui "version" nula ou inválida. Gravação bloqueada.'
          );
        }

        const conflictErr = new Error(
          `CONFLITO_CONCORRENCIA: Os dados foram alterados por outra requisição simultânea (versão esperada: ${currentExp}, versão atual no banco: ${actualVersion}).`
        );
        conflictErr.code = 'OCC_CONFLICT';
        conflictErr.currentDbVersion = Number(actualVersion);
        throw conflictErr;
      }

      return { success: true, version: Number(res.rows?.[0]?.version || targetVersion) };
    } catch (err) {
      if (
        err &&
        (err.code === 'OCC_CONFLICT' ||
          err.code === 'OCC_SCHEMA_INCOMPATIBLE' ||
          err.isSchemaError)
      ) {
        throw err; // Fail-closed: nunca tenta fallback em caso de conflito ou schema incompatível
      }
      lastError = err;
      console.error('[Supabase] Falha ao salvar no PostgreSQL:', err.message);
    }
  }

  // 2. Fallback REST exclusivo com SUPABASE_SERVICE_ROLE_KEY e controle estrito de versão (OCC)
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data: updatedRows, error: updateErr } = await client
        .from('system_store')
        .update({
          data,
          version: targetVersion,
          updated_at: new Date().toISOString()
        })
        .eq('key', 'main_database')
        .eq('version', currentExp)
        .select('version');

      if (updateErr) {
        if (isVersionSchemaError(updateErr)) {
          throw createOccSchemaError(
            `INFRAESTRUTURA_OCC_INCOMPATIVEL: Coluna "version" ausente/incompatível no UPDATE via REST (${updateErr.message}). Nenhuma alteração foi salva.`
          );
        }
        lastError = new Error(updateErr.message);
        console.error('[Supabase] Falha no UPDATE condicional via REST:', updateErr.message);
      } else if (Array.isArray(updatedRows) && updatedRows.length > 0) {
        return {
          success: true,
          version: Number(updatedRows[0].version || targetVersion)
        };
      } else {
        // 0 linhas atualizadas: verifica se já existe registro com versão divergente/nula (conflito/schema)
        const { data: existingRow, error: checkErr } = await client
          .from('system_store')
          .select('version')
          .eq('key', 'main_database')
          .maybeSingle();

        if (checkErr) {
          if (isVersionSchemaError(checkErr)) {
            throw createOccSchemaError(
              `INFRAESTRUTURA_OCC_INCOMPATIVEL: Falha ao validar coluna "version" via REST (${checkErr.message}).`
            );
          }
          lastError = new Error(checkErr.message);
          console.error('[Supabase] Falha ao verificar versão via REST:', checkErr.message);
        } else if (existingRow) {
          if (
            existingRow.version === null ||
            existingRow.version === undefined ||
            !Number.isFinite(Number(existingRow.version))
          ) {
            throw createOccSchemaError(
              'INFRAESTRUTURA_OCC_INCOMPATIVEL: Registro "main_database" via REST possui coluna "version" nula ou inválida.'
            );
          }
          const actualVersion = Number(existingRow.version);
          const conflictErr = new Error(
            `CONFLITO_CONCORRENCIA: Os dados foram alterados por outra requisição simultânea no fallback REST (versão esperada: ${currentExp}, versão atual no banco: ${actualVersion}).`
          );
          conflictErr.code = 'OCC_CONFLICT';
          conflictErr.currentDbVersion = actualVersion;
          throw conflictErr;
        } else {
          // Registro ainda não existe: tenta INSERT atômico com version = 1 (PK impede corrida de criação)
          const { data: insertedRow, error: insertErr } = await client
            .from('system_store')
            .insert({
              key: 'main_database',
              data,
              version: 1,
              updated_at: new Date().toISOString()
            })
            .select('version')
            .single();

          if (!insertErr) {
            return {
              success: true,
              version: Number((insertedRow && insertedRow.version) || 1)
            };
          }

          if (isVersionSchemaError(insertErr)) {
            throw createOccSchemaError(
              `INFRAESTRUTURA_OCC_INCOMPATIVEL: Não foi possível inserir com coluna "version" via REST (${insertErr.message}).`
            );
          }
          if (insertErr.code === '23505' || /duplicate/i.test(insertErr.message || '')) {
            const conflictErr = new Error(
              'CONFLITO_CONCORRENCIA: Registro criado simultaneamente por outra requisição.'
            );
            conflictErr.code = 'OCC_CONFLICT';
            throw conflictErr;
          }
          lastError = new Error(insertErr.message);
          console.error('[Supabase] Falha no INSERT inicial via REST:', insertErr.message);
        }
      }
    } catch (err) {
      if (
        err &&
        (err.code === 'OCC_CONFLICT' ||
          err.code === 'OCC_SCHEMA_INCOMPATIBLE' ||
          err.isSchemaError)
      ) {
        throw err;
      }
      lastError = err;
      console.error('[Supabase] Erro na requisição REST com OCC:', err.message);
    }
  }

  const persistErr = new Error(
    `Falha na persistência no banco Supabase: ${lastError ? lastError.message : 'Sem conexão configurada'}`
  );
  persistErr.code = (lastError && lastError.code) || 'SUPABASE_PERSISTENCE_FAILED';
  persistErr.statusCode = 503;
  throw persistErr;
}

module.exports = {
  DEFAULT_CA_CERT_PATH,
  resolvePgCaCertificatePath,
  buildPgSslConfig,
  isSupabaseConfigured,
  initSupabase,
  saveToSupabase,
  getCloudVersion,
  getPgPool,
  getSupabaseClient,
  getSupabaseUrl,
  getSupabaseKey,
  isVersionSchemaError,
  createOccSchemaError
};
