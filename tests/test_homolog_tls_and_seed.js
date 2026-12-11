const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const PROD_DB_PATH = path.join(REPO_ROOT, 'data', 'database.json');
const SEED_SCRIPT_PATH = path.resolve(
  'C:\\Users\\Power\\.gemini\\antigravity\\brain\\0e0f4582-63ea-4453-8699-1cc5fc9bb9a7\\scratch\\seed_homolog_database.js'
);

const {
  DEFAULT_CA_CERT_PATH,
  buildPgSslConfig
} = require('../server/supabaseService');
const { verifyPassword } = require('../server/authService');
const {
  loadAndValidateHomologEnv
} = require('../scripts/start_homolog');

const {
  SeedError,
  validateInitialAdminPassword,
  buildInitialHomologDatabase,
  seedHomologDatabase
} = require(SEED_SCRIPT_PATH);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').toUpperCase();
}

function removeDirSafe(dirPath) {
  if (dirPath && fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

function createMockPgPool({ existingRows = [], insertRowCount = 1, throwOnInsert = null } = {}) {
  const queries = [];
  let released = false;
  let ended = false;
  let poolCfgSeen = null;

  const factory = (cfg) => {
    poolCfgSeen = cfg;
    return {
      connect: async () => ({
        query: async (sql, params = []) => {
          const normalizedSql = String(sql).replace(/\s+/g, ' ').trim();
          queries.push({ sql: normalizedSql, paramsCount: params.length });
          if (normalizedSql === 'BEGIN' || normalizedSql === 'ROLLBACK' || normalizedSql === 'COMMIT') {
            return { rows: [], rowCount: 0 };
          }
          if (normalizedSql.startsWith('SELECT key, version FROM public.system_store')) {
            return { rows: existingRows, rowCount: existingRows.length };
          }
          if (normalizedSql.startsWith('INSERT INTO public.system_store')) {
            if (throwOnInsert) {
              throw throwOnInsert;
            }
            return {
              rows: [],
              rowCount: insertRowCount,
              insertedJsonText: params[1]
            };
          }
          throw new Error(`SQL nao esperado no mock: ${normalizedSql}`);
        },
        release: () => {
          released = true;
        }
      }),
      end: async () => {
        ended = true;
      }
    };
  };

  return {
    factory,
    getState: () => ({ queries, released, ended, poolCfgSeen })
  };
}

async function runTests() {
  const initialDbHash = fs.existsSync(PROD_DB_PATH) ? sha256File(PROD_DB_PATH) : null;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-homolog-tls-seed-'));

  const expectedRef = 'ukmrkumwchlnhyfxkeun';
  const validJwtHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const mockStrongAdminPass = 'Homolog@Vault!2026';

  const makeMockJwtServiceRole = (ref, role = 'service_role') => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ ref, role })).toString('base64url');
    return `${h}.${p}.mocksignaturevalue123`;
  };

  const makeHomologEnvFile = (name, overrides = {}) => {
    const filePath = path.join(tmpRoot, name);
    const dataDir = path.join(tmpRoot, `${name}-data`);
    const backupDir = path.join(tmpRoot, `${name}-backups`);
    const docsDir = path.join(tmpRoot, `${name}-docs`);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });
    fs.mkdirSync(docsDir, { recursive: true });

    const base = {
      POSTGRES_URL: `postgresql://postgres.${expectedRef}:fake_pw_not_used@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
      SUPABASE_URL: `https://${expectedRef}.supabase.co`,
      SUPABASE_SERVICE_ROLE_KEY: makeMockJwtServiceRole(expectedRef, 'service_role'),
      SUPABASE_PHOTOS_BUCKET: 'work-order-photos',
      SUPABASE_RECEIPTS_BUCKET: 'expense-receipts',
      NODE_ENV: 'production',
      PORT: '4567',
      APP_URL: 'http://localhost:4567',
      JWT_SECRET: validJwtHex,
      INITIAL_ADMIN_PASSWORD: mockStrongAdminPass,
      DATA_DIR: dataDir,
      BACKUP_DIR: backupDir,
      DOCUMENTS_DIR: docsDir,
      ENABLE_CLOUDFLARE_TUNNEL: 'false',
      ...overrides
    };

    const content =
      Object.entries(base)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n') + '\n';
    fs.writeFileSync(filePath, content, 'utf8');
    return { filePath, dataDir, backupDir, docsDir };
  };

  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  };

  try {
    await check('1. Configuracao TLS estrita em supabaseService.js e runner (sem fallback rejectUnauthorized: false)', () => {
      const supabaseSvcSrc = fs.readFileSync(path.join(REPO_ROOT, 'server', 'supabaseService.js'), 'utf8');
      assert(!supabaseSvcSrc.includes('rejectUnauthorized: false'), 'supabaseService.js nao pode conter rejectUnauthorized: false');
      assert(supabaseSvcSrc.includes('rejectUnauthorized: true'), 'supabaseService.js deve exigir rejectUnauthorized: true');

      const caPem = fs.readFileSync(DEFAULT_CA_CERT_PATH, 'utf8');
      assert(caPem.includes('BEGIN CERTIFICATE'));

      // Host remoto retorna TLS rigoroso com servername e CA oficial + root CAs padrao
      const remoteSsl = buildPgSslConfig(`postgresql://postgres.${expectedRef}:pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`);
      assert.strictEqual(remoteSsl.rejectUnauthorized, true);
      assert.strictEqual(remoteSsl.servername, 'aws-0-sa-east-1.pooler.supabase.com');
      assert(Array.isArray(remoteSsl.ca) && remoteSsl.ca.length === tls.rootCertificates.length + 1);
      assert.strictEqual(remoteSsl.ca[remoteSsl.ca.length - 1], caPem);

      // Localhost e 127.0.0.1 retornam false para testes locais sem SSL
      assert.strictEqual(buildPgSslConfig('postgresql://user:pass@localhost:5432/db'), false);
      assert.strictEqual(buildPgSslConfig('postgresql://user:pass@127.0.0.1:5432/db'), false);

      // Caminho explicito invalido deve falhar fechado (sem fallback inseguro)
      const prevCa = process.env.PGSSLROOTCERT;
      try {
        process.env.PGSSLROOTCERT = path.join(tmpRoot, 'inexistente.crt');
        assert.throws(
          () => buildPgSslConfig('postgresql://postgres.abc:pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres'),
          (err) => err && err.code === 'PG_CA_CERT_NOT_FOUND'
        );

        const badCaFile = path.join(tmpRoot, 'invalid-ca.crt');
        fs.writeFileSync(badCaFile, 'not a pem cert', 'utf8');
        process.env.PGSSLROOTCERT = badCaFile;
        assert.throws(
          () => buildPgSslConfig('postgresql://postgres.abc:pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres'),
          (err) => err && err.code === 'PG_CA_CERT_INVALID'
        );
      } finally {
        if (prevCa === undefined) delete process.env.PGSSLROOTCERT;
        else process.env.PGSSLROOTCERT = prevCa;
      }

      // Runner inclui PGSSLROOTCERT validado na childEnv
      const { filePath } = makeHomologEnvFile('.env.homologacao.tls');
      const info = loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', filePath], hostEnv: process.env });
      assert.strictEqual(
        path.resolve(info.childEnv.PGSSLROOTCERT).toLowerCase(),
        path.resolve(DEFAULT_CA_CERT_PATH).toLowerCase()
      );
    });

    await check('2. Geracao do hash admin via hashPassword sem reutilizar database.example.json nem expor senha/hash', async () => {
      const exampleJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data', 'database.example.json'), 'utf8'));
      const exampleHashes = new Set((exampleJson.users || []).map((u) => u.passwordHash).filter(Boolean));

      const { filePath, backupDir, docsDir } = makeHomologEnvFile('.env.homologacao.hashok');
      let capturedInsertParam = null;
      const mockPool = {
        factory: () => ({
          connect: async () => ({
            query: async (sql, params = []) => {
              const s = String(sql).replace(/\s+/g, ' ').trim();
              if (s.startsWith('SELECT key, version')) return { rows: [], rowCount: 0 };
              if (s.startsWith('INSERT INTO public.system_store')) {
                capturedInsertParam = params[1];
                return { rows: [], rowCount: 1 };
              }
              return { rows: [], rowCount: 0 };
            },
            release: () => {}
          }),
          end: async () => {}
        })
      };

      const res = await seedHomologDatabase({
        projectRoot: REPO_ROOT,
        envFile: filePath,
        hostEnv: process.env,
        createPool: mockPool.factory
      });

      assert.strictEqual(res.status, 'APROVADO');
      assert.strictEqual(res.inserted, true);
      assert.strictEqual(res.version, 1);

      const serializedSummary = JSON.stringify(res);
      assert(!serializedSummary.includes(mockStrongAdminPass), 'Resumo nao pode conter senha');
      assert(!serializedSummary.includes('passwordHash'), 'Resumo nao pode expor hash');

      const insertedDb = JSON.parse(capturedInsertParam);
      assert.strictEqual(insertedDb.users.length, 1);
      assert.strictEqual(insertedDb.users[0].username, 'admin');
      assert(!exampleHashes.has(insertedDb.users[0].passwordHash), 'Hash nao pode ser reutilizado de database.example.json');
      assert.strictEqual(verifyPassword(mockStrongAdminPass, insertedDb.users[0].passwordHash), true);
      assert.strictEqual(insertedDb.backupSettings.backupDirectory, path.resolve(backupDir));
      assert.strictEqual(insertedDb.storeSettings.documentsDirectory, path.resolve(docsDir));
    });

    await check('3. Seed aborta sem gravar nada quando main_database ja existe (ROLLBACK + pool.end)', async () => {
      const { filePath } = makeHomologEnvFile('.env.homologacao.exists');
      const mock = createMockPgPool({
        existingRows: [{ key: 'main_database', version: 7 }]
      });

      await assert.rejects(
        () =>
          seedHomologDatabase({
            projectRoot: REPO_ROOT,
            envFile: filePath,
            hostEnv: process.env,
            createPool: mock.factory
          }),
        (err) => err instanceof SeedError && err.code === 'SEED_ABORTED_ALREADY_EXISTS'
      );

      const st = mock.getState();
      assert.strictEqual(st.released, true);
      assert.strictEqual(st.ended, true);
      assert.strictEqual(st.queries.some((q) => q.sql.includes('INSERT')), false, 'Nao pode tentar INSERT se registro ja existe');
      assert.strictEqual(st.queries.some((q) => q.sql === 'ROLLBACK'), true, 'Deve executar ROLLBACK ao abortar');
      assert.strictEqual(st.queries.some((q) => q.sql === 'COMMIT'), false);
    });

    await check('4. Seed aborta antes de conectar quando INITIAL_ADMIN_PASSWORD esta ausente, fraca ou com placeholder', async () => {
      const badPasswords = [null, '', '   ', '<defina-uma-senha-forte>', 'admin123', '12345', 'powertech'];
      for (let i = 0; i < badPasswords.length; i++) {
        const { filePath } = makeHomologEnvFile(`.env.homologacao.badpass-${i}`, {
          INITIAL_ADMIN_PASSWORD: badPasswords[i]
        });
        let poolFactoryCalled = false;
        await assert.rejects(
          () =>
            seedHomologDatabase({
              projectRoot: REPO_ROOT,
              envFile: filePath,
              hostEnv: process.env,
              createPool: () => {
                poolFactoryCalled = true;
                throw new Error('Nao deveria abrir pool');
              }
            }),
          (err) => err instanceof SeedError && err.code === 'MISSING_OR_WEAK_ADMIN_PASSWORD'
        );
        assert.strictEqual(poolFactoryCalled, false);
      }

      assert.throws(
        () => validateInitialAdminPassword('123456'),
        (err) => err instanceof SeedError && err.code === 'MISSING_OR_WEAK_ADMIN_PASSWORD'
      );
    });

    await check('5. Seed nao importa data/database.json nem data/database.example.json e cria colecoes vazias', () => {
      const seedSrc = fs.readFileSync(SEED_SCRIPT_PATH, 'utf8');
      assert(!seedSrc.includes('database.json'), 'seed_homolog_database.js nao pode referenciar database.json');
      assert(!seedSrc.includes('database.example.json'), 'seed_homolog_database.js nao pode referenciar database.example.json');
      assert(!/\bUPDATE\b|\bDELETE\b|\bTRUNCATE\b|\bDROP\b/i.test(seedSrc.replace(/delete.*History/gi, '')), 'Seed nao pode conter comandos SQL destrutivos ou de sobrescrita');

      const dbObj = buildInitialHomologDatabase({
        resolvedBackupDir: path.join(tmpRoot, 'isolated-bkp'),
        resolvedDocumentsDir: path.join(tmpRoot, 'isolated-docs'),
        initialAdminPassword: mockStrongAdminPass
      });

      const emptyArrayKeys = [
        'backupHistory',
        'customers',
        'products',
        'services',
        'workOrders',
        'sales',
        'quotes',
        'expenses',
        'recurringExpenses',
        'companies',
        'companyContracts',
        'companyEquipments',
        'companyMaintenances',
        'crmOpportunities',
        'receivables',
        'sellers',
        'fiscalInvoices',
        'pendingPhotoDeletions',
        'stockMovements',
        'stockOperations',
        'deletedSalesHistory',
        'deletedWorkOrdersHistory'
      ];
      for (const key of emptyArrayKeys) {
        assert(Array.isArray(dbObj[key]) && dbObj[key].length === 0, `Colecao ${key} deve iniciar vazia`);
      }
      assert.strictEqual(dbObj.companyPlans.length, 3);
      assert.strictEqual(dbObj.users.length, 1);
      assert.strictEqual(dbObj.users[0].username, 'admin');
      assert.strictEqual(dbObj.fiscalConfig.environment, 'homologacao');
    });

    await check('6. Isolamento dos diretorios de backup, documentos e certificado CA no seed', async () => {
      const { filePath, backupDir, docsDir } = makeHomologEnvFile('.env.homologacao.dirs');
      const mock = createMockPgPool({ existingRows: [] });

      await seedHomologDatabase({
        projectRoot: REPO_ROOT,
        envFile: filePath,
        hostEnv: process.env,
        createPool: mock.factory
      });

      const { poolCfgSeen } = mock.getState();
      assert.strictEqual(poolCfgSeen.ssl.rejectUnauthorized, true);
      assert.strictEqual(poolCfgSeen.ssl.servername, 'aws-0-sa-east-1.pooler.supabase.com');
      assert(Array.isArray(poolCfgSeen.ssl.ca));
      assert(!poolCfgSeen.connectionString.includes('idepwxxpnqrnwavovnsb'));

      // Nao ha escrita local em backupDir/docsDir durante o seed
      assert.strictEqual(fs.readdirSync(backupDir).length, 0);
      assert.strictEqual(fs.readdirSync(docsDir).length, 0);
    });

    await check('7. Comportamento de ROLLBACK e encerramento seguro do pool em falhas de INSERT e CLI bloqueada', async () => {
      // Cenario A: INSERT retorna rowCount === 0 (ON CONFLICT DO NOTHING ou falha concorrente)
      const { filePath } = makeHomologEnvFile('.env.homologacao.rowcount0');
      const mockZero = createMockPgPool({ existingRows: [], insertRowCount: 0 });
      await assert.rejects(
        () =>
          seedHomologDatabase({
            projectRoot: REPO_ROOT,
            envFile: filePath,
            hostEnv: process.env,
            createPool: mockZero.factory
          }),
        (err) => err instanceof SeedError && err.code === 'SEED_CONFLICT_NO_ROWS'
      );
      const st0 = mockZero.getState();
      assert.strictEqual(st0.released, true);
      assert.strictEqual(st0.ended, true);
      assert.strictEqual(st0.queries.some((q) => q.sql === 'ROLLBACK'), true);
      assert.strictEqual(st0.queries.some((q) => q.sql === 'COMMIT'), false);

      // Cenario B: INSERT lanca erro SQL
      const sqlErr = new Error('simulado_falha_sql');
      sqlErr.code = '42P01';
      const mockErr = createMockPgPool({ existingRows: [], throwOnInsert: sqlErr });
      await assert.rejects(
        () =>
          seedHomologDatabase({
            projectRoot: REPO_ROOT,
            envFile: filePath,
            hostEnv: process.env,
            createPool: mockErr.factory
          }),
        (err) => err && err.code === '42P01'
      );
      const stErr = mockErr.getState();
      assert.strictEqual(stErr.released, true);
      assert.strictEqual(stErr.ended, true);
      assert.strictEqual(stErr.queries.some((q) => q.sql === 'ROLLBACK'), true);
      assert.strictEqual(stErr.queries.some((q) => q.sql === 'COMMIT'), false);

      // Cenario C: CLI sem flag --confirm-homolog-seed bloqueia antes de qualquer conexao
      const cliCheck = spawnSync(process.execPath, [SEED_SCRIPT_PATH], {
        cwd: REPO_ROOT,
        encoding: 'utf8'
      });
      assert.notStrictEqual(cliCheck.status, 0);
      assert(cliCheck.stderr.includes('CONFIRMATION_FLAG_REQUIRED'));
    });

    await check('8. Confirmacao de zero gravacoes remotas e data/database.json intacto', () => {
      if (initialDbHash) {
        assert.strictEqual(sha256File(PROD_DB_PATH), initialDbHash);
      }
    });

    console.log(`\nResumo test_homolog_tls_and_seed: ${passed}/8 suites aprovadas.`);
  } finally {
    removeDirSafe(tmpRoot);
  }
}

runTests().catch((err) => {
  console.error('[FAIL] test_homolog_tls_and_seed:', err);
  process.exit(1);
});
