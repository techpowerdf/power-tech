const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');
const dotenv = require('dotenv');

const REPO_ROOT = path.resolve(__dirname, '..');
const PROD_DB_PATH = path.join(REPO_ROOT, 'data', 'database.json');

const {
  OS_ALLOWLIST_VARS,
  SENSITIVE_INHERITED_VARS,
  HomologConfigError,
  resolveCanonicalPath,
  resolveHomologEnvPath,
  clearInheritedEnvVars,
  validateHomologEnv,
  buildChildAllowlistEnv,
  loadAndValidateHomologEnv,
  spawnHomologServer,
  attachChildTerminationHandlers
} = require('../scripts/start_homolog');

const {
  buildViteHomologEnv,
  createIsolatedViteEnvDir,
  resolveViteCliPath
} = require('../scripts/start_vite_homolog');

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex').toUpperCase();
}

function removeDirSafe(dirPath) {
  if (dirPath && fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function httpGetRaw(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    req.setTimeout(3000, () => req.destroy(new Error('HTTP timeout')));
  });
}

async function waitForHttpReady(url, { timeoutMs = 15000, proc = null } = {}) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    if (proc && proc.exitCode !== null) {
      throw new Error(`Processo encerrou prematuramente com codigo ${proc.exitCode}`);
    }
    try {
      const res = await httpGetRaw(url);
      if (res.statusCode >= 200 && res.statusCode < 500) {
        return res;
      }
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw lastErr || new Error(`Timeout aguardando ${url}`);
}

function stopChildAndWait(proc, timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!proc || proc.exitCode !== null || proc.killed) {
      return resolve({ exited: true, code: proc?.exitCode ?? 0 });
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          proc.kill('SIGKILL');
        } catch {}
        resolve({ exited: false, timedOut: true });
      }
    }, timeoutMs);

    proc.once('close', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ exited: true, code, signal });
      }
    });

    if (process.platform === 'win32' && proc.pid) {
      try {
        spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 3000
        });
        return;
      } catch {}
    }

    try {
      proc.kill('SIGTERM');
    } catch {
      try {
        proc.kill();
      } catch {}
    }
  });
}

async function runTests() {
  const initialDbHash = fs.existsSync(PROD_DB_PATH) ? sha256File(PROD_DB_PATH) : null;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-homolog-test-'));

  const validJwtHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const homologRef = 'homologtestref1234';
  const prodLikeOtherRef = 'prodotherref99999';

  const makeValidHomologEnvText = (overrides = {}) => {
    const base = {
      POSTGRES_URL: `postgresql://postgres.${homologRef}:fake_homolog_pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
      DATABASE_URL: `postgresql://postgres.${homologRef}:fake_homolog_pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
      SUPABASE_URL: `https://${homologRef}.supabase.co`,
      SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.homolog-anon-mock',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.homolog-service-role-mock-token',
      SUPABASE_PHOTOS_BUCKET: 'homolog-photos-bucket',
      SUPABASE_RECEIPTS_BUCKET: 'homolog-receipts-bucket',
      NODE_ENV: 'production',
      PORT: '4567',
      APP_URL: 'http://localhost:4567',
      JWT_SECRET: validJwtHex,
      DATA_DIR: path.join(tmpRoot, 'data-homolog'),
      BACKUP_DIR: path.join(tmpRoot, 'backups-homolog'),
      DOCUMENTS_DIR: path.join(tmpRoot, 'docs-homolog'),
      ENABLE_CLOUDFLARE_TUNNEL: 'false',
      ...overrides
    };
    return (
      Object.entries(base)
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n') + '\n'
    );
  };

  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  };

  try {
    await check('1. .gitignore protege arquivos env e diretorios de homologacao preservando examples', () => {
      const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
      assert(gitignore.includes('.env.homologacao'));
      assert(gitignore.includes('.env.homologacao.*'));
      assert(gitignore.includes('data-homolog/'));
      assert(gitignore.includes('backups-homolog/'));
      assert(gitignore.includes('!.env.homologacao.example'));

      const ignoredOut = execFileSync(
        'git',
        [
          'check-ignore',
          '.env',
          '.env.homologacao',
          '.env.homologacao.local',
          'data-homolog/database.json',
          'backups-homolog/Backup_PowerTech_test.json'
        ],
        { cwd: REPO_ROOT, encoding: 'utf8' }
      );
      assert(ignoredOut.includes('.env.homologacao'));
      assert(ignoredOut.includes('data-homolog/database.json'));
      assert(ignoredOut.includes('backups-homolog/Backup_PowerTech_test.json'));

      const exampleCheck = spawnSync('git', ['check-ignore', '.env.homologacao.example'], {
        cwd: REPO_ROOT,
        encoding: 'utf8'
      });
      assert.strictEqual(exampleCheck.status, 1, '.env.homologacao.example nao pode ser ignorado');
    });

    await check('2. .env.homologacao.example contem apenas placeholders e sem credenciais reais', () => {
      const examplePath = path.join(REPO_ROOT, '.env.homologacao.example');
      assert(fs.existsSync(examplePath));
      const raw = fs.readFileSync(examplePath, 'utf8');
      const parsed = dotenv.parse(raw);

      assert.strictEqual(parsed.DATA_DIR, './data-homolog');
      assert.strictEqual(parsed.BACKUP_DIR, './backups-homolog');
      assert.strictEqual(parsed.DOCUMENTS_DIR, './data-homolog/documentos');
      assert.strictEqual(parsed.ENABLE_CLOUDFLARE_TUNNEL, 'false');
      assert.strictEqual(parsed.SUPABASE_PHOTOS_BUCKET, 'work-order-photos');
      assert.strictEqual(parsed.SUPABASE_RECEIPTS_BUCKET, 'expense-receipts');

      assert(!raw.includes('idepwxxpnqrnwavovnsb'));
      assert(!/eyJ[A-Za-z0-9_-]{15,}/.test(raw));
      assert(!/sb_secret_[A-Za-z0-9_-]+/.test(raw));

      assert.throws(
        () => resolveHomologEnvPath({ projectRoot: REPO_ROOT, env: { DOTENV_CONFIG_PATH: '.env.homologacao.example' } }),
        (err) => err instanceof HomologConfigError && err.code === 'FORBIDDEN_ENV_FILE'
      );

      assert.throws(
        () =>
          validateHomologEnv(
            {
              ...parsed,
              DATA_DIR: path.join(tmpRoot, 'ex-data'),
              BACKUP_DIR: path.join(tmpRoot, 'ex-bkp')
            },
            { projectRoot: REPO_ROOT }
          ),
        (err) => err instanceof HomologConfigError && err.code === 'MISSING_OR_PLACEHOLDER_POSTGRES_URL'
      );
    });

    await check('3. supabase/schema.sql e idempotente, seguro e sem politicas RLS abertas', () => {
      const schemaSql = fs.readFileSync(path.join(REPO_ROOT, 'supabase', 'schema.sql'), 'utf8');
      assert(!/USING\s*\(\s*true\s*\)/i.test(schemaSql));
      assert(!/WITH\s+CHECK\s*\(\s*true\s*\)/i.test(schemaSql));
      assert(!/DROP\s+TABLE/i.test(schemaSql));
      assert(!/TRUNCATE\s+/i.test(schemaSql));
      assert(!/DELETE\s+FROM/i.test(schemaSql));

      assert(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.system_store/i.test(schemaSql));
      assert(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+version\s+BIGINT\s+NOT\s+NULL\s+DEFAULT\s+1/i.test(schemaSql));
      assert(/ALTER\s+TABLE\s+public\.system_store\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i.test(schemaSql));
      assert(/DROP\s+POLICY\s+IF\s+EXISTS\s+"Permitir acesso completo para aplicacao"\s+ON\s+public\.system_store/i.test(schemaSql));
      assert(/CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_system_store_updated_at/i.test(schemaSql));
    });

    await check('4. Bloqueio de JWT_SECRET fraco em qualquer modo (inclusive NODE_ENV=development) e segredos legados', () => {
      for (const mode of ['development', 'production', 'test', '']) {
        const weakFile = path.join(tmpRoot, `.env.homologacao.weakjwt-${mode || 'empty'}`);
        fs.writeFileSync(
          weakFile,
          makeValidHomologEnvText({
            NODE_ENV: mode,
            JWT_SECRET: 'strong-looking-string-with-over-32-chars-not-64-hex'
          }),
          'utf8'
        );
        assert.throws(
          () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', weakFile], targetEnv: {} }),
          (err) => err instanceof HomologConfigError && err.code === 'INVALID_JWT_SECRET'
        );
      }

      const legacySecrets = [
        'powertech-secret-production-key-change-in-env-file',
        'powertech-dev-only-local-secret-do-not-use-in-production',
        'powertech-dev-fallback-secret-key-local'
      ];
      for (let i = 0; i < legacySecrets.length; i++) {
        const legacyFile = path.join(tmpRoot, `.env.homologacao.legacy-${i}`);
        fs.writeFileSync(
          legacyFile,
          makeValidHomologEnvText({ NODE_ENV: 'development', JWT_SECRET: legacySecrets[i] }),
          'utf8'
        );
        assert.throws(
          () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', legacyFile], targetEnv: {} }),
          (err) => err instanceof HomologConfigError && err.code === 'INVALID_JWT_SECRET'
        );
      }

      // JWT 64-hex deve ser aceito tambem com NODE_ENV=development
      const validDevFile = path.join(tmpRoot, '.env.homologacao.validdev');
      fs.writeFileSync(validDevFile, makeValidHomologEnvText({ NODE_ENV: 'development' }), 'utf8');
      const loadedDev = loadAndValidateHomologEnv({
        projectRoot: REPO_ROOT,
        argv: ['--env-file', validDevFile],
        targetEnv: {}
      });
      assert.strictEqual(loadedDev.nodeEnv, 'development');
      assert.strictEqual(loadedDev.childEnv.JWT_SECRET, validJwtHex);
    });

    await check('5. Bloqueio de URLs de projetos diferentes ou nao verificaveis em POSTGRES/DATABASE/PRISMA/SUPABASE_DB_URL', () => {
      // Mismatch explicito em POSTGRES_URL e aliases
      for (const key of ['POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_PRISMA_URL', 'SUPABASE_DB_URL']) {
        const mismatchFile = path.join(tmpRoot, `.env.homologacao.mismatch-${key}`);
        fs.writeFileSync(
          mismatchFile,
          makeValidHomologEnvText({
            [key]: `postgresql://postgres.${prodLikeOtherRef}:pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`
          }),
          'utf8'
        );
        assert.throws(
          () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', mismatchFile], targetEnv: {} }),
          (err) =>
            err instanceof HomologConfigError &&
            (err.code === 'HOMOLOG_PROJECT_MISMATCH' || err.code === 'HOMOLOG_DB_ALIAS_MISMATCH')
        );
      }

      // URL sem projeto identificavel nao pode passar silenciosamente quando SUPABASE_URL usa supabase.co
      const unverifiablePgFile = path.join(tmpRoot, '.env.homologacao.unverifiable-pg');
      fs.writeFileSync(
        unverifiablePgFile,
        makeValidHomologEnvText({
          POSTGRES_URL: 'postgresql://postgres:secret@127.0.0.1:5432/postgres'
        }),
        'utf8'
      );
      assert.throws(
        () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', unverifiablePgFile], targetEnv: {} }),
        (err) => err instanceof HomologConfigError && err.code === 'UNVERIFIABLE_POSTGRES_PROJECT'
      );

      for (const aliasKey of ['DATABASE_URL', 'POSTGRES_PRISMA_URL', 'SUPABASE_DB_URL']) {
        const unverifiableAliasFile = path.join(tmpRoot, `.env.homologacao.unverifiable-${aliasKey}`);
        fs.writeFileSync(
          unverifiableAliasFile,
          makeValidHomologEnvText({
            [aliasKey]: 'postgresql://postgres:secret@custom-host.internal:5432/postgres'
          }),
          'utf8'
        );
        assert.throws(
          () =>
            loadAndValidateHomologEnv({
              projectRoot: REPO_ROOT,
              argv: ['--env-file', unverifiableAliasFile],
              targetEnv: {}
            }),
          (err) => err instanceof HomologConfigError && err.code === 'UNVERIFIABLE_DB_ALIAS_PROJECT'
        );
      }

      // Parametro options=project=<ref> deve ser aceito somente se bater com SUPABASE_URL
      const optionsMatchFile = path.join(tmpRoot, '.env.homologacao.options-match');
      fs.writeFileSync(
        optionsMatchFile,
        makeValidHomologEnvText({
          POSTGRES_URL: `postgresql://postgres:pw@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?options=project%3D${homologRef}`
        }),
        'utf8'
      );
      const okOptions = loadAndValidateHomologEnv({
        projectRoot: REPO_ROOT,
        argv: ['--env-file', optionsMatchFile],
        targetEnv: {}
      });
      assert.strictEqual(okOptions.supabaseProjectRef, homologRef);

      // VITE_SUPABASE_URL divergente deve ser rejeitada
      const viteMismatchFile = path.join(tmpRoot, '.env.homologacao.vitemismatch');
      fs.writeFileSync(
        viteMismatchFile,
        makeValidHomologEnvText({
          VITE_SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`
        }),
        'utf8'
      );
      assert.throws(
        () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', viteMismatchFile], targetEnv: {} }),
        (err) => err instanceof HomologConfigError && err.code === 'HOMOLOG_FRONTEND_URL_MISMATCH'
      );
    });

    await check('6. Bloqueio de diretorios na raiz do projeto, ./data e links simbolicos/junctions', () => {
      // DATA_DIR na raiz do projeto
      const rootDataDirFile = path.join(tmpRoot, '.env.homologacao.rootdatadir');
      fs.writeFileSync(rootDataDirFile, makeValidHomologEnvText({ DATA_DIR: '.' }), 'utf8');
      assert.throws(
        () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', rootDataDirFile], targetEnv: {} }),
        (err) => err instanceof HomologConfigError && err.code === 'DATA_DIR_IS_PROJECT_ROOT'
      );

      // BACKUP_DIR na raiz do projeto
      const rootBackupDirFile = path.join(tmpRoot, '.env.homologacao.rootbkpdir');
      fs.writeFileSync(rootBackupDirFile, makeValidHomologEnvText({ BACKUP_DIR: REPO_ROOT }), 'utf8');
      assert.throws(
        () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', rootBackupDirFile], targetEnv: {} }),
        (err) => err instanceof HomologConfigError && err.code === 'BACKUP_DIR_IS_PROJECT_ROOT'
      );

      // Junction apontando para ./data de producao deve ser resolvida e bloqueada
      const prodDataDir = path.join(REPO_ROOT, 'data');
      const junctionPath = path.join(tmpRoot, 'disguised-data-link');
      let junctionCreated = false;
      try {
        fs.symlinkSync(prodDataDir, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
        junctionCreated = true;
      } catch (linkErr) {
        console.log(`   [INFO] Symlink/junction indisponivel neste host (${linkErr.code}); testando resolveCanonicalPath com caminho real.`);
      }

      if (junctionCreated) {
        assert.strictEqual(
          resolveCanonicalPath(junctionPath).toLowerCase(),
          resolveCanonicalPath(prodDataDir).toLowerCase()
        );
        const junctionEnvFile = path.join(tmpRoot, '.env.homologacao.junction');
        fs.writeFileSync(junctionEnvFile, makeValidHomologEnvText({ DATA_DIR: junctionPath }), 'utf8');
        assert.throws(
          () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', junctionEnvFile], targetEnv: {} }),
          (err) => err instanceof HomologConfigError && err.code === 'DATA_DIR_NOT_ISOLATED'
        );
      }

      // DOCUMENTS_DIR apontando para pasta de documentos de producao deve ser bloqueado
      const prodDocsDir = path.join(os.homedir(), 'Documents', 'InfoTech_Documentos');
      const badDocsFile = path.join(tmpRoot, '.env.homologacao.baddocs');
      fs.writeFileSync(badDocsFile, makeValidHomologEnvText({ DOCUMENTS_DIR: prodDocsDir }), 'utf8');
      assert.throws(
        () => loadAndValidateHomologEnv({ projectRoot: REPO_ROOT, argv: ['--env-file', badDocsFile], targetEnv: {} }),
        (err) => err instanceof HomologConfigError && err.code === 'DOCUMENTS_DIR_NOT_ISOLATED'
      );
    });

    await check('7. Allowlist do processo filho isola variaveis herdadas e protege dotenv de server/index.js e authService.js', () => {
      assert(SENSITIVE_INHERITED_VARS.includes('VITE_SUPABASE_URL'));
      assert(SENSITIVE_INHERITED_VARS.includes('VITE_SUPABASE_ANON_KEY'));
      assert(SENSITIVE_INHERITED_VARS.includes('VITE_API_URL'));
      assert(SENSITIVE_INHERITED_VARS.includes('NODE_ENV'));
      assert(SENSITIVE_INHERITED_VARS.includes('DISABLE_AUTO_LISTEN'));
      assert(SENSITIVE_INHERITED_VARS.includes('DISABLE_BACKGROUND_JOBS'));

      const validHomologFile = path.join(tmpRoot, '.env.homologacao.allowlist');
      fs.writeFileSync(
        validHomologFile,
        makeValidHomologEnvText({
          POSTGRES_PRISMA_URL: null,
          SUPABASE_DB_URL: null,
          VITE_SUPABASE_URL: `https://${homologRef}.supabase.co`,
          VITE_SUPABASE_ANON_KEY: 'homolog-vite-anon-123'
        }),
        'utf8'
      );

      const pollutedParentEnv = {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        USERPROFILE: process.env.USERPROFILE,
        SystemRoot: process.env.SystemRoot,
        ComSpec: process.env.ComSpec,
        POSTGRES_URL: `postgresql://postgres.${prodLikeOtherRef}:leaked@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
        POSTGRES_PRISMA_URL: `postgresql://postgres.${prodLikeOtherRef}:leaked@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
        SUPABASE_DB_URL: `postgresql://postgres.${prodLikeOtherRef}:leaked@db.${prodLikeOtherRef}.supabase.co:5432/postgres`,
        SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: 'leaked_prod_service_role_key',
        VITE_SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`,
        VITE_SUPABASE_ANON_KEY: 'leaked_prod_vite_anon_key',
        VITE_API_URL: 'https://prod.example.com',
        JWT_SECRET: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
        DATA_DIR: path.join(REPO_ROOT, 'data'),
        BACKUP_DIR: path.join(os.homedir(), 'PowerTech_Backups'),
        DOCUMENTS_DIR: path.join(os.homedir(), 'Documents', 'InfoTech_Documentos'),
        DISABLE_AUTO_LISTEN: 'true',
        DISABLE_BACKGROUND_JOBS: 'true',
        VERCEL: '1',
        VERCEL_ENV: 'production',
        ARBITRARY_SECRET_LEAK: 'should_not_enter_child_process'
      };

      const info = loadAndValidateHomologEnv({
        projectRoot: REPO_ROOT,
        argv: ['--env-file', validHomologFile],
        hostEnv: pollutedParentEnv
      });

      // Allowlist do filho nao deve conter variaveis arbitrarias nem vars de producao herdadas
      assert.strictEqual(info.childEnv.ARBITRARY_SECRET_LEAK, undefined);
      assert.strictEqual(info.childEnv.POSTGRES_PRISMA_URL, undefined);
      assert.strictEqual(info.childEnv.SUPABASE_DB_URL, undefined);
      assert.strictEqual(info.childEnv.DISABLE_AUTO_LISTEN, undefined);
      assert.strictEqual(info.childEnv.DISABLE_BACKGROUND_JOBS, undefined);
      assert.strictEqual(info.childEnv.VERCEL, undefined);
      assert.strictEqual(info.childEnv.VERCEL_ENV, undefined);
      assert.strictEqual(info.childEnv.VITE_SUPABASE_URL, undefined);
      assert.strictEqual(info.childEnv.VITE_API_URL, undefined);
      assert.strictEqual(info.childEnv.POWERTECH_HOMOLOG_MODE, 'true');
      assert.strictEqual(info.childEnv.DOTENV_CONFIG_PATH, resolveCanonicalPath(validHomologFile));
      assert.strictEqual(info.childEnv.SUPABASE_URL, `https://${homologRef}.supabase.co`);

      // Apenas OS allowlist + variaveis de homologacao podem existir no filho
      for (const k of Object.keys(info.childEnv)) {
        const isOs = OS_ALLOWLIST_VARS.has(k.toUpperCase());
        const isHomologKey = [
          'POSTGRES_URL',
          'DATABASE_URL',
          'SUPABASE_URL',
          'SUPABASE_ANON_KEY',
          'SUPABASE_SERVICE_ROLE_KEY',
          'JWT_SECRET',
          'NODE_ENV',
          'PORT',
          'APP_URL',
          'DATA_DIR',
          'BACKUP_DIR',
          'DOCUMENTS_DIR',
          'SUPABASE_PHOTOS_BUCKET',
          'SUPABASE_RECEIPTS_BUCKET',
          'SUPABASE_BACKUPS_BUCKET',
          'CRON_SECRET',
          'BACKUP_ENCRYPTION_KEY',
          'R2_ACCOUNT_ID',
          'R2_BUCKET',
          'R2_ACCESS_KEY_ID',
          'R2_SECRET_ACCESS_KEY',
          'R2_ENDPOINT',
          'PGSSLROOTCERT',
          'ENABLE_CLOUDFLARE_TUNNEL',
          'DOTENV_CONFIG_PATH',
          'POWERTECH_HOMOLOG_MODE'
        ].includes(k);
        assert(isOs || isHomologKey, `Chave inesperada na allowlist do filho: ${k}`);
      }

      // Verifica que server/authService.js tambem respeita DOTENV_CONFIG_PATH mesmo havendo .env e .env.local no CWD
      const isoCwd = path.join(tmpRoot, 'auth-dotenv-cwd');
      fs.mkdirSync(isoCwd, { recursive: true });
      fs.writeFileSync(
        path.join(isoCwd, '.env'),
        'LEAKED_DOTENV_ONLY=from_dotenv\nPOSTGRES_PRISMA_URL=postgres://leaked\n',
        'utf8'
      );
      fs.writeFileSync(path.join(isoCwd, '.env.local'), 'LEAKED_DOTENV_LOCAL=from_dotenv_local\n', 'utf8');

      const authChild = execFileSync(
        process.execPath,
        [
          '-e',
          `require(${JSON.stringify(path.join(REPO_ROOT, 'server', 'authService.js'))});` +
            `console.log(JSON.stringify({` +
            `  leakedDotenv: process.env.LEAKED_DOTENV_ONLY || null,` +
            `  leakedLocal: process.env.LEAKED_DOTENV_LOCAL || null,` +
            `  leakedPrisma: process.env.POSTGRES_PRISMA_URL || null` +
            `}));`
        ],
        {
          cwd: isoCwd,
          env: info.childEnv,
          encoding: 'utf8'
        }
      );
      const parsedAuthOut = JSON.parse(authChild.trim());
      assert.strictEqual(parsedAuthOut.leakedDotenv, null);
      assert.strictEqual(parsedAuthOut.leakedLocal, null);
      assert.strictEqual(parsedAuthOut.leakedPrisma, null);
    });

    await check('8. Bloqueio de customDestination externo e isolamento de BACKUP_DIR / DOCUMENTS_DIR / fotos / comprovantes', () => {
      const isoDataDir = path.join(tmpRoot, 'bkp-iso-data');
      const isoBackupDir = path.join(tmpRoot, 'bkp-iso-dir');
      const externalEscapeDir = path.join(tmpRoot, 'external-prod-backup-dir');
      const isoDocsDir = path.join(tmpRoot, 'docs-iso-dir');
      const legacyDocsDir = path.join(tmpRoot, 'legacy-prod-docs-dir');
      fs.mkdirSync(isoDataDir, { recursive: true });
      fs.mkdirSync(isoBackupDir, { recursive: true });
      fs.mkdirSync(externalEscapeDir, { recursive: true });
      fs.mkdirSync(isoDocsDir, { recursive: true });
      fs.mkdirSync(legacyDocsDir, { recursive: true });

      const seedDb = {
        storeSettings: {
          name: 'Power Tech Homolog',
          documentsDirectory: legacyDocsDir
        },
        backupSettings: {
          enabled: true,
          backupDirectory: externalEscapeDir,
          retainDays: 30
        },
        backupHistory: [],
        products: [],
        workOrders: [],
        sales: [],
        customers: [],
        services: [],
        quotes: [],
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
        users: [],
        fiscalInvoices: [],
        pendingPhotoDeletions: [],
        stockMovements: [],
        stockOperations: [],
        deletedSalesHistory: [],
        deletedWorkOrdersHistory: []
      };
      fs.writeFileSync(path.join(isoDataDir, 'database.json'), JSON.stringify(seedDb, null, 2), 'utf8');

      const childScript = `
        const assert = require('assert');
        const fs = require('fs');
        const path = require('path');
        (async () => {
          const { ensureDatabaseLoaded } = require(${JSON.stringify(path.join(REPO_ROOT, 'server', 'db.js'))});
          const {
            resolveBackupDirectory,
            resolveDocumentsDirectory,
            executeBackup,
            restoreBackup,
            listPhysicalBackups
          } = require(${JSON.stringify(path.join(REPO_ROOT, 'server', 'backupService.js'))});
          const {
            getPhotosBucketName,
            BUCKET_NAME,
            savePhotoFile
          } = require(${JSON.stringify(path.join(REPO_ROOT, 'server', 'photoStorageService.js'))});
          const {
            getPrimaryReceiptsBucket,
            getFallbackReceiptsBucket,
            saveReceiptFile
          } = require(${JSON.stringify(path.join(REPO_ROOT, 'server', 'receiptStorageService.js'))});

          await ensureDatabaseLoaded();

          // Precedencia sobre legado e customDestination externo
          assert.strictEqual(
            path.resolve(resolveBackupDirectory({ backupDirectory: ${JSON.stringify(externalEscapeDir)} }, ${JSON.stringify(externalEscapeDir)})),
            path.resolve(${JSON.stringify(isoBackupDir)})
          );
          assert.strictEqual(
            path.resolve(resolveDocumentsDirectory({ documentsDirectory: ${JSON.stringify(legacyDocsDir)} })),
            path.resolve(${JSON.stringify(isoDocsDir)})
          );

          // customDestination externo deve ser bloqueado com 403 BACKUP_DESTINATION_LOCKED
          const blockedCustom = await executeBackup('manual', ${JSON.stringify(externalEscapeDir)});
          assert.strictEqual(blockedCustom.success, false);
          assert.strictEqual(blockedCustom.statusCode, 403);
          assert.strictEqual(blockedCustom.code, 'BACKUP_DESTINATION_LOCKED');
          assert.strictEqual(fs.readdirSync(${JSON.stringify(externalEscapeDir)}).length, 0);

          // Subpasta dentro de BACKUP_DIR e backup padrao devem funcionar
          const okBackup = await executeBackup('manual');
          assert.strictEqual(okBackup.success, true);
          assert(path.resolve(okBackup.filePath).startsWith(path.resolve(${JSON.stringify(isoBackupDir)})));

          const restoreRes = await restoreBackup(okBackup.filePath);
          assert.strictEqual(restoreRes.success, true);
          assert(path.resolve(restoreRes.safetyCopy).startsWith(path.resolve(${JSON.stringify(isoBackupDir)})));
          assert.strictEqual(fs.readdirSync(${JSON.stringify(externalEscapeDir)}).length, 0);

          // Buckets configuraveis dinamicamente e uploads em DATA_DIR isolado
          assert.strictEqual(getPhotosBucketName(), 'homolog-photos-bucket');
          assert.strictEqual(BUCKET_NAME, 'homolog-photos-bucket');
          assert.strictEqual(getPrimaryReceiptsBucket(), 'homolog-receipts-bucket');
          assert.strictEqual(getFallbackReceiptsBucket(), 'homolog-photos-bucket');

          const pngBuf = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
          const photo = await savePhotoFile({
            workOrderId: 'wo-homolog-1',
            stage: 'entrada',
            fileName: 'evidence.png',
            mimeType: 'image/png',
            buffer: pngBuf,
            username: 'homolog_tester'
          });
          assert(photo && photo.storagePath);
          assert(fs.existsSync(path.join(${JSON.stringify(isoDataDir)}, 'uploads', 'photos', 'os-wo-homolog-1')));

          const receipt = await saveReceiptFile({
            buffer: pngBuf,
            originalName: 'nota-homolog.png',
            mimeType: 'image/png',
            username: 'homolog_tester'
          });
          assert(receipt && receipt.filename && receipt.receiptUrl);
          assert(fs.existsSync(path.join(${JSON.stringify(isoDataDir)}, 'uploads', 'receipts')));
          assert.strictEqual(listPhysicalBackups(resolveBackupDirectory({ backupDirectory: ${JSON.stringify(externalEscapeDir)} })).length, 1);
        })().catch((err) => {
          console.error(err);
          process.exit(1);
        });
      `;

      const envForIso = { ...process.env };
      clearInheritedEnvVars(envForIso);
      envForIso.DATA_DIR = isoDataDir;
      envForIso.BACKUP_DIR = isoBackupDir;
      envForIso.DOCUMENTS_DIR = isoDocsDir;
      envForIso.SUPABASE_PHOTOS_BUCKET = 'homolog-photos-bucket';
      envForIso.SUPABASE_RECEIPTS_BUCKET = 'homolog-receipts-bucket';
      envForIso.POWERTECH_HOMOLOG_MODE = 'true';

      execFileSync(process.execPath, ['-e', childScript], {
        cwd: REPO_ROOT,
        env: envForIso,
        stdio: 'pipe'
      });
    });

    await check('9. Inicializacao real via spawn, servidor HTTP responde na porta configurada e encerramento limpo', async () => {
      const backendPort = await getFreePort();
      const srvDataDir = path.join(tmpRoot, 'real-srv-data');
      const srvBackupDir = path.join(tmpRoot, 'real-srv-bkp');
      const srvDocsDir = path.join(tmpRoot, 'real-srv-docs');
      fs.mkdirSync(srvDataDir, { recursive: true });
      fs.mkdirSync(srvBackupDir, { recursive: true });
      fs.mkdirSync(srvDocsDir, { recursive: true });

      const envFile = path.join(tmpRoot, '.env.homologacao.realserver');
      fs.writeFileSync(
        envFile,
        makeValidHomologEnvText({
          PORT: String(backendPort),
          APP_URL: `http://127.0.0.1:${backendPort}`,
          DATA_DIR: srvDataDir,
          BACKUP_DIR: srvBackupDir,
          DOCUMENTS_DIR: srvDocsDir,
          DISABLE_BACKGROUND_JOBS: 'true',
          POSTGRES_URL: `postgresql://postgres.${homologRef}:fake@127.0.0.1:59999/postgres`,
          DATABASE_URL: null
        }),
        'utf8'
      );

      let runnerProc = null;
      let runnerLogs = '';
      try {
        runnerProc = spawn(
          process.execPath,
          [path.join(REPO_ROOT, 'scripts', 'start_homolog.js'), '--env-file', envFile],
          {
            cwd: REPO_ROOT,
            env: {
              ...process.env,
              // Polui propositalmente o ambiente pai; nao deve impedir ou vazar
              VITE_SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`,
              ARBITRARY_PARENT_SECRET: 'must-not-reach-server'
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
          }
        );

        runnerProc.stdout.on('data', (chunk) => {
          runnerLogs += chunk.toString('utf8');
        });
        runnerProc.stderr.on('data', (chunk) => {
          runnerLogs += chunk.toString('utf8');
        });

        const res = await waitForHttpReady(`http://127.0.0.1:${backendPort}/`, {
          timeoutMs: 15000,
          proc: runnerProc
        });
        assert.strictEqual(res.statusCode, 200, 'Servidor HTTP de homologacao deve responder 200 em /');
        assert(runnerLogs.includes('[HomologRunner] Ambiente isolado carregado'));
        assert(runnerLogs.includes('ChildPID='));
        assert(runnerLogs.includes(`http://127.0.0.1:${backendPort}`));
      } finally {
        const stopResult = await stopChildAndWait(runnerProc, 5000);
        assert.strictEqual(stopResult.exited, true, 'Runner e processo filho devem encerrar corretamente');
      }

      // Apos encerrar, porta deve estar liberada (nao restou processo orfao ouvindo)
      await new Promise((r) => setTimeout(r, 300));
      let portStillBound = false;
      try {
        await httpGetRaw(`http://127.0.0.1:${backendPort}/`);
        portStillBound = true;
      } catch {
        portStillBound = false;
      }
      assert.strictEqual(portStillBound, false, 'Nenhum processo filho orfao pode permanecer na porta apos encerramento');

      // Tambem valida handler de encerramento do runner (attachChildTerminationHandlers) encerrando filho real
      const directInfo = loadAndValidateHomologEnv({
        projectRoot: REPO_ROOT,
        argv: ['--env-file', envFile],
        hostEnv: process.env
      });
      const directChild = spawnHomologServer({ childEnv: directInfo.childEnv, stdio: 'pipe' });
      const handlers = attachChildTerminationHandlers(directChild);
      try {
        await waitForHttpReady(`http://127.0.0.1:${backendPort}/`, {
          timeoutMs: 15000,
          proc: directChild
        });
        const closedPromise = new Promise((resolve) => directChild.once('close', () => resolve(true)));
        handlers.stopChild('SIGTERM');
        const closedOk = await closedPromise;
        assert.strictEqual(closedOk, true, 'attachChildTerminationHandlers deve encerrar o servidor filho');
      } finally {
        handlers.detach();
        await stopChildAndWait(directChild, 3000);
      }
    });

    await check('10. Isolamento do Vite em modo homologacao: bloqueio direto, allowlist sem .env raiz e proxy funcional', async () => {
      // 1) Execucao direta de `vite --mode homologacao` sem runner seguro deve ser bloqueada
      const viteBin = resolveViteCliPath(REPO_ROOT);
      const directBlock = spawnSync(process.execPath, [viteBin, '--mode', 'homologacao', '--port', '5198'], {
        cwd: REPO_ROOT,
        env: { ...process.env, POWERTECH_HOMOLOG_VITE: '', HOMOLOG_VITE_ENV_DIR: '' },
        encoding: 'utf8',
        timeout: 10000
      });
      assert.notStrictEqual(directBlock.status, 0);
      assert(
        (directBlock.stderr + directBlock.stdout).includes('BLOQUEADO'),
        'Modo homologacao direto sem start_vite_homolog.js deve falhar de forma segura'
      );

      // 2) Allowlist do Vite exclui .env/.env.local e vars herdadas
      const backendPort = await getFreePort();
      const vitePort = await getFreePort();
      const envFile = path.join(tmpRoot, '.env.homologacao.vite');
      fs.writeFileSync(
        envFile,
        makeValidHomologEnvText({
          PORT: String(backendPort),
          HOMOLOG_VITE_PORT: String(vitePort),
          VITE_SUPABASE_URL: `https://${homologRef}.supabase.co`,
          VITE_SUPABASE_ANON_KEY: 'homolog-anon-vite-only'
        }),
        'utf8'
      );

      const homologInfo = loadAndValidateHomologEnv({
        projectRoot: REPO_ROOT,
        argv: ['--env-file', envFile],
        hostEnv: process.env
      });
      const fakeIsoEnvDir = createIsolatedViteEnvDir();
      try {
        const viteEnv = buildViteHomologEnv({
          homologInfo,
          isolatedEnvDir: fakeIsoEnvDir,
          parentEnv: {
            ...process.env,
            POSTGRES_URL: 'postgresql://leaked',
            SUPABASE_SERVICE_ROLE_KEY: 'leaked',
            VITE_SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`,
            VITE_API_URL: 'https://prod.example.com'
          }
        });
        assert.strictEqual(viteEnv.POWERTECH_HOMOLOG_VITE, '1');
        assert.strictEqual(viteEnv.HOMOLOG_VITE_ENV_DIR, fakeIsoEnvDir);
        assert.strictEqual(viteEnv.HOMOLOG_BACKEND_PORT, String(backendPort));
        assert.strictEqual(viteEnv.VITE_SUPABASE_URL, `https://${homologRef}.supabase.co`);
        assert.strictEqual(viteEnv.VITE_SUPABASE_ANON_KEY, 'homolog-anon-vite-only');
        assert.strictEqual(viteEnv.VITE_API_URL, undefined);
        assert.strictEqual(viteEnv.POSTGRES_URL, undefined);
        assert.strictEqual(viteEnv.SUPABASE_SERVICE_ROLE_KEY, undefined);
      } finally {
        removeDirSafe(fakeIsoEnvDir);
      }

      // 3) Sobe backend fake local na porta configurada + start_vite_homolog.js real e testa proxy /api + cleanup
      const mockBackend = http.createServer((req, res) => {
        if (req.url === '/api/homolog-proxy-ping') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, targetPort: backendPort }));
          return;
        }
        res.writeHead(404);
        res.end();
      });

      await new Promise((resolve) => mockBackend.listen(backendPort, '127.0.0.1', resolve));

      let viteProc = null;
      let createdEnvDir = null;
      let viteLogs = '';
      try {
        viteProc = spawn(
          process.execPath,
          [path.join(REPO_ROOT, 'scripts', 'start_vite_homolog.js'), '--env-file', envFile],
          {
            cwd: REPO_ROOT,
            env: {
              ...process.env,
              VITE_SUPABASE_URL: `https://${prodLikeOtherRef}.supabase.co`,
              VITE_API_URL: 'https://prod-leak.example.com'
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
          }
        );

        viteProc.stdout.on('data', (c) => {
          viteLogs += c.toString('utf8');
        });
        viteProc.stderr.on('data', (c) => {
          viteLogs += c.toString('utf8');
        });

        const proxyRes = await waitForHttpReady(`http://localhost:${vitePort}/api/homolog-proxy-ping`, {
          timeoutMs: 25000,
          proc: viteProc
        }).catch((err) => {
          err.message += `\nViteLogs:\n${viteLogs}`;
          throw err;
        });
        assert.strictEqual(proxyRes.statusCode, 200);
        const proxyJson = JSON.parse(proxyRes.body);
        assert.strictEqual(proxyJson.ok, true);
        assert.strictEqual(proxyJson.targetPort, backendPort);

        const matchDir = viteLogs.match(/envDir=([^\s|]+)/);
        if (matchDir) {
          createdEnvDir = matchDir[1];
          assert.notStrictEqual(resolveCanonicalPath(createdEnvDir), resolveCanonicalPath(REPO_ROOT));
        }
      } finally {
        const viteStop = await stopChildAndWait(viteProc, 5000);
        assert.strictEqual(viteStop.exited, true, 'Vite homolog deve encerrar corretamente');
        await new Promise((resolve) => mockBackend.close(resolve));
      }
    });

    await check('11. package.json preserva comandos de producao intactos e usa runners seguros em dev:homolog', () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
      assert.strictEqual(pkg.scripts.server, 'node server/index.js');
      assert.strictEqual(pkg.scripts.vite, 'vite');
      assert.strictEqual(
        pkg.scripts.dev,
        'concurrently -k -p "[{name}]" -n "SERVER,CLIENT" -c "cyan,blue" "node server/index.js" "vite"'
      );
      assert.strictEqual(
        pkg.scripts.start,
        'concurrently -k -p "[{name}]" -n "SERVER,CLIENT" -c "cyan,blue" "node server/index.js" "vite"'
      );
      assert.strictEqual(pkg.scripts.build, 'vite build');
      assert.strictEqual(pkg.scripts['server:homolog'], 'node scripts/start_homolog.js');
      assert.strictEqual(pkg.scripts['vite:homolog'], 'node scripts/start_vite_homolog.js');
      assert.strictEqual(
        pkg.scripts['dev:homolog'],
        'concurrently -k -p "[{name}]" -n "HOMOLOG_SERVER,HOMOLOG_CLIENT" -c "yellow,blue" "node scripts/start_homolog.js" "node scripts/start_vite_homolog.js"'
      );
    });

    await check('12. data/database.json local permanece intacto apos todas as validacoes', () => {
      if (initialDbHash) {
        const finalDbHash = sha256File(PROD_DB_PATH);
        assert.strictEqual(finalDbHash, initialDbHash, 'SHA-256 de data/database.json foi alterado!');
      }
    });

    console.log(`\nResumo test_homolog_isolation: ${passed}/12 suites aprovadas.`);
  } finally {
    removeDirSafe(tmpRoot);
  }
}

runTests().catch((err) => {
  console.error('[FAIL] test_homolog_isolation:', err);
  process.exit(1);
});
