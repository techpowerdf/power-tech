const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'powertech-backup-v2-'));
for (const key of [
  'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_KEY',
  'DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_PRISMA_URL', 'SUPABASE_DB_URL',
  'DIRECT_URL', 'POSTGRES_HOST', 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DATABASE',
  'PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PORT', 'VERCEL', 'VERCEL_ENV',
  'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ENDPOINT'
]) {
  delete process.env[key];
}

process.env.NODE_ENV = 'test';
process.env.DOTENV_CONFIG_PATH = '';
process.env.DATA_DIR = tempDir;
process.env.BACKUP_DIR = path.join(tempDir, 'backups');
process.env.JWT_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.CRON_SECRET = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
process.env.BACKUP_ENCRYPTION_KEY = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
process.env.DISABLE_AUTO_LISTEN = 'true';
process.env.DISABLE_BACKGROUND_JOBS = 'true';

const dbModule = require('../server/db.js');
const authService = require('../server/authService.js');
const backupCrypto = require('../server/backupCryptoService.js');
const r2Backup = require('../server/r2BackupService.js');
const backupService = require('../server/backupService.js');
const app = require('../server/index.js');

function startEphemeralServer(expressApp) {
  return new Promise((resolve) => {
    const server = expressApp.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function apiRequest(port, method, reqPath, { token, headers: extraHeaders, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (payload) headers['Content-Length'] = Buffer.byteLength(payload);

    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, json, buffer: buf });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function seedIsolatedDb() {
  const nowIso = new Date().toISOString();
  const adminPasswordHash = authService.hashPassword('admin123');
  return {
    users: [
      {
        id: 'usr-admin',
        username: 'admin',
        name: 'ADMIN TESTE',
        role: 'admin',
        passwordHash: adminPasswordHash,
        active: true,
        permissions: {
          dashboard: true, workOrders: true, workOrdersDelete: true, pos: true,
          quotes: true, inventory: true, services: true, customers: true,
          companies: true, fiscal: true, backup: true, settings: true
        },
        createdAt: nowIso
      }
    ],
    storeSettings: { storeName: 'Power Tech Homolog', cnpj: '12.345.678/0001-90' },
    fiscalConfig: { apiProvider: 'nuvem_fiscal', apiToken: 'TOKEN_FISCAL_SECRETO_LIVE', environment: 'homologacao' },
    backupSettings: { autoDailyBackup: true, backupTime: '19:00', backupDirectory: '', retainDays: 30 },
    backupHistory: [],
    customers: [{ id: 'cust-1', name: 'Cliente Teste' }],
    products: [{ id: 'prod-1', name: 'SSD 500GB', price: 250, stock: 5 }],
    services: [{ id: 'serv-1', name: 'Formatação', price: 120 }],
    workOrders: [{ id: 'os-1', number: 1, customerName: 'Cliente Teste', status: 'aberta' }],
    sales: [{ id: 'sale-1', number: 1, total: 250 }],
    quotes: [{ id: 'quote-1', number: 1, total: 120 }],
    expenses: [],
    recurringExpenses: [],
    companies: [],
    companyPlans: [],
    companyContracts: [],
    companyEquipments: [],
    companyMaintenances: [],
    crmOpportunities: [],
    receivables: [],
    sellers: [],
    fiscalInvoices: [],
    pendingPhotoDeletions: [],
    stockMovements: [],
    stockOperations: [],
    deletedSalesHistory: [],
    deletedWorkOrdersHistory: [],
    infinitePayImports: [{ id: 'imp-1', totalRecords: 2 }],
    infinitePayTransactions: [{ id: 'ip-tx-1', amountCents: 25000 }, { id: 'ip-tx-2', amountCents: 12000 }]
  };
}

async function run() {
  await dbModule.saveDatabase(seedIsolatedDb());
  // Cria arquivos de mídia fictícios para validar espelhamento e empacotamento em ZIP
  const photoDir = path.join(tempDir, 'uploads', 'photos', 'os-1');
  const receiptDir = path.join(tempDir, 'uploads', 'receipts');
  fs.mkdirSync(photoDir, { recursive: true });
  fs.mkdirSync(receiptDir, { recursive: true });
  fs.writeFileSync(path.join(photoDir, 'foto_entrada.jpg'), Buffer.from('JPEGDATA_OS1'));
  fs.writeFileSync(path.join(receiptDir, 'recibo_despesa.pdf'), Buffer.from('%PDF-1.4 RECIBO'));

  const adminToken = authService.createToken({
    id: 'usr-admin',
    username: 'admin',
    name: 'ADMIN TESTE',
    role: 'admin',
    permissions: dbModule.getDatabase().users[0].permissions
  });

  const { server, port } = await startEphemeralServer(app);
  try {
    // 1. Criptografia AES-256-GCM + SHA-256 + sanitização de segredos
    const encServer = backupCrypto.encryptBackupPayload({ ok: true, fiscalConfig: { apiToken: 'SECRET_1' } });
    const decServer = backupCrypto.decryptBackupPayload(encServer.envelopeBuffer);
    assert.strictEqual(decServer.data.ok, true);
    assert.strictEqual(decServer.plaintextSha256, encServer.plaintextSha256);

    const encPass = backupCrypto.encryptBackupPayload({ secret: 42 }, { passphrase: 'SenhaForteExport!2026' });
    assert.throws(() => backupCrypto.decryptBackupPayload(encPass.envelopeBuffer), (e) => e.code === 'BACKUP_PASSPHRASE_REQUIRED');
    assert.throws(() => backupCrypto.decryptBackupPayload(encPass.envelopeBuffer, { passphrase: 'errada' }), (e) => e.code === 'BACKUP_DECRYPT_FAILED');
    const decPass = backupCrypto.decryptBackupPayload(encPass.envelopeBuffer, { passphrase: 'SenhaForteExport!2026' });
    assert.strictEqual(decPass.data.secret, 42);

    // 2. R2 desativado por padrão (status nao_configurado) e mock funcional com @aws-sdk/client-s3 commands
    assert.strictEqual(r2Backup.getR2Config().status, 'nao_configurado');
    const r2Skipped = await r2Backup.replicateBackupToR2({
      backupId: 'bkp-x',
      manifestBuffer: Buffer.from('{}'),
      databaseEncBuffer: Buffer.from('{}'),
      checksumBuffer: Buffer.from('abc')
    });
    assert.strictEqual(r2Skipped.r2Status, 'nao_configurado');

    const sentKeys = [];
    r2Backup.setR2ClientForTesting({
      send: async (cmd) => {
        const name = cmd.constructor?.name || '';
        if (name === 'HeadObjectCommand') {
          const e = new Error('NotFound');
          e.$metadata = { httpStatusCode: 404 };
          throw e;
        }
        if (name === 'PutObjectCommand') {
          sentKeys.push(cmd.input.Key);
          return {};
        }
        return {};
      }
    });
    const r2Mocked = await r2Backup.replicateBackupToR2({
      backupId: 'bkp-r2-test',
      manifestBuffer: Buffer.from('{}'),
      databaseEncBuffer: Buffer.from('{}'),
      checksumBuffer: Buffer.from('abc'),
      mediaUploads: [{ bucket: 'work-order-photos', storagePath: 'os-1/a.jpg', buffer: Buffer.from('IMG') }]
    });
    assert.strictEqual(r2Mocked.r2Status, 'sucesso');
    assert.ok(sentKeys.includes('snapshots/bkp-r2-test/manifest.json'));
    assert.ok(sentKeys.includes('snapshots/bkp-r2-test/database.enc'));
    assert.ok(sentKeys.includes('media-mirror/work-order-photos/os-1/a.jpg'));
    r2Backup.setR2ClientForTesting(null);

    // 3. Cron Vercel exige CRON_SECRET timing-safe e bloqueia execução duplicada no mesmo dia
    const unauthCron = await apiRequest(port, 'GET', '/api/backup/cron');
    assert.strictEqual(unauthCron.status, 401);

    const wrongCron = await apiRequest(port, 'GET', '/api/backup/cron', {
      headers: { Authorization: 'Bearer wrong-token' }
    });
    assert.strictEqual(wrongCron.status, 401);

    const firstCron = await apiRequest(port, 'GET', '/api/backup/cron', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.strictEqual(firstCron.status, 200);
    assert.strictEqual(firstCron.json.success, true);
    assert.strictEqual(firstCron.json.r2Status, 'nao_configurado');
    assert.strictEqual(firstCron.json.mediaTotalFiles, 2);

    const dupCron = await apiRequest(port, 'GET', '/api/backup/cron', {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
    });
    assert.strictEqual(dupCron.status, 200);
    assert.strictEqual(dupCron.json.skipped, true);
    assert.strictEqual(dupCron.json.code, 'CRON_ALREADY_EXECUTED_TODAY');

    // 4. Bloqueio de execuções simultâneas de backup (409 BACKUP_IN_PROGRESS)
    const [conc1, conc2] = await Promise.all([
      backupService.executeBackup('manual', { force: true }),
      backupService.executeBackup('manual', { force: true })
    ]);
    const runCodes = [conc1.success ? 200 : conc1.statusCode, conc2.success ? 200 : conc2.statusCode].sort((a, b) => a - b);
    assert.deepStrictEqual(runCodes, [200, 409]);

    // 5. Exportação ZIP portátil com senha opcional, manifesto, mídias, redação do token fiscal e hash preservado
    const expRes = await apiRequest(port, 'POST', '/api/backup/export', {
      token: adminToken,
      body: { passphrase: 'ExportPass2026!', includeMedia: true }
    });
    assert.strictEqual(expRes.status, 200);
    const zip = await JSZip.loadAsync(expRes.buffer);
    assert.ok(zip.file('manifest.json'));
    assert.ok(zip.file('database.enc'));
    assert.ok(zip.file('checksum.sha256'));
    assert.ok(zip.file('media/work-order-photos/os-1/foto_entrada.jpg'));
    assert.ok(zip.file('media/expense-receipts/recibo_despesa.pdf'));

    const manifest = JSON.parse(await zip.file('manifest.json').async('text'));
    assert.strictEqual(manifest.security.fiscalApiTokenRedacted, true);
    assert.strictEqual(manifest.collections.infinitePayImports, 1);
    assert.strictEqual(manifest.collections.infinitePayTransactions, 2);

    const encInZip = await zip.file('database.enc').async('nodebuffer');
    const decryptedExport = backupCrypto.decryptBackupPayload(encInZip, { passphrase: 'ExportPass2026!' });
    assert.strictEqual(decryptedExport.data.fiscalConfig.apiToken, backupCrypto.REDACTED_TOKEN);
    assert.ok(decryptedExport.data.users[0].passwordHash.includes(':'));

    // 6. Inspect + Restore de ZIP uploaded: exige passphrase e senha de admin, preserva token fiscal live e dados InfinitePay
    const zipBase64 = expRes.buffer.toString('base64');
    const inspectNeedPass = await apiRequest(port, 'POST', '/api/backup/inspect', {
      token: adminToken,
      body: { source: 'upload', fileBase64: zipBase64, fileName: 'backup.zip' }
    });
    assert.strictEqual(inspectNeedPass.status, 200);
    assert.strictEqual(inspectNeedPass.json.requiresPassphrase, true);

    const inspectOk = await apiRequest(port, 'POST', '/api/backup/inspect', {
      token: adminToken,
      body: { source: 'upload', fileBase64: zipBase64, fileName: 'backup.zip', passphrase: 'ExportPass2026!' }
    });
    assert.strictEqual(inspectOk.status, 200);
    assert.strictEqual(inspectOk.json.valid, true);
    assert.strictEqual(inspectOk.json.collections.infinitePayTransactions, 2);

    // Mutação antes da restauração
    const mutated = JSON.parse(JSON.stringify(dbModule.getDatabase()));
    mutated.customers = [];
    mutated.infinitePayTransactions = [];
    await dbModule.saveDatabase(mutated);
    assert.strictEqual(dbModule.getDatabase().customers.length, 0);

    // Restore sem senha admin falha 403
    const restoreNoPwd = await apiRequest(port, 'POST', '/api/backup/restore', {
      token: adminToken,
      body: { source: 'upload', fileBase64: zipBase64, fileName: 'backup.zip', passphrase: 'ExportPass2026!' }
    });
    assert.strictEqual(restoreNoPwd.status, 403);

    // Restore com senha admin funciona e preserva apiToken live + dados restaurados
    const restoreOk = await apiRequest(port, 'POST', '/api/backup/restore', {
      token: adminToken,
      headers: { 'x-admin-password': encodeURIComponent('admin123') },
      body: { source: 'upload', fileBase64: zipBase64, fileName: 'backup.zip', passphrase: 'ExportPass2026!' }
    });
    assert.strictEqual(restoreOk.status, 200);
    assert.strictEqual(restoreOk.json.success, true);
    const dbAfterRestore = dbModule.getDatabase();
    assert.strictEqual(dbAfterRestore.customers.length, 1);
    assert.strictEqual(dbAfterRestore.infinitePayTransactions.length, 2);
    assert.strictEqual(dbAfterRestore.fiscalConfig.apiToken, 'TOKEN_FISCAL_SECRETO_LIVE');

    // 7. Bloqueio de restauração caso SUPABASE_URL aponte para produção
    process.env.SUPABASE_URL = 'https://idepwxxpnqrnwavovnsb.supabase.co';
    assert.strictEqual(backupService.isBackupRestoreAllowed(), false);
    const blockedProd = await backupService.restoreBackup({ backupId: 'qualquer' });
    assert.strictEqual(blockedProd.statusCode, 403);
    assert.strictEqual(blockedProd.code, 'RESTORE_DISABLED_IN_PRODUCTION');
    delete process.env.SUPABASE_URL;

    // 8. Retenção limpa snapshots expirados preservando o mais recente
    const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000).toISOString();
    const recentDate = new Date().toISOString();
    const oldDir = path.join(process.env.BACKUP_DIR, 'snapshots', 'bkp-old-1');
    const newDir = path.join(process.env.BACKUP_DIR, 'snapshots', 'bkp-new-1');
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(newDir, { recursive: true });
    const ret = await backupService.cleanupOldCloudBackups({
      retainDays: 30,
      existingHistory: [
        { id: 'bkp-old-1', createdAt: oldDate, status: 'sucesso' },
        { id: 'bkp-new-1', createdAt: recentDate, status: 'sucesso' }
      ]
    });
    assert.deepStrictEqual(ret.removedSnapshotIds, ['bkp-old-1']);
    assert.strictEqual(fs.existsSync(oldDir), false);
    assert.strictEqual(fs.existsSync(newDir), true);

    // 9. Registro de sincronização local no histórico
    const latestId = dbModule.getDatabase().backupHistory[0].id;
    const syncRes = await apiRequest(port, 'POST', '/api/backup/local-sync', {
      token: adminToken,
      body: {
        backupId: latestId,
        folderName: 'BACKUP POWER TECH',
        status: 'sucesso',
        fileName: 'Backup_PowerTech.zip',
        sizeBytes: expRes.buffer.length
      }
    });
    assert.strictEqual(syncRes.status, 200);
    const updatedItem = syncRes.json.history.find((h) => h.id === latestId);
    assert.strictEqual(updatedItem.localSyncStatus, 'sucesso');
    assert.strictEqual(updatedItem.localFolderName, 'BACKUP POWER TECH');

    console.log('ALL BACKUP CLOUD V2 TESTS PASSED (9/9 scenarios verified)');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  fs.rmSync(tempDir, { recursive: true, force: true });
  process.exit(1);
});
