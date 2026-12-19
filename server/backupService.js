const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');
const {
  getDatabase,
  ensureDatabaseLoaded,
  runDatabaseTransaction,
  invalidateDatabaseCache,
  DATA_DIR
} = require('./db');
const { isSupabaseConfigured, getSupabaseClient } = require('./supabaseService');
const { getPhotosBucketName } = require('./photoStorageService');
const { getPrimaryReceiptsBucket } = require('./receiptStorageService');
const {
  REDACTED_TOKEN,
  hasMasterEncryptionKeyConfigured,
  computeSha256,
  sanitizeDatabaseForBackup,
  encryptBackupPayload,
  decryptBackupPayload,
  parseEnvelope
} = require('./backupCryptoService');
const {
  getR2Config,
  replicateBackupToR2,
  cleanupOldR2Snapshots
} = require('./r2BackupService');

let isBackupRestoreInProgress = false;
let isBackupExecutionInProgress = false;

const APP_VERSION = (() => {
  try {
    return require('../package.json').version || '1.0.0';
  } catch {
    return '1.0.0';
  }
})();

const CRON_SCHEDULE_UTC = '0 22 * * *';
const CRON_SCHEDULE_LOCAL_LABEL = '19:00 (Brasília / 22:00 UTC)';
const MAX_ZIP_EMBEDDED_MEDIA_BYTES = 20 * 1024 * 1024;
const SNAPSHOT_LIST_CACHE_TTL_MS = 10000;
let cachedBucketHealth = null;
let cachedBucketHealthAt = 0;

function getBackupsBucketName() {
  const configured = typeof process.env.SUPABASE_BACKUPS_BUCKET === 'string'
    ? process.env.SUPABASE_BACKUPS_BUCKET.trim()
    : '';
  return configured || 'system-backups';
}

function getBackupTimeouts() {
  return {
    mediaSyncMs: process.env.VERCEL ? 4500 : 15000,
    r2ReplicationMs: process.env.VERCEL ? 3500 : 15000
  };
}

function isProductionSupabaseTarget() {
  const url = typeof process.env.SUPABASE_URL === 'string' ? process.env.SUPABASE_URL : '';
  return url.includes('idepwxxpnqrnwavovnsb');
}

function isBackupRestoreAllowed() {
  if (isProductionSupabaseTarget() && process.env.ALLOW_BACKUP_RESTORE !== 'true') {
    return false;
  }
  return true;
}

function ensureDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}_${pad(date.getUTCHours())}-${pad(date.getUTCMinutes())}-${pad(date.getUTCSeconds())}`;
}

function getTodayUtcDateString(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function getNextCronRunIso(now = new Date()) {
  const candidate = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    22,
    0,
    0,
    0
  ));
  if (candidate.getTime() <= now.getTime()) {
    candidate.setUTCDate(candidate.getUTCDate() + 1);
  }
  return candidate.toISOString();
}

function resolveCanonicalPath(targetPath) {
  const absolute = path.resolve(targetPath);
  const trailingSegments = [];
  let cursor = absolute;

  while (true) {
    if (fs.existsSync(cursor)) {
      const realBase =
        typeof fs.realpathSync.native === 'function'
          ? fs.realpathSync.native(cursor)
          : fs.realpathSync(cursor);
      return trailingSegments.length
        ? path.join(realBase, ...trailingSegments.reverse())
        : realBase;
    }
    const parent = path.dirname(cursor);
    if (!parent || parent === cursor) {
      return absolute;
    }
    trailingSegments.push(path.basename(cursor));
    cursor = parent;
  }
}

function isPathWithinDirectory(candidatePath, baseDirectory) {
  const canonCandidate = resolveCanonicalPath(candidatePath);
  const canonBase = resolveCanonicalPath(baseDirectory);
  if (process.platform === 'win32') {
    const c = canonCandidate.toLowerCase();
    const b = canonBase.toLowerCase();
    return c === b || c.startsWith(b + path.sep);
  }
  return canonCandidate === canonBase || canonCandidate.startsWith(canonBase + path.sep);
}

function resolveBackupDirectory(settings = {}, customDestination = null) {
  const explicitBackupDir =
    typeof process.env.BACKUP_DIR === 'string' ? process.env.BACKUP_DIR.trim() : '';
  if (explicitBackupDir) {
    if (customDestination && typeof customDestination === 'string' && customDestination.trim()) {
      if (isPathWithinDirectory(customDestination.trim(), explicitBackupDir)) {
        return path.resolve(customDestination.trim());
      }
      return explicitBackupDir;
    }
    return explicitBackupDir;
  }
  if (process.env.VERCEL || isSupabaseConfigured()) {
    return path.join(DATA_DIR, 'cloud-backups-cache');
  }
  const fallbackDefaultDir = path.join(DATA_DIR, 'backups');
  return customDestination || settings?.backupDirectory || fallbackDefaultDir;
}

function resolveDocumentsDirectory(store = {}) {
  const explicitDocsDir =
    typeof process.env.DOCUMENTS_DIR === 'string' ? process.env.DOCUMENTS_DIR.trim() : '';
  if (explicitDocsDir) {
    return explicitDocsDir;
  }
  return (store && store.documentsDirectory) || path.join(os.homedir(), 'Documents', 'InfoTech_Documentos');
}

function normalizeRestoredBackupData(rawData) {
  const data = rawData && typeof rawData === 'object' ? { ...rawData } : {};
  const arrayCollections = [
    'customers',
    'products',
    'services',
    'workOrders',
    'sales',
    'quotes',
    'expenses',
    'recurringExpenses',
    'companies',
    'companyPlans',
    'companyContracts',
    'companyEquipments',
    'companyMaintenances',
    'crmOpportunities',
    'receivables',
    'sellers',
    'users',
    'fiscalInvoices',
    'backupHistory',
    'pendingPhotoDeletions',
    'stockMovements',
    'stockOperations',
    'deletedSalesHistory',
    'deletedWorkOrdersHistory',
    'infinitePayImports',
    'infinitePayTransactions'
  ];
  for (const col of arrayCollections) {
    if (!Array.isArray(data[col])) {
      data[col] = [];
    }
  }
  return data;
}

function buildCollectionsSummary(db) {
  const summary = {};
  for (const [key, value] of Object.entries(db || {})) {
    if (Array.isArray(value)) {
      summary[key] = value.length;
    } else if (value && typeof value === 'object') {
      summary[key] = 'object';
    }
  }
  return summary;
}

async function checkBackupsBucketHealth({ forceRefresh = false } = {}) {
  const bucketName = getBackupsBucketName();
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      bucketName,
      bucketExists: false,
      isPrivate: false,
      error: 'Supabase não configurado neste ambiente.'
    };
  }
  if (!forceRefresh && cachedBucketHealth && Date.now() - cachedBucketHealthAt < SNAPSHOT_LIST_CACHE_TTL_MS) {
    return cachedBucketHealth;
  }

  try {
    const sb = getSupabaseClient();
    const { data: buckets, error } = await sb.storage.listBuckets();
    if (error) {
      return { configured: true, bucketName, bucketExists: false, isPrivate: false, error: error.message };
    }
    const found = (buckets || []).find((b) => b.name === bucketName);
    cachedBucketHealth = {
      configured: true,
      bucketName,
      bucketExists: Boolean(found),
      isPrivate: Boolean(found && found.public === false),
      error: found ? null : `Bucket '${bucketName}' não encontrado no Supabase.`
    };
    cachedBucketHealthAt = Date.now();
    return cachedBucketHealth;
  } catch (err) {
    return {
      configured: true,
      bucketName,
      bucketExists: false,
      isPrivate: false,
      error: err?.message || 'Falha ao consultar Supabase Storage.'
    };
  }
}

async function walkSupabaseBucket(sb, bucket, prefix = '') {
  const entries = [];
  let offset = 0;
  while (true) {
    const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 100, offset });
    if (error || !data || data.length === 0) break;
    for (const item of data) {
      const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) {
        const nested = await walkSupabaseBucket(sb, bucket, fullPath);
        entries.push(...nested);
      } else {
        entries.push({
          bucket,
          storagePath: fullPath,
          sizeBytes: Number(item.metadata?.size || 0),
          updatedAt: item.updated_at || item.created_at || null,
          contentType: item.metadata?.mimetype || 'application/octet-stream'
        });
      }
    }
    if (data.length < 100) break;
    offset += 100;
  }
  return entries;
}

function walkLocalDirFiles(baseDir, bucketName, prefix = '') {
  const results = [];
  if (!fs.existsSync(baseDir)) return results;
  const items = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const item of items) {
    const full = path.join(baseDir, item.name);
    const rel = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) {
      results.push(...walkLocalDirFiles(full, bucketName, rel));
    } else if (item.isFile()) {
      const stat = fs.statSync(full);
      results.push({
        bucket: bucketName,
        storagePath: rel.replace(/\\/g, '/'),
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
        contentType: rel.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg',
        localFullPath: full
      });
    }
  }
  return results;
}

async function readCloudJson(sb, bucket, storagePath, fallback = null) {
  try {
    const { data, error } = await sb.storage.from(bucket).download(storagePath);
    if (error || !data) return fallback;
    const text = await data.text();
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

async function mirrorMediaObjects({ timeBudgetMs = 8000 } = {}) {
  const startedAt = Date.now();
  const photosBucket = getPhotosBucketName();
  const receiptsBucket = getPrimaryReceiptsBucket();

  if (!isSupabaseConfigured()) {
    const localPhotos = walkLocalDirFiles(path.join(DATA_DIR, 'uploads', 'photos'), photosBucket);
    const localReceipts = walkLocalDirFiles(path.join(DATA_DIR, 'uploads', 'receipts'), receiptsBucket);
    const inventory = [...localPhotos, ...localReceipts].map((item) => ({
      bucket: item.bucket,
      storagePath: item.storagePath,
      sizeBytes: item.sizeBytes,
      updatedAt: item.updatedAt,
      contentType: item.contentType,
      localFullPath: item.localFullPath
    }));
    const mirrorDir = path.join(resolveBackupDirectory(), 'media-mirror');
    let newMirroredCount = 0;
    const mediaUploadsForR2 = [];

    for (const item of inventory) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const destPath = path.join(mirrorDir, item.bucket, item.storagePath);
      const buffer = fs.readFileSync(item.localFullPath);
      const sha256 = computeSha256(buffer);
      item.sha256 = sha256;
      item.mirrorPath = `media-mirror/${item.bucket}/${item.storagePath}`;
      const needsCopy = !fs.existsSync(destPath) || fs.statSync(destPath).size !== buffer.length;
      if (needsCopy) {
        ensureDirectory(path.dirname(destPath));
        fs.writeFileSync(destPath, buffer);
        newMirroredCount++;
        mediaUploadsForR2.push({ bucket: item.bucket, storagePath: item.storagePath, contentType: item.contentType, buffer });
      }
    }

    return {
      mediaInventory: inventory.map(({ localFullPath, ...clean }) => clean),
      newMirroredCount,
      pendingCount: 0,
      mediaSyncStatus: inventory.length > 0 ? 'complete' : 'none',
      mediaUploadsForR2
    };
  }

  const sb = getSupabaseClient();
  const backupsBucket = getBackupsBucketName();
  const [photoEntries, receiptEntries] = await Promise.all([
    walkSupabaseBucket(sb, photosBucket),
    walkSupabaseBucket(sb, receiptsBucket)
  ]);

  const inventory = [...photoEntries, ...receiptEntries];
  if (inventory.length === 0) {
    return {
      mediaInventory: [],
      newMirroredCount: 0,
      pendingCount: 0,
      mediaSyncStatus: 'none',
      mediaUploadsForR2: []
    };
  }

  const indexPath = 'media-mirror-index.json';
  const mirrorIndex = (await readCloudJson(sb, backupsBucket, indexPath, {})) || {};
  let newMirroredCount = 0;
  let pendingCount = 0;
  const mediaUploadsForR2 = [];
  const nextIndex = { ...mirrorIndex };

  for (const item of inventory) {
    const key = `${item.bucket}/${item.storagePath}`;
    const prev = mirrorIndex[key];
    const unchanged = prev && prev.sizeBytes === item.sizeBytes && (!item.updatedAt || prev.updatedAt === item.updatedAt);
    item.mirrorPath = `media-mirror/${key}`;

    if (unchanged) {
      item.sha256 = prev.sha256;
      continue;
    }

    if (Date.now() - startedAt > timeBudgetMs) {
      pendingCount++;
      continue;
    }

    try {
      const { data: blob, error: dlErr } = await sb.storage.from(item.bucket).download(item.storagePath);
      if (dlErr || !blob) {
        pendingCount++;
        continue;
      }
      const buffer = Buffer.from(await blob.arrayBuffer());
      const sha256 = computeSha256(buffer);
      const { error: upErr } = await sb.storage
        .from(backupsBucket)
        .upload(item.mirrorPath, buffer, { contentType: item.contentType, upsert: true });
      if (upErr) {
        pendingCount++;
        continue;
      }
      item.sha256 = sha256;
      nextIndex[key] = {
        sizeBytes: item.sizeBytes,
        updatedAt: item.updatedAt,
        sha256,
        mirrorPath: item.mirrorPath,
        syncedAt: new Date().toISOString()
      };
      newMirroredCount++;
      mediaUploadsForR2.push({ bucket: item.bucket, storagePath: item.storagePath, contentType: item.contentType, buffer });
    } catch {
      pendingCount++;
    }
  }

  if (newMirroredCount > 0) {
    await sb.storage.from(backupsBucket).upload(
      indexPath,
      Buffer.from(JSON.stringify(nextIndex, null, 2), 'utf8'),
      { contentType: 'application/json', upsert: true }
    );
  }

  return {
    mediaInventory: inventory,
    newMirroredCount,
    pendingCount,
    mediaSyncStatus: pendingCount > 0 ? 'partial' : 'complete',
    mediaUploadsForR2
  };
}

async function cleanupOldCloudBackups({ retainDays = 30, existingHistory = [] }) {
  const safeRetainDays = Math.max(1, Math.min(365, Number(retainDays) || 30));
  const cutoffMs = Date.now() - safeRetainDays * 24 * 60 * 60 * 1000;
  const expiredIds = [];
  const sorted = [...(Array.isArray(existingHistory) ? existingHistory : [])].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  // Sempre preserva ao menos o snapshot válido mais recente
  const newestValid = sorted.find((item) => item.status === 'sucesso');
  for (const item of sorted) {
    if (!item || !item.id) continue;
    if (newestValid && item.id === newestValid.id) continue;
    const ts = new Date(item.createdAt).getTime();
    if (Number.isFinite(ts) && ts < cutoffMs) {
      expiredIds.push(item.id);
    }
  }

  if (expiredIds.length === 0) {
    return { removedSnapshotIds: [], cleanedCount: 0 };
  }

  if (isSupabaseConfigured()) {
    const sb = getSupabaseClient();
    const backupsBucket = getBackupsBucketName();
    for (const id of expiredIds) {
      try {
        await sb.storage.from(backupsBucket).remove([
          `snapshots/${id}/manifest.json`,
          `snapshots/${id}/database.enc`,
          `snapshots/${id}/checksum.sha256`
        ]);
      } catch (err) {
        console.warn(`[CloudBackup] Falha ao remover snapshot expirado ${id}:`, err?.message || err);
      }
    }
    await cleanupOldR2Snapshots(expiredIds);
  } else {
    const offlineDir = resolveBackupDirectory();
    for (const id of expiredIds) {
      const snapDir = path.join(offlineDir, 'snapshots', id);
      if (fs.existsSync(snapDir)) {
        fs.rmSync(snapDir, { recursive: true, force: true });
      }
    }
  }

  return { removedSnapshotIds: expiredIds, cleanedCount: expiredIds.length };
}

async function acquireCronDayLock(dateStr) {
  if (!isSupabaseConfigured()) return { acquired: true };
  const sb = getSupabaseClient();
  const backupsBucket = getBackupsBucketName();
  const lockPath = `locks/cron-${dateStr}.json`;
  const lockPayload = Buffer.from(JSON.stringify({
    date: dateStr,
    startedAt: new Date().toISOString()
  }), 'utf8');

  const { error } = await sb.storage.from(backupsBucket).upload(lockPath, lockPayload, {
    contentType: 'application/json',
    upsert: false
  });
  if (!error) return { acquired: true, lockPath };

  const existing = await readCloudJson(sb, backupsBucket, lockPath);
  if (existing && existing.completedAt) {
    return { acquired: false, reason: 'already_completed', existing };
  }
  const startedMs = existing?.startedAt ? new Date(existing.startedAt).getTime() : 0;
  if (startedMs && Date.now() - startedMs < 180000) {
    return { acquired: false, reason: 'in_progress', existing };
  }
  await sb.storage.from(backupsBucket).upload(lockPath, lockPayload, {
    contentType: 'application/json',
    upsert: true
  });
  return { acquired: true, lockPath };
}

async function completeCronDayLock(lockPath, backupId) {
  if (!lockPath || !isSupabaseConfigured()) return;
  const sb = getSupabaseClient();
  const backupsBucket = getBackupsBucketName();
  await sb.storage.from(backupsBucket).upload(
    lockPath,
    Buffer.from(JSON.stringify({
      backupId,
      completedAt: new Date().toISOString()
    }), 'utf8'),
    { contentType: 'application/json', upsert: true }
  );
}

async function recordBackupHistoryTransactional(historyItem, nextLastMessage, removedIds = []) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
        const freshDb = txGetDb();
        const expectedVersion = txGetVersion();
        const existingHistory = Array.isArray(freshDb.backupHistory) ? freshDb.backupHistory : [];
        const filtered = existingHistory.filter((item) => !removedIds.includes(item.id) && item.id !== historyItem.id);
        const nextHistory = [historyItem, ...filtered].slice(0, 60);

        const nextDb = {
          ...freshDb,
          backupHistory: nextHistory,
          backupSettings: {
            ...(freshDb.backupSettings || {}),
            lastBackupAt: historyItem.createdAt,
            lastBackupStatus: historyItem.status,
            lastBackupMessage: nextLastMessage,
            lastCloudBackupId: historyItem.status === 'sucesso' ? historyItem.id : freshDb.backupSettings?.lastCloudBackupId
          }
        };
        await txSaveDb(nextDb, expectedVersion);
        return nextDb;
      });
    } catch (err) {
      if (err && (err.code === 'OCC_CONFLICT' || String(err.message || '').includes('CONFLITO_CONCORRENCIA'))) {
        invalidateDatabaseCache();
        await ensureDatabaseLoaded();
        continue;
      }
      throw err;
    }
  }
}

/**
 * Executa backup em nuvem (Supabase `system-backups`) ou cache offline em testes/dev sem Supabase,
 * com criptografia AES-256-GCM, checksum SHA-256, manifesto, espelhamento incremental de mídias,
 * proteção de concorrência/duplicidade e replicação opcional Cloudflare R2.
 */
async function executeBackup(type = 'manual', optionsOrDestination = null) {
  if (isBackupRestoreInProgress) {
    return {
      success: false,
      statusCode: 409,
      code: 'BACKUP_RESTORE_IN_PROGRESS',
      error: 'Há uma restauração em andamento. Aguarde a conclusão.'
    };
  }
  if (isBackupExecutionInProgress) {
    return {
      success: false,
      statusCode: 409,
      code: 'BACKUP_IN_PROGRESS',
      error: 'Já existe um backup em execução neste momento. Aguarde a conclusão.'
    };
  }

  const opts = typeof optionsOrDestination === 'object' && optionsOrDestination !== null
    ? optionsOrDestination
    : { customDestination: typeof optionsOrDestination === 'string' ? optionsOrDestination : null };

  const explicitBackupDir =
    typeof process.env.BACKUP_DIR === 'string' ? process.env.BACKUP_DIR.trim() : '';
  if (
    !isSupabaseConfigured() &&
    !process.env.VERCEL &&
    explicitBackupDir &&
    opts.customDestination &&
    !isPathWithinDirectory(opts.customDestination.trim(), explicitBackupDir)
  ) {
    return {
      success: false,
      statusCode: 403,
      code: 'BACKUP_DESTINATION_LOCKED',
      error: 'Destino customizado recusado: os backups estão bloqueados exclusivamente para BACKUP_DIR.'
    };
  }

  isBackupExecutionInProgress = true;
  let cronLockPath = null;
  const now = new Date();
  const createdAt = now.toISOString();
  const todayUtc = getTodayUtcDateString(now);

  try {
    await ensureDatabaseLoaded();
    const snapshotRead = await runDatabaseTransaction(async ({ getDatabase: txGetDb }) => {
      return JSON.parse(JSON.stringify(txGetDb()));
    });

    const settings = snapshotRead.backupSettings || {};
    const existingHistory = Array.isArray(snapshotRead.backupHistory) ? snapshotRead.backupHistory : [];

    // Proteção contra execução duplicada do Cron diário no mesmo dia UTC
    if (type === 'automatico' && !opts.force) {
      const alreadyToday = existingHistory.find(
        (h) => h && h.type === 'automatico' && h.status === 'sucesso' && String(h.createdAt || '').startsWith(todayUtc)
      );
      if (alreadyToday) {
        return {
          success: true,
          skipped: true,
          code: 'CRON_ALREADY_EXECUTED_TODAY',
          backupId: alreadyToday.id,
          message: 'Backup automático diário já foi concluído hoje.'
        };
      }
      const lockRes = await acquireCronDayLock(todayUtc);
      if (!lockRes.acquired) {
        return {
          success: true,
          skipped: true,
          statusCode: lockRes.reason === 'in_progress' ? 409 : 200,
          code: lockRes.reason === 'in_progress' ? 'BACKUP_IN_PROGRESS' : 'CRON_ALREADY_EXECUTED_TODAY',
          message: lockRes.reason === 'in_progress'
            ? 'Execução automática já em andamento em outra instância.'
            : 'Backup automático diário já foi registrado hoje.'
        };
      }
      cronLockPath = lockRes.lockPath || null;
    }

    const backupId = `bkp-${formatTimestamp(now)}-${type}`;
    const zipFileName = `Backup_PowerTech_${formatTimestamp(now)}_${type}.zip`;
    const timeouts = getBackupTimeouts();

    const sanitizedCloudDb = sanitizeDatabaseForBackup(snapshotRead, { mode: 'cloud' });
    const encrypted = encryptBackupPayload(sanitizedCloudDb, { passphrase: opts.passphrase || '' });
    const mirrorResult = await mirrorMediaObjects({ timeBudgetMs: timeouts.mediaSyncMs });

    const r2Initial = getR2Config();
    const manifest = {
      format: 'powertech-backup-manifest-v2',
      backupId,
      fileName: zipFileName,
      appVersion: APP_VERSION,
      createdAt,
      type,
      createdBy: opts.createdBy || (type === 'automatico' ? 'vercel-cron' : 'admin'),
      environment: isProductionSupabaseTarget() ? 'production' : (process.env.POWERTECH_HOMOLOG_MODE === 'true' ? 'homologation' : 'local'),
      encryption: {
        algorithm: 'aes-256-gcm',
        keyMode: encrypted.keyMode
      },
      integrity: {
        plaintextSha256: encrypted.plaintextSha256,
        encryptedSha256: encrypted.encryptedSha256,
        plaintextBytes: encrypted.plaintextBytes,
        encryptedBytes: encrypted.encryptedBytes
      },
      collections: buildCollectionsSummary(sanitizedCloudDb),
      media: {
        totalFiles: mirrorResult.mediaInventory.length,
        newMirroredFiles: mirrorResult.newMirroredCount,
        pendingFiles: mirrorResult.pendingCount,
        syncStatus: mirrorResult.mediaSyncStatus,
        items: mirrorResult.mediaInventory
      },
      storage: {
        supabaseBucket: isSupabaseConfigured() ? getBackupsBucketName() : 'local_cache',
        r2Status: r2Initial.status
      }
    };

    const manifestBuffer = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
    const checksumContent = [
      `plaintext_sha256  ${encrypted.plaintextSha256}  database.json`,
      `encrypted_sha256  ${encrypted.encryptedSha256}  database.enc`,
      `manifest_sha256   ${computeSha256(manifestBuffer)}  manifest.json`
    ].join('\n') + '\n';
    const checksumBuffer = Buffer.from(checksumContent, 'utf8');

    let supabaseStatus = 'nao_configurado';
    let storageTarget = 'local_disk';
    let storagePath = '';
    let r2Result = {
      r2Status: r2Initial.configured ? 'nao_configurado' : 'nao_configurado',
      message: 'Cloudflare R2 não configurado.'
    };

    if (isSupabaseConfigured()) {
      storageTarget = 'supabase_cloud';
      const sb = getSupabaseClient();
      const backupsBucket = getBackupsBucketName();
      const prefix = `snapshots/${backupId}`;
      const [upEnc, upManifest, upSha] = await Promise.all([
        sb.storage.from(backupsBucket).upload(`${prefix}/database.enc`, encrypted.envelopeBuffer, {
          contentType: 'application/json',
          upsert: true
        }),
        sb.storage.from(backupsBucket).upload(`${prefix}/manifest.json`, manifestBuffer, {
          contentType: 'application/json',
          upsert: true
        }),
        sb.storage.from(backupsBucket).upload(`${prefix}/checksum.sha256`, checksumBuffer, {
          contentType: 'text/plain; charset=utf-8',
          upsert: true
        })
      ]);
      const uploadError = upEnc.error || upManifest.error || upSha.error;
      if (uploadError) {
        throw new Error(`Falha ao gravar snapshot no bucket privado ${backupsBucket}: ${uploadError.message}`);
      }
      supabaseStatus = 'sucesso';
      storagePath = `${prefix}/database.enc`;

      r2Result = await replicateBackupToR2({
        backupId,
        manifestBuffer,
        databaseEncBuffer: encrypted.envelopeBuffer,
        checksumBuffer,
        mediaUploads: mirrorResult.mediaUploadsForR2,
        timeBudgetMs: timeouts.r2ReplicationMs
      });
    } else {
      const destDir = resolveBackupDirectory(settings, opts.customDestination);
      const snapDir = path.join(destDir, 'snapshots', backupId);
      ensureDirectory(snapDir);
      fs.writeFileSync(path.join(snapDir, 'database.enc'), encrypted.envelopeBuffer);
      fs.writeFileSync(path.join(snapDir, 'manifest.json'), manifestBuffer);
      fs.writeFileSync(path.join(snapDir, 'checksum.sha256'), checksumBuffer);

      const zip = new JSZip();
      zip.file('manifest.json', manifestBuffer);
      zip.file('database.enc', encrypted.envelopeBuffer);
      zip.file('checksum.sha256', checksumBuffer);
      const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const zipDiskPath = path.join(destDir, zipFileName);
      fs.writeFileSync(zipDiskPath, zipBuffer);
      storagePath = zipDiskPath;
      r2Result = await replicateBackupToR2({
        backupId,
        manifestBuffer,
        databaseEncBuffer: encrypted.envelopeBuffer,
        checksumBuffer,
        mediaUploads: mirrorResult.mediaUploadsForR2,
        timeBudgetMs: timeouts.r2ReplicationMs
      });
    }

    if (cronLockPath) {
      await completeCronDayLock(cronLockPath, backupId);
    }

    const retention = await cleanupOldCloudBackups({
      retainDays: settings.retainDays || 30,
      existingHistory
    });

    const historyItem = {
      id: backupId,
      fileName: zipFileName,
      filePath: storagePath,
      storagePath,
      fileSizeBytes: encrypted.encryptedBytes,
      plaintextBytes: encrypted.plaintextBytes,
      createdAt,
      type,
      status: 'sucesso',
      storageTarget,
      supabaseStatus,
      r2Status: r2Result.r2Status,
      r2Message: r2Result.message,
      localSyncStatus: storageTarget === 'local_disk' ? 'sucesso' : 'pendente',
      checksumSha256: encrypted.plaintextSha256,
      encryptedSha256: encrypted.encryptedSha256,
      encryptionAlgorithm: 'aes-256-gcm',
      appVersion: APP_VERSION,
      collectionsCount: Object.keys(manifest.collections).length,
      mediaTotalFiles: mirrorResult.mediaInventory.length,
      mediaMirroredNewFiles: mirrorResult.newMirroredCount,
      mediaSyncStatus: mirrorResult.mediaSyncStatus
    };

    const msg = isSupabaseConfigured()
      ? `Snapshot ${type} salvo com AES-256-GCM no bucket privado (${(encrypted.encryptedBytes / 1024).toFixed(1)} KB).`
      : `Backup ${type} gerado localmente (${(encrypted.encryptedBytes / 1024).toFixed(1)} KB).`;

    await recordBackupHistoryTransactional(historyItem, msg, retention.removedSnapshotIds);
    cachedBucketHealth = null;

    return {
      success: true,
      backupId,
      fileName: zipFileName,
      filePath: storagePath,
      size: encrypted.encryptedBytes,
      checksumSha256: encrypted.plaintextSha256,
      supabaseStatus,
      r2Status: r2Result.r2Status,
      mediaTotalFiles: mirrorResult.mediaInventory.length,
      mediaMirroredNewFiles: mirrorResult.newMirroredCount,
      mediaSyncStatus: mirrorResult.mediaSyncStatus,
      retentionRemovedCount: retention.cleanedCount,
      historyItem,
      manifest,
      message: msg
    };
  } catch (error) {
    console.error('[Backup] Falha ao executar backup:', error);
    const errItem = {
      id: `bkp-err-${Date.now()}`,
      fileName: `Falha_${formatTimestamp(now)}_${type}`,
      filePath: '',
      fileSizeBytes: 0,
      createdAt,
      type,
      status: 'erro',
      storageTarget: isSupabaseConfigured() ? 'supabase_cloud' : 'local_disk',
      supabaseStatus: isSupabaseConfigured() ? 'erro' : 'nao_configurado',
      r2Status: getR2Config().configured ? 'erro' : 'nao_configurado',
      localSyncStatus: 'nao_sincronizado',
      errorMessage: error?.message || 'Erro desconhecido ao gerar backup.'
    };
    try {
      await recordBackupHistoryTransactional(errItem, `Erro ao gerar backup: ${errItem.errorMessage}`);
    } catch {}

    return {
      success: false,
      statusCode: error?.statusCode || 500,
      code: error?.code || 'BACKUP_EXECUTION_FAILED',
      error: error?.message || 'Falha ao gerar backup.'
    };
  } finally {
    isBackupExecutionInProgress = false;
  }
}

async function loadCloudSnapshotArtifacts(backupId) {
  if (!backupId || typeof backupId !== 'string') {
    const err = new Error('Identificador de snapshot inválido.');
    err.statusCode = 400;
    throw err;
  }
  const safeId = backupId.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!safeId || safeId !== backupId) {
    const err = new Error('Identificador de snapshot contém caracteres inválidos.');
    err.statusCode = 400;
    throw err;
  }

  if (isSupabaseConfigured()) {
    const sb = getSupabaseClient();
    const backupsBucket = getBackupsBucketName();
    const prefix = `snapshots/${safeId}`;
    const [encRes, manRes, shaRes] = await Promise.all([
      sb.storage.from(backupsBucket).download(`${prefix}/database.enc`),
      sb.storage.from(backupsBucket).download(`${prefix}/manifest.json`),
      sb.storage.from(backupsBucket).download(`${prefix}/checksum.sha256`)
    ]);
    if (encRes.error || !encRes.data) {
      const err = new Error('Snapshot não encontrado no bucket de backups na nuvem.');
      err.statusCode = 404;
      err.code = 'SNAPSHOT_NOT_FOUND';
      throw err;
    }
    const encBuffer = Buffer.from(await encRes.data.arrayBuffer());
    const manifest = manRes.data ? JSON.parse(await manRes.data.text()) : null;
    const checksumText = shaRes.data ? await shaRes.data.text() : '';
    return { encBuffer, manifest, checksumText };
  }

  const snapDir = path.join(resolveBackupDirectory(), 'snapshots', safeId);
  if (!fs.existsSync(path.join(snapDir, 'database.enc'))) {
    const err = new Error('Snapshot não encontrado no cache local.');
    err.statusCode = 404;
    err.code = 'SNAPSHOT_NOT_FOUND';
    throw err;
  }
  const encBuffer = fs.readFileSync(path.join(snapDir, 'database.enc'));
  const manifest = fs.existsSync(path.join(snapDir, 'manifest.json'))
    ? JSON.parse(fs.readFileSync(path.join(snapDir, 'manifest.json'), 'utf8'))
    : null;
  const checksumText = fs.existsSync(path.join(snapDir, 'checksum.sha256'))
    ? fs.readFileSync(path.join(snapDir, 'checksum.sha256'), 'utf8')
    : '';
  return { encBuffer, manifest, checksumText };
}

async function fetchMirroredMediaBuffer(item) {
  if (isSupabaseConfigured()) {
    const sb = getSupabaseClient();
    const backupsBucket = getBackupsBucketName();
    if (item.mirrorPath) {
      const { data, error } = await sb.storage.from(backupsBucket).download(item.mirrorPath);
      if (!error && data) return Buffer.from(await data.arrayBuffer());
    }
    const { data, error } = await sb.storage.from(item.bucket).download(item.storagePath);
    if (!error && data) return Buffer.from(await data.arrayBuffer());
    return null;
  }
  const localMirrorPath = path.join(resolveBackupDirectory(), 'media-mirror', item.bucket, item.storagePath);
  if (fs.existsSync(localMirrorPath)) return fs.readFileSync(localMirrorPath);
  return null;
}

/**
 * Gera pacote ZIP portátil (.zip) contendo manifesto, database.enc (com token fiscal redigido e AES-256-GCM),
 * checksum SHA-256 e mídias disponíveis dentro do limite seguro.
 */
async function buildPortableZipExport({ backupId = null, passphrase = '', includeMedia = true } = {}) {
  let plainData;
  let baseManifest = null;
  let zipFileName;

  if (backupId) {
    const { encBuffer, manifest } = await loadCloudSnapshotArtifacts(backupId);
    const decrypted = decryptBackupPayload(encBuffer);
    plainData = decrypted.data;
    baseManifest = manifest;
    zipFileName = manifest?.fileName || `Backup_PowerTech_${backupId}.zip`;
  } else {
    const runRes = await executeBackup('manual');
    if (!runRes.success) {
      const err = new Error(runRes.error || 'Falha ao gerar backup na nuvem antes da exportação.');
      err.statusCode = runRes.statusCode || 500;
      err.code = runRes.code;
      throw err;
    }
    const { encBuffer, manifest } = await loadCloudSnapshotArtifacts(runRes.backupId);
    const decrypted = decryptBackupPayload(encBuffer);
    plainData = decrypted.data;
    baseManifest = manifest;
    zipFileName = runRes.fileName;
    backupId = runRes.backupId;
  }

  // Sanitiza estritamente tokens fiscais e credenciais para exportação portátil
  const exportDb = sanitizeDatabaseForBackup(plainData, { mode: 'export' });
  const exportEnc = encryptBackupPayload(exportDb, { passphrase });

  const mediaItems = Array.isArray(baseManifest?.media?.items) ? baseManifest.media.items : [];
  const embeddedMedia = [];
  const omittedMedia = [];
  let accumulatedMediaBytes = 0;

  const zip = new JSZip();
  if (includeMedia && mediaItems.length > 0) {
    for (const item of mediaItems) {
      const estimated = Number(item.sizeBytes || 0);
      if (accumulatedMediaBytes + estimated > MAX_ZIP_EMBEDDED_MEDIA_BYTES) {
        omittedMedia.push(item);
        continue;
      }
      const buf = await fetchMirroredMediaBuffer(item);
      if (!buf) {
        omittedMedia.push(item);
        continue;
      }
      accumulatedMediaBytes += buf.length;
      const entryPath = `media/${item.bucket}/${item.storagePath}`;
      zip.file(entryPath, buf);
      embeddedMedia.push({ ...item, zipPath: entryPath, sha256: computeSha256(buf) });
    }
  }

  const exportManifest = {
    ...(baseManifest || {}),
    format: 'powertech-backup-manifest-v2',
    backupId,
    fileName: zipFileName,
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    security: {
      encryptionAlgorithm: 'aes-256-gcm',
      keyMode: exportEnc.keyMode,
      fiscalApiTokenRedacted: true,
      envSecretsExcluded: true
    },
    integrity: {
      plaintextSha256: exportEnc.plaintextSha256,
      encryptedSha256: exportEnc.encryptedSha256,
      plaintextBytes: exportEnc.plaintextBytes,
      encryptedBytes: exportEnc.encryptedBytes
    },
    collections: buildCollectionsSummary(exportDb),
    media: {
      totalFiles: mediaItems.length,
      embeddedFiles: embeddedMedia.length,
      omittedFiles: omittedMedia.length,
      embeddedBytes: accumulatedMediaBytes,
      items: embeddedMedia
    }
  };

  const manifestBuffer = Buffer.from(JSON.stringify(exportManifest, null, 2), 'utf8');
  const checksumBuffer = Buffer.from(
    [
      `plaintext_sha256  ${exportEnc.plaintextSha256}  database.json`,
      `encrypted_sha256  ${exportEnc.encryptedSha256}  database.enc`,
      `manifest_sha256   ${computeSha256(manifestBuffer)}  manifest.json`
    ].join('\n') + '\n',
    'utf8'
  );

  zip.file('manifest.json', manifestBuffer);
  zip.file('database.enc', exportEnc.envelopeBuffer);
  zip.file('checksum.sha256', checksumBuffer);

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return {
    backupId,
    fileName: zipFileName,
    zipBuffer,
    manifest: exportManifest,
    checksumSha256: exportEnc.plaintextSha256,
    encryptedSha256: exportEnc.encryptedSha256
  };
}

async function parseUploadedOrLocalBackup({ source = 'upload', backupId = null, fileBuffer = null, backupFilePath = null, passphrase = '' }) {
  if (source === 'cloud' || (!fileBuffer && backupId)) {
    const { encBuffer, manifest, checksumText } = await loadCloudSnapshotArtifacts(backupId);
    if (manifest?.integrity?.encryptedSha256) {
      const actualEncSha = computeSha256(encBuffer);
      if (actualEncSha !== manifest.integrity.encryptedSha256) {
        const err = new Error('Checksum SHA-256 do arquivo criptografado não confere.');
        err.statusCode = 400;
        err.code = 'BACKUP_CHECKSUM_MISMATCH';
        throw err;
      }
    }
    const decrypted = decryptBackupPayload(encBuffer, { passphrase });
    return {
      format: 'cloud_encrypted_v2',
      manifest,
      checksumText,
      data: decrypted.data,
      plaintextSha256: decrypted.plaintextSha256,
      mediaEntries: [],
      keyMode: decrypted.keyMode
    };
  }

  let rawBuffer = fileBuffer;
  if (!rawBuffer && backupFilePath) {
    if (!fs.existsSync(backupFilePath)) {
      const err = new Error('Arquivo de backup não encontrado no caminho especificado.');
      err.statusCode = 404;
      err.code = 'BACKUP_FILE_NOT_FOUND';
      throw err;
    }
    rawBuffer = fs.readFileSync(backupFilePath);
  }

  if (!rawBuffer || !Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
    const err = new Error('Arquivo de backup vazio ou não enviado.');
    err.statusCode = 400;
    err.code = 'INVALID_BACKUP_FILE';
    throw err;
  }

  // Detecta assinatura ZIP ('PK')
  if (rawBuffer.length >= 2 && rawBuffer[0] === 0x50 && rawBuffer[1] === 0x4b) {
    const zip = await JSZip.loadAsync(rawBuffer);
    const encEntry = zip.file('database.enc');
    const manEntry = zip.file('manifest.json');
    const shaEntry = zip.file('checksum.sha256');
    if (!encEntry) {
      const err = new Error('Arquivo ZIP não contém database.enc válido do Power Tech.');
      err.statusCode = 400;
      err.code = 'INVALID_BACKUP_FILE';
      throw err;
    }
    const encBuffer = await encEntry.async('nodebuffer');
    const manifest = manEntry ? JSON.parse(await manEntry.async('text')) : null;
    const checksumText = shaEntry ? await shaEntry.async('text') : '';

    const actualEncSha = computeSha256(encBuffer);
    if (manifest?.integrity?.encryptedSha256 && actualEncSha !== manifest.integrity.encryptedSha256) {
      const err = new Error('Integridade comprometida: checksum SHA-256 do arquivo ZIP não confere.');
      err.statusCode = 400;
      err.code = 'BACKUP_CHECKSUM_MISMATCH';
      throw err;
    }

    const envelope = parseEnvelope(encBuffer);
    if (envelope.keyMode === 'passphrase_pbkdf2' && (!passphrase || !String(passphrase).trim())) {
      const err = new Error('Este backup exige a senha informada na exportação para ser aberto.');
      err.statusCode = 400;
      err.code = 'BACKUP_PASSPHRASE_REQUIRED';
      err.manifest = manifest;
      throw err;
    }

    const decrypted = decryptBackupPayload(encBuffer, { passphrase });
    const mediaEntries = [];
    for (const [entryName, fileObj] of Object.entries(zip.files)) {
      if (!fileObj.dir && entryName.startsWith('media/')) {
        const parts = entryName.slice('media/'.length).split('/');
        if (parts.length >= 2) {
          const bucket = parts[0];
          const storagePath = parts.slice(1).join('/');
          mediaEntries.push({ bucket, storagePath, buffer: await fileObj.async('nodebuffer') });
        }
      }
    }

    return {
      format: 'zip_encrypted_v2',
      manifest,
      checksumText,
      data: decrypted.data,
      plaintextSha256: decrypted.plaintextSha256,
      mediaEntries,
      keyMode: decrypted.keyMode
    };
  }

  // Detecta arquivo .enc isolado ou JSON legado
  const text = rawBuffer.toString('utf8').trim();
  const parsed = JSON.parse(text);
  if (parsed && parsed.format === 'powertech-backup-enc-v2') {
    if (parsed.keyMode === 'passphrase_pbkdf2' && (!passphrase || !String(passphrase).trim())) {
      const err = new Error('Este backup criptografado exige senha de descriptografia.');
      err.statusCode = 400;
      err.code = 'BACKUP_PASSPHRASE_REQUIRED';
      throw err;
    }
    const decrypted = decryptBackupPayload(parsed, { passphrase });
    return {
      format: 'enc_v2',
      manifest: null,
      checksumText: '',
      data: decrypted.data,
      plaintextSha256: decrypted.plaintextSha256,
      mediaEntries: [],
      keyMode: decrypted.keyMode
    };
  }

  return {
    format: 'legacy_json',
    manifest: null,
    checksumText: '',
    data: parsed,
    plaintextSha256: computeSha256(rawBuffer),
    mediaEntries: [],
    keyMode: 'none'
  };
}

function validateBackupStructure(parsedData) {
  if (
    !parsedData ||
    typeof parsedData !== 'object' ||
    !parsedData.storeSettings ||
    !Array.isArray(parsedData.products) ||
    !Array.isArray(parsedData.workOrders)
  ) {
    const err = new Error('O arquivo selecionado não é um backup válido do Power Tech.');
    err.statusCode = 400;
    err.code = 'INVALID_BACKUP_FILE';
    throw err;
  }
  const admins = (Array.isArray(parsedData.users) ? parsedData.users : []).filter(
    (u) => u && u.role === 'admin' && u.active !== false
  );
  if (Array.isArray(parsedData.users) && parsedData.users.length > 0 && admins.length === 0) {
    const err = new Error('Backup recusado: nenhum usuário administrador ativo encontrado no arquivo.');
    err.statusCode = 400;
    err.code = 'INVALID_BACKUP_NO_ADMIN';
    throw err;
  }
}

/**
 * Inspeciona integridade, formato, manifesto e contagens de um backup antes de confirmar restauração.
 */
async function inspectBackupSource(params) {
  try {
    const parsed = await parseUploadedOrLocalBackup(params || {});
    validateBackupStructure(parsed.data);
    const normalized = normalizeRestoredBackupData(parsed.data);
    return {
      valid: true,
      requiresPassphrase: false,
      format: parsed.format,
      keyMode: parsed.keyMode,
      checksumSha256: parsed.plaintextSha256,
      backupId: parsed.manifest?.backupId || null,
      createdAt: parsed.manifest?.createdAt || normalized.backupSettings?.lastBackupAt || null,
      appVersion: parsed.manifest?.appVersion || 'legado',
      environment: parsed.manifest?.environment || 'desconhecido',
      collections: buildCollectionsSummary(normalized),
      mediaTotalFiles: parsed.manifest?.media?.totalFiles ?? parsed.mediaEntries.length
    };
  } catch (err) {
    if (err?.code === 'BACKUP_PASSPHRASE_REQUIRED') {
      return {
        valid: false,
        requiresPassphrase: true,
        code: err.code,
        message: err.message,
        manifest: err.manifest || null
      };
    }
    throw err;
  }
}

async function createPreRestoreSafetySnapshot(freshDb) {
  const ts = formatTimestamp();
  const safetyId = `pre-restore-${ts}`;
  const encrypted = encryptBackupPayload(sanitizeDatabaseForBackup(freshDb, { mode: 'cloud' }));

  if (isSupabaseConfigured()) {
    const sb = getSupabaseClient();
    const backupsBucket = getBackupsBucketName();
    const prefix = `snapshots/${safetyId}`;
    const manifest = {
      format: 'powertech-backup-manifest-v2',
      backupId: safetyId,
      createdAt: new Date().toISOString(),
      type: 'pre_restore',
      integrity: {
        plaintextSha256: encrypted.plaintextSha256,
        encryptedSha256: encrypted.encryptedSha256
      }
    };
    await Promise.all([
      sb.storage.from(backupsBucket).upload(`${prefix}/database.enc`, encrypted.envelopeBuffer, { contentType: 'application/json', upsert: true }),
      sb.storage.from(backupsBucket).upload(`${prefix}/manifest.json`, Buffer.from(JSON.stringify(manifest, null, 2)), { contentType: 'application/json', upsert: true })
    ]);
    return `${prefix}/database.enc`;
  }

  const safetyDir = resolveBackupDirectory(freshDb.backupSettings);
  const safetyCopy = path.join(safetyDir, `PreRestore_Seguranca_${ts}.json`);
  ensureDirectory(path.dirname(safetyCopy));
  fs.writeFileSync(safetyCopy, JSON.stringify(freshDb, null, 2), 'utf-8');
  return safetyCopy;
}

/**
 * Restaura snapshot da nuvem, arquivo ZIP criptografado ou JSON legado com trava de concorrência,
 * cópia preventiva pré-restauração e OCC obrigatório. Bloqueado automaticamente contra banco de produção.
 */
async function restoreBackup(target, options = {}) {
  if (!isBackupRestoreAllowed()) {
    return {
      success: false,
      statusCode: 403,
      code: 'RESTORE_DISABLED_IN_PRODUCTION',
      error: 'A restauração em produção está bloqueada nesta etapa de validação. Utilize o ambiente de homologação.'
    };
  }
  if (isBackupExecutionInProgress) {
    return {
      success: false,
      statusCode: 409,
      code: 'BACKUP_IN_PROGRESS',
      error: 'Há um backup em execução. Aguarde antes de restaurar.'
    };
  }
  if (isBackupRestoreInProgress) {
    return {
      success: false,
      statusCode: 409,
      code: 'BACKUP_RESTORE_IN_PROGRESS',
      error: 'Já existe uma restauração de backup em andamento. Aguarde a conclusão antes de tentar novamente.'
    };
  }

  isBackupRestoreInProgress = true;
  try {
    const reqParams = typeof target === 'string'
      ? { source: 'path', backupFilePath: target, ...options }
      : { ...(target || {}), ...options };

    const parsed = await parseUploadedOrLocalBackup(reqParams);
    validateBackupStructure(parsed.data);
    const normalizedData = normalizeRestoredBackupData(parsed.data);

    const txResult = await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const freshDb = txGetDb();
      const expectedVersion = txGetVersion();
      const safetyCopy = await createPreRestoreSafetySnapshot(freshDb);

      // Preserva token fiscal real se o arquivo exportado estava redigido
      if (
        normalizedData.fiscalConfig &&
        normalizedData.fiscalConfig.apiToken === REDACTED_TOKEN &&
        freshDb.fiscalConfig &&
        typeof freshDb.fiscalConfig.apiToken === 'string'
      ) {
        normalizedData.fiscalConfig = {
          ...normalizedData.fiscalConfig,
          apiToken: freshDb.fiscalConfig.apiToken
        };
      }

      try {
        await txSaveDb(normalizedData, expectedVersion);
      } catch (err) {
        if (err && (err.code === 'OCC_CONFLICT' || (err.message && err.message.includes('CONFLITO_CONCORRENCIA')))) {
          invalidateDatabaseCache();
          return {
            success: false,
            statusCode: 409,
            code: 'OCC_CONFLICT',
            safetyCopy,
            error: 'Conflito de concorrência detectado durante a restauração. O estado atual foi preservado.'
          };
        }
        return {
          success: false,
          statusCode: err?.statusCode || 503,
          code: err?.code || 'PERSISTENCE_FAILED',
          safetyCopy,
          error: `Falha ao persistir restauração do backup: ${err.message}`
        };
      }

      return {
        success: true,
        safetyCopy,
        checksumSha256: parsed.plaintextSha256,
        collections: buildCollectionsSummary(normalizedData),
        message: 'Sistema restaurado com sucesso! Snapshot de segurança gerado antes da restauração.'
      };
    });

    // Restaura arquivos de mídia embutidos quando enviados no ZIP
    let mediaRestoredCount = 0;
    if (txResult.success && Array.isArray(parsed.mediaEntries) && parsed.mediaEntries.length > 0 && isSupabaseConfigured()) {
      const sb = getSupabaseClient();
      for (const entry of parsed.mediaEntries.slice(0, 100)) {
        try {
          const { error } = await sb.storage.from(entry.bucket).upload(entry.storagePath, entry.buffer, { upsert: true });
          if (!error) mediaRestoredCount++;
        } catch {}
      }
    }

    return {
      ...txResult,
      mediaRestoredCount
    };
  } catch (error) {
    console.error('[BackupRestore] Erro na restauração:', error);
    return {
      success: false,
      statusCode: error?.statusCode || 500,
      code: error?.code || 'BACKUP_RESTORE_FAILED',
      error: error?.message || 'Erro ao restaurar backup.'
    };
  } finally {
    isBackupRestoreInProgress = false;
  }
}

async function recordLocalSyncStatus({ backupId, folderName, status = 'sucesso', errorMessage = null, fileName = null, sizeBytes = null }) {
  if (!backupId) {
    const err = new Error('backupId é obrigatório para registrar sincronização local.');
    err.statusCode = 400;
    throw err;
  }
  const syncedAt = new Date().toISOString();
  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const freshDb = txGetDb();
    const expectedVersion = txGetVersion();
    const history = Array.isArray(freshDb.backupHistory) ? freshDb.backupHistory : [];
    const nextHistory = history.map((item) => {
      if (item && item.id === backupId) {
        return {
          ...item,
          localSyncStatus: status,
          localSyncedAt: syncedAt,
          localFolderName: folderName || item.localFolderName || '',
          localSyncError: status === 'erro' ? (errorMessage || 'Falha ao salvar localmente') : undefined
        };
      }
      return item;
    });
    const nextSettings = {
      ...(freshDb.backupSettings || {}),
      lastLocalSyncAt: syncedAt,
      lastLocalSyncStatus: status,
      lastLocalSyncBackupId: status === 'sucesso' ? backupId : freshDb.backupSettings?.lastLocalSyncBackupId,
      lastLocalSyncFolderName: folderName || freshDb.backupSettings?.lastLocalSyncFolderName || '',
      lastLocalSyncFileName: fileName || freshDb.backupSettings?.lastLocalSyncFileName || '',
      lastLocalSyncSizeBytes: Number(sizeBytes || 0) || freshDb.backupSettings?.lastLocalSyncSizeBytes || 0,
      lastLocalSyncMessage: status === 'sucesso'
        ? `Cópia salva em "${folderName || 'pasta local'}"`
        : (errorMessage || 'Falha ao salvar cópia local.')
    };
    const nextDb = {
      ...freshDb,
      backupHistory: nextHistory,
      backupSettings: nextSettings
    };
    await txSaveDb(nextDb, expectedVersion);
    return { history: nextHistory, settings: nextSettings };
  });
}

function listPhysicalBackups(directoryPath) {
  try {
    if (!directoryPath || typeof directoryPath !== 'string' || !fs.existsSync(directoryPath)) return [];
    const files = fs.readdirSync(directoryPath);
    return files
      .filter((f) => (f.startsWith('Backup_PowerTech_') || f.startsWith('Backup_InfoTech_')) && (f.endsWith('.zip') || f.endsWith('.json')))
      .map((fileName) => {
        const fullPath = path.join(directoryPath, fileName);
        const stats = fs.statSync(fullPath);
        return {
          fileName,
          filePath: fullPath,
          size: stats.size,
          mtime: stats.mtime.toISOString(),
          type: fileName.includes('_automatico') ? 'automatico' : 'manual'
        };
      })
      .sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());
  } catch {
    return [];
  }
}

async function getCloudBackupStatusSummary(db) {
  const settings = db?.backupSettings || {};
  const history = Array.isArray(db?.backupHistory) ? db.backupHistory : [];
  const bucketHealth = await checkBackupsBucketHealth();
  const r2Config = getR2Config();
  const encryptionConfigured = hasMasterEncryptionKeyConfigured();
  const cronSecretConfigured = Boolean(typeof process.env.CRON_SECRET === 'string' && process.env.CRON_SECRET.trim().length >= 16);
  const autoDailyEnabled = settings.autoDailyBackup !== false;

  const latestValidCloud = history.find(
    (item) => item && item.status === 'sucesso' && item.supabaseStatus === 'sucesso' && item.checksumSha256
  ) || null;
  const ageMs = latestValidCloud?.createdAt
    ? Date.now() - new Date(latestValidCloud.createdAt).getTime()
    : Infinity;
  const hasRecentValidCloudBackup = Boolean(latestValidCloud && ageMs <= 36 * 60 * 60 * 1000);

  let protectionState = 'desativado';
  let protectionLabel = 'Atenção: Sem backup automático ativo na nuvem';

  if (bucketHealth.bucketExists && bucketHealth.isPrivate && encryptionConfigured && cronSecretConfigured && autoDailyEnabled && hasRecentValidCloudBackup) {
    protectionState = 'protegido';
    protectionLabel = process.env.VERCEL
      ? 'Protegido na nuvem (Cron diário ativo)'
      : 'Homologação protegida na nuvem (Cron pronto para Vercel)';
  } else if (bucketHealth.bucketExists && bucketHealth.isPrivate && hasRecentValidCloudBackup) {
    protectionState = 'parcial';
    protectionLabel = autoDailyEnabled
      ? 'Backup em nuvem ativo com pendências de agendamento'
      : 'Backup manual válido (rotina diária desativada)';
  } else if (bucketHealth.bucketExists) {
    protectionState = 'atencao';
    protectionLabel = 'Atenção: Nenhum backup em nuvem recente encontrado';
  } else if (isSupabaseConfigured()) {
    protectionState = 'erro';
    protectionLabel = bucketHealth.error || 'Bucket de backup indisponível';
  } else {
    protectionState = 'local';
    protectionLabel = 'Modo offline local (Supabase não configurado)';
  }

  return {
    environment: isProductionSupabaseTarget() ? 'production' : (process.env.POWERTECH_HOMOLOG_MODE === 'true' ? 'homologation' : 'local'),
    isServerless: Boolean(process.env.VERCEL),
    restoreAllowed: isBackupRestoreAllowed(),
    protectionState,
    protectionLabel,
    supabase: {
      configured: bucketHealth.configured,
      bucketName: bucketHealth.bucketName,
      bucketReady: bucketHealth.bucketExists,
      isPrivate: bucketHealth.isPrivate,
      error: bucketHealth.error
    },
    cron: {
      enabled: autoDailyEnabled,
      secretConfigured: cronSecretConfigured,
      scheduleUtc: CRON_SCHEDULE_UTC,
      scheduleLabel: CRON_SCHEDULE_LOCAL_LABEL,
      nextScheduledRunAt: autoDailyEnabled ? getNextCronRunIso() : null
    },
    encryption: {
      algorithm: 'AES-256-GCM',
      masterKeyConfigured: encryptionConfigured
    },
    r2: {
      configured: r2Config.configured,
      status: r2Config.status,
      bucket: r2Config.bucket || null
    },
    latestValidCloudBackup: latestValidCloud,
    hasRecentValidCloudBackup,
    inProgress: isBackupExecutionInProgress || isBackupRestoreInProgress
  };
}

async function checkDailyBackup() {
  if (process.env.VERCEL || isSupabaseConfigured()) {
    // Em nuvem/serverless, execução automática ocorre exclusivamente via GET /api/backup/cron
    return null;
  }
  const db = getDatabase();
  const settings = db.backupSettings || {};
  if (!settings.autoDailyBackup) return null;
  const today = getTodayUtcDateString();
  const lastDate = settings.lastBackupAt ? String(settings.lastBackupAt).slice(0, 10) : '';
  if (lastDate !== today) {
    return executeBackup('automatico');
  }
  return null;
}

module.exports = {
  APP_VERSION,
  CRON_SCHEDULE_UTC,
  getBackupsBucketName,
  isBackupRestoreAllowed,
  resolveCanonicalPath,
  isPathWithinDirectory,
  resolveBackupDirectory,
  resolveDocumentsDirectory,
  formatTimestamp,
  normalizeRestoredBackupData,
  executeBackup,
  buildPortableZipExport,
  inspectBackupSource,
  restoreBackup,
  recordLocalSyncStatus,
  listPhysicalBackups,
  getCloudBackupStatusSummary,
  checkBackupsBucketHealth,
  cleanupOldCloudBackups,
  checkDailyBackup
};
