const fs = require('fs');
const os = require('os');
const path = require('path');
const { getDatabase, runDatabaseTransaction, invalidateDatabaseCache } = require('./db');

let isBackupRestoreInProgress = false;

function ensureDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}`;
}

function getTodayDateString(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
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
  const fallbackDefaultDir =
    process.platform === 'win32'
      ? path.join(process.env.USERPROFILE || 'C:\\', 'PowerTech_Backups')
      : path.join(process.env.HOME || '/var/backups', 'powertech_backups');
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

// Executa um backup dos dados respeitando fila transacional para evitar leitura parcial e conflito OCC ao registrar histórico
async function executeBackup(type = 'manual', customDestination = null) {
  const explicitBackupDir =
    typeof process.env.BACKUP_DIR === 'string' ? process.env.BACKUP_DIR.trim() : '';
  if (
    explicitBackupDir &&
    customDestination &&
    typeof customDestination === 'string' &&
    customDestination.trim() &&
    !isPathWithinDirectory(customDestination.trim(), explicitBackupDir)
  ) {
    return {
      success: false,
      statusCode: 403,
      code: 'BACKUP_DESTINATION_LOCKED',
      error:
        'Destino customizado recusado: os backups estão bloqueados exclusivamente para o diretório BACKUP_DIR configurado.'
    };
  }

  return runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
    const db = txGetDb();
    const expectedVersion = txGetVersion();
    const settings = db.backupSettings || {};
    const destinationDir = resolveBackupDirectory(settings, customDestination);

    try {
      ensureDirectory(destinationDir);

      const timestamp = formatTimestamp();
      const fileName = `Backup_PowerTech_${timestamp}_${type}.json`;
      const targetFilePath = path.join(destinationDir, fileName);

      // Grava cópia física do snapshot consistente obtido dentro da transação
      const currentData = JSON.stringify(db, null, 2);
      fs.writeFileSync(targetFilePath, currentData, 'utf-8');

      const stats = fs.statSync(targetFilePath);

      const historyItem = {
        id: `bkp-${Date.now()}`,
        fileName,
        filePath: targetFilePath,
        fileSizeBytes: stats.size,
        createdAt: new Date().toISOString(),
        type,
        status: 'sucesso'
      };

      const nextHistory = [historyItem, ...(Array.isArray(db.backupHistory) ? db.backupHistory : [])].slice(0, 50);
      cleanupOldBackups(destinationDir, settings.retainDays || 30);

      const nextDb = {
        ...db,
        backupHistory: nextHistory,
        backupSettings: {
          ...settings,
          lastBackupAt: new Date().toISOString(),
          lastBackupStatus: 'sucesso',
          lastBackupMessage: `Backup ${type} realizado com sucesso (${(stats.size / 1024).toFixed(1)} KB)`
        }
      };

      await txSaveDb(nextDb, expectedVersion);

      return {
        success: true,
        fileName,
        filePath: targetFilePath,
        size: stats.size,
        message: 'Backup concluído com sucesso.'
      };
    } catch (error) {
      console.error('Falha ao executar backup:', error);

      if (error && (error.code === 'OCC_CONFLICT' || (error.message && error.message.includes('CONFLITO_CONCORRENCIA')))) {
        invalidateDatabaseCache();
        return {
          success: false,
          statusCode: 409,
          code: 'OCC_CONFLICT',
          error: 'Conflito de concorrência ao registrar o backup. Tente novamente.'
        };
      }

      try {
        const nextDbErr = {
          ...db,
          backupSettings: {
            ...settings,
            lastBackupAt: new Date().toISOString(),
            lastBackupStatus: 'erro',
            lastBackupMessage: `Erro ao gerar backup: ${error.message}`
          }
        };
        await txSaveDb(nextDbErr, expectedVersion);
      } catch {}

      return {
        success: false,
        statusCode: error?.statusCode || 500,
        code: error?.code,
        error: error.message
      };
    }
  });
}

// Limpa backups com mais de X dias
function cleanupOldBackups(dirPath, retainDays = 30) {
  try {
    if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath)) return;
    const files = fs.readdirSync(dirPath);
    const now = Date.now();
    const maxAgeMs = retainDays * 24 * 60 * 60 * 1000;

    files.forEach((file) => {
      if ((file.startsWith('Backup_PowerTech_') || file.startsWith('Backup_InfoTech_')) && file.endsWith('.json')) {
        const fullPath = path.join(dirPath, file);
        try {
          const stats = fs.statSync(fullPath);
          if (now - stats.mtimeMs > maxAgeMs) {
            fs.unlinkSync(fullPath);
            console.log(`Backup antigo removido pela retenção: ${file}`);
          }
        } catch (e) {
          // ignore
        }
      }
    });
  } catch (err) {
    console.warn('Aviso ao limpar backups antigos:', err.message);
  }
}

// Verifica se já realizou o backup do dia hoje
async function checkDailyBackup() {
  const db = getDatabase();
  const settings = db.backupSettings || {};

  if (!settings.autoDailyBackup) {
    return;
  }

  const today = getTodayDateString();
  const lastBackupDate = settings.lastBackupAt ? settings.lastBackupAt.substring(0, 10) : '';

  // Se o último backup não foi hoje, executa o backup automático do dia
  if (lastBackupDate !== today) {
    console.log(`[Backup Diário] Iniciando backup automático para o dia ${today}...`);
    const result = await executeBackup('automatico');
    if (result.success) {
      console.log(`[Backup Diário] Concluído: ${result.fileName}`);
    } else {
      console.error(`[Backup Diário] Erro: ${result.error}`);
    }
  }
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
    'deletedWorkOrdersHistory'
  ];
  for (const col of arrayCollections) {
    if (!Array.isArray(data[col])) {
      data[col] = [];
    }
  }
  return data;
}

// Restaura um arquivo de backup com bloqueio de concorrência, cópia preventiva e OCC obrigatório
async function restoreBackup(backupFilePath) {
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
    if (!backupFilePath || !fs.existsSync(backupFilePath)) {
      return {
        success: false,
        statusCode: 404,
        code: 'BACKUP_FILE_NOT_FOUND',
        error: 'Arquivo de backup não encontrado no caminho especificado.'
      };
    }

    const content = fs.readFileSync(backupFilePath, 'utf-8');
    const parsedData = JSON.parse(content);

    // Validação estrutural estrita antes de adquirir escrita
    if (
      !parsedData ||
      typeof parsedData !== 'object' ||
      !parsedData.storeSettings ||
      !Array.isArray(parsedData.products) ||
      !Array.isArray(parsedData.workOrders)
    ) {
      return {
        success: false,
        statusCode: 400,
        code: 'INVALID_BACKUP_FILE',
        error: 'O arquivo selecionado não é um backup válido do Power Tech.'
      };
    }

    const normalizedData = normalizeRestoredBackupData(parsedData);

    return await runDatabaseTransaction(async ({ getDatabase: txGetDb, getCurrentDbVersion: txGetVersion, saveDatabase: txSaveDb }) => {
      const freshDb = txGetDb();
      const expectedVersion = txGetVersion();

      // Cópia preventiva gerada a partir do estado fresco dentro da transação antes de sobrescrever
      const safetyDir = resolveBackupDirectory(freshDb.backupSettings);
      const safetyCopy = path.join(safetyDir, `PreRestore_Seguranca_${formatTimestamp()}.json`);
      ensureDirectory(path.dirname(safetyCopy));
      fs.writeFileSync(safetyCopy, JSON.stringify(freshDb, null, 2), 'utf-8');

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
            error:
              'Conflito de concorrência detectado durante a restauração: outra operação alterou o banco simultaneamente. A restauração foi cancelada e o estado atual foi preservado.'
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
        message: 'Sistema restaurado com sucesso! Cópia preventiva gerada antes da restauração.'
      };
    });
  } catch (error) {
    console.error('Erro na restauração de backup:', error);
    return {
      success: false,
      statusCode: error?.statusCode || 500,
      code: error?.code || 'BACKUP_RESTORE_FAILED',
      error: error.message
    };
  } finally {
    isBackupRestoreInProgress = false;
  }
}

// Lista os arquivos físicos presentes na pasta de backup
function listPhysicalBackups(directoryPath) {
  try {
    if (!directoryPath || typeof directoryPath !== 'string' || !fs.existsSync(directoryPath)) return [];
    const files = fs.readdirSync(directoryPath);
    return files
      .filter(f => (f.startsWith('Backup_PowerTech_') || f.startsWith('Backup_InfoTech_')) && f.endsWith('.json'))
      .map(fileName => {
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
  } catch (error) {
    return [];
  }
}

module.exports = {
  resolveCanonicalPath,
  isPathWithinDirectory,
  resolveBackupDirectory,
  resolveDocumentsDirectory,
  executeBackup,
  checkDailyBackup,
  restoreBackup,
  listPhysicalBackups,
  formatTimestamp
};
