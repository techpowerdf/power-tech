const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const dotenv = require('dotenv');

const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');

const OS_ALLOWLIST_VARS = new Set([
  'PATH',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
  'TEMP',
  'TMP',
  'TMPDIR',
  'USERPROFILE',
  'HOME',
  'HOMEDRIVE',
  'HOMEPATH',
  'LOCALAPPDATA',
  'APPDATA',
  'PROGRAMDATA',
  'ALLUSERSPROFILE',
  'NUMBER_OF_PROCESSORS',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'PATHEXT',
  'TZ',
  'LANG',
  'LC_ALL',
  'TERM',
  'COLORTERM',
  'FORCE_COLOR'
]);

const SENSITIVE_INHERITED_VARS = [
  'POSTGRES_URL',
  'DATABASE_URL',
  'POSTGRES_PRISMA_URL',
  'SUPABASE_DB_URL',
  'POSTGRES_URL_NON_POOLING',
  'POSTGRES_USER',
  'POSTGRES_HOST',
  'POSTGRES_PASSWORD',
  'POSTGRES_DATABASE',
  'SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'VITE_API_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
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
  'JWT_SECRET',
  'INITIAL_ADMIN_PASSWORD',
  'DATA_DIR',
  'BACKUP_DIR',
  'DOCUMENTS_DIR',
  'ENABLE_CLOUDFLARE_TUNNEL',
  'PGSSLROOTCERT',
  'SSL_CA_PATH',
  'DISABLE_AUTO_LISTEN',
  'DISABLE_BACKGROUND_JOBS',
  'NODE_ENV',
  'PORT',
  'APP_URL',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_URL',
  'DOTENV_CONFIG_PATH',
  'POWERTECH_HOMOLOG_MODE',
  'POWERTECH_HOMOLOG_VITE',
  'HOMOLOG_VITE_ENV_DIR',
  'HOMOLOG_BACKEND_PORT',
  'HOMOLOG_VITE_PORT'
];

const FORBIDDEN_PLACEHOLDER_PATTERNS = [
  /COLE_AQUI/i,
  /PREENCHER/i,
  /SEU_PROJETO/i,
  /SUA_SENHA/i,
  /YOUR_PROJECT/i,
  /YOUR_SECRET/i,
  /PLACEHOLDER/i,
  /\[SENHA\]/i,
  /\[PROJECT/i,
  /<[a-z0-9_-]+>/i
];

const INSECURE_FALLBACK_SECRETS = new Set([
  'powertech-dev-fallback-secret-key-local',
  'infotech-secret-key-prod',
  'powertech-secret-production-key-change-in-env-file',
  'powertech-dev-only-local-secret-do-not-use-in-production',
  'changeme',
  'secret',
  'default'
]);

const HEX_64_REGEX = /^[0-9a-f]{64}$/i;

class HomologConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'HomologConfigError';
    this.code = code;
  }
}

function isPlaceholderValue(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  return FORBIDDEN_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

function parseEnvFileArg(argv = []) {
  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i] || '').trim();
    if (arg.startsWith('--env-file=')) {
      return arg.slice('--env-file='.length).trim();
    }
    if (arg === '--env-file' && i + 1 < argv.length) {
      return String(argv[i + 1] || '').trim();
    }
  }
  return '';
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

function isSamePath(pathA, pathB) {
  const a = resolveCanonicalPath(pathA);
  const b = resolveCanonicalPath(pathB);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isSameOrSubPath(candidatePath, baseDir) {
  const normalizedCandidate = resolveCanonicalPath(candidatePath);
  const normalizedBase = resolveCanonicalPath(baseDir);
  if (process.platform === 'win32') {
    const c = normalizedCandidate.toLowerCase();
    const b = normalizedBase.toLowerCase();
    return c === b || c.startsWith(b + path.sep);
  }
  return normalizedCandidate === normalizedBase || normalizedCandidate.startsWith(normalizedBase + path.sep);
}

function resolveHomologEnvPath({ projectRoot = DEFAULT_PROJECT_ROOT, argv = [], env = process.env } = {}) {
  const cliArg = parseEnvFileArg(argv);
  const envArg = typeof env?.DOTENV_CONFIG_PATH === 'string' ? env.DOTENV_CONFIG_PATH.trim() : '';

  if (cliArg && envArg && path.resolve(projectRoot, cliArg) !== path.resolve(projectRoot, envArg)) {
    throw new HomologConfigError(
      'AMBIGUOUS_ENV_FILE',
      'Conflito: --env-file e DOTENV_CONFIG_PATH apontam para arquivos diferentes.'
    );
  }

  const rawTarget = cliArg || envArg || '.env.homologacao';
  const resolvedPath = path.isAbsolute(rawTarget)
    ? path.normalize(rawTarget)
    : path.resolve(projectRoot, rawTarget);
  const baseName = path.basename(resolvedPath).toLowerCase();

  if (
    baseName === '.env' ||
    baseName === '.env.local' ||
    baseName.startsWith('.env.prod') ||
    baseName.startsWith('.env.production') ||
    baseName.startsWith('.env.dev') ||
    baseName.endsWith('.example') ||
    baseName.endsWith('.sample') ||
    !baseName.includes('homolog')
  ) {
    throw new HomologConfigError(
      'FORBIDDEN_ENV_FILE',
      `Arquivo de ambiente recusado por segurança (${path.basename(resolvedPath)}). Utilize exclusivamente um arquivo dedicado de homologação (ex.: .env.homologacao).`
    );
  }

  if (!fs.existsSync(resolvedPath)) {
    throw new HomologConfigError(
      'ENV_FILE_NOT_FOUND',
      `Arquivo de homologação não encontrado: ${resolvedPath}. Copie .env.homologacao.example para .env.homologacao e preencha com as credenciais do projeto Supabase de homologação.`
    );
  }

  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    throw new HomologConfigError(
      'INVALID_ENV_FILE_TYPE',
      `O caminho informado para homologação não é um arquivo válido: ${resolvedPath}`
    );
  }

  return resolveCanonicalPath(resolvedPath);
}

function clearInheritedEnvVars(targetEnv = process.env) {
  const cleared = [];
  for (const key of SENSITIVE_INHERITED_VARS) {
    if (Object.prototype.hasOwnProperty.call(targetEnv, key)) {
      delete targetEnv[key];
      cleared.push(key);
    }
  }
  return cleared;
}

function extractSupabaseProjectRefFromUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const match = parsed.hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function extractSupabaseProjectRefFromPostgresUrl(rawPgUrl) {
  if (!rawPgUrl || typeof rawPgUrl !== 'string') return null;
  try {
    const parsed = new URL(rawPgUrl.trim());
    if (!/^postgres(ql)?:$/i.test(parsed.protocol)) return null;

    // 1. Pooler Supabase: username no formato postgres.<project_ref>
    const decodedUser = decodeURIComponent(parsed.username || '');
    const userMatch = decodedUser.match(/^postgres\.([a-z0-9-]+)$/i);
    if (userMatch) return userMatch[1].toLowerCase();

    // 2. Conexão direta Supabase: host db.<project_ref>.supabase.co
    const hostMatch = parsed.hostname.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i);
    if (hostMatch) return hostMatch[1].toLowerCase();

    // 3. Fallback pooler/options: ?options=project=<project_ref> ou ?project=<project_ref>
    const directProjectParam = parsed.searchParams.get('project');
    if (directProjectParam && /^[a-z0-9-]+$/i.test(directProjectParam.trim())) {
      return directProjectParam.trim().toLowerCase();
    }
    const optionsParam = parsed.searchParams.get('options') || '';
    const optMatch = optionsParam.match(/(?:^|[,\s])project=([a-z0-9-]+)(?:$|[,\s])/i);
    if (optMatch) return optMatch[1].toLowerCase();

    return null;
  } catch {
    return null;
  }
}

function validateDirectoryIsolation(resolvedCandidate, label, codePrefix, {
  projectRoot,
  forbiddenRoots = [],
  forbiddenExact = []
}) {
  if (isSamePath(resolvedCandidate, projectRoot)) {
    throw new HomologConfigError(
      `${codePrefix}_IS_PROJECT_ROOT`,
      `${label} de homologação não pode apontar para a raiz do projeto.`
    );
  }
  for (const exactDir of forbiddenExact) {
    if (isSamePath(resolvedCandidate, exactDir)) {
      throw new HomologConfigError(
        `${codePrefix}_NOT_ISOLATED`,
        `${label} de homologação não pode apontar para diretório de produção (${exactDir}).`
      );
    }
  }
  for (const rootDir of forbiddenRoots) {
    if (isSameOrSubPath(resolvedCandidate, rootDir)) {
      throw new HomologConfigError(
        `${codePrefix}_NOT_ISOLATED`,
        `${label} de homologação não pode resolver caminho dentro de diretório protegido/produção (${rootDir}).`
      );
    }
  }
}

function validateHomologEnv(envObj, { projectRoot = DEFAULT_PROJECT_ROOT, hostEnv = process.env } = {}) {
  if (!envObj || typeof envObj !== 'object') {
    throw new HomologConfigError('EMPTY_ENV', 'Objeto de ambiente inválido.');
  }

  if (envObj.VERCEL === '1' || envObj.VERCEL_ENV === 'production') {
    throw new HomologConfigError(
      'PRODUCTION_FLAG_DETECTED',
      'Flags de ambiente Vercel/produção detectadas. O runner de homologação não pode iniciar com VERCEL=1 ou VERCEL_ENV=production.'
    );
  }

  // 1. Validar PostgreSQL URL (POSTGRES_URL obrigatória; formato URL válido)
  const postgresUrl = typeof envObj.POSTGRES_URL === 'string' ? envObj.POSTGRES_URL.trim() : '';
  if (!postgresUrl || isPlaceholderValue(postgresUrl)) {
    throw new HomologConfigError(
      'MISSING_OR_PLACEHOLDER_POSTGRES_URL',
      'POSTGRES_URL ausente ou ainda contém placeholder no arquivo de homologação.'
    );
  }
  let parsedPgUrl;
  try {
    parsedPgUrl = new URL(postgresUrl);
  } catch {
    throw new HomologConfigError(
      'INVALID_POSTGRES_URL',
      'POSTGRES_URL inválida. Informe uma string de conexão PostgreSQL válida.'
    );
  }
  if (!/^postgres(ql)?:$/i.test(parsedPgUrl.protocol)) {
    throw new HomologConfigError(
      'INVALID_POSTGRES_URL',
      'POSTGRES_URL inválida. O protocolo deve ser postgres:// ou postgresql://.'
    );
  }

  // 2. Validar SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
  const supabaseUrl = typeof envObj.SUPABASE_URL === 'string' ? envObj.SUPABASE_URL.trim() : '';
  if (!supabaseUrl || isPlaceholderValue(supabaseUrl)) {
    throw new HomologConfigError(
      'MISSING_OR_PLACEHOLDER_SUPABASE_URL',
      'SUPABASE_URL ausente ou ainda contém placeholder no arquivo de homologação.'
    );
  }
  let parsedSupabaseUrl;
  try {
    parsedSupabaseUrl = new URL(supabaseUrl);
  } catch {
    throw new HomologConfigError('INVALID_SUPABASE_URL', 'SUPABASE_URL inválida.');
  }
  if (parsedSupabaseUrl.protocol !== 'https:') {
    throw new HomologConfigError('INSECURE_SUPABASE_URL', 'SUPABASE_URL deve usar HTTPS.');
  }

  const serviceRoleKey =
    typeof envObj.SUPABASE_SERVICE_ROLE_KEY === 'string' ? envObj.SUPABASE_SERVICE_ROLE_KEY.trim() : '';
  if (!serviceRoleKey || isPlaceholderValue(serviceRoleKey) || serviceRoleKey.length < 20) {
    throw new HomologConfigError(
      'MISSING_OR_INVALID_SERVICE_ROLE_KEY',
      'SUPABASE_SERVICE_ROLE_KEY ausente, inválida ou com placeholder no arquivo de homologação.'
    );
  }

  // 3. Validar identificação e consistência do projeto Supabase em todas as URLs de banco e frontend
  const supabaseRef = extractSupabaseProjectRefFromUrl(supabaseUrl);
  const pgRef = extractSupabaseProjectRefFromPostgresUrl(postgresUrl);

  if (supabaseRef && !pgRef) {
    throw new HomologConfigError(
      'UNVERIFIABLE_POSTGRES_PROJECT',
      `Não foi possível comprovar o projeto Supabase em POSTGRES_URL para comparar com SUPABASE_URL ('${supabaseRef}'). Utilize a URL padrão do pooler (postgres.<ref>) ou direta (db.<ref>.supabase.co).`
    );
  }
  if (supabaseRef && pgRef && supabaseRef !== pgRef) {
    throw new HomologConfigError(
      'HOMOLOG_PROJECT_MISMATCH',
      `Configuração ambígua: SUPABASE_URL aponta para o projeto '${supabaseRef}', mas POSTGRES_URL aponta para '${pgRef}'.`
    );
  }

  for (const aliasKey of ['DATABASE_URL', 'POSTGRES_PRISMA_URL', 'SUPABASE_DB_URL']) {
    const aliasVal = typeof envObj[aliasKey] === 'string' ? envObj[aliasKey].trim() : '';
    if (!aliasVal) continue;
    if (isPlaceholderValue(aliasVal)) {
      throw new HomologConfigError(
        'PLACEHOLDER_DB_ALIAS',
        `${aliasKey} contém placeholder no arquivo de homologação.`
      );
    }
    let parsedAlias;
    try {
      parsedAlias = new URL(aliasVal);
    } catch {
      throw new HomologConfigError('INVALID_DB_ALIAS_URL', `${aliasKey} não é uma URL PostgreSQL válida.`);
    }
    if (!/^postgres(ql)?:$/i.test(parsedAlias.protocol)) {
      throw new HomologConfigError('INVALID_DB_ALIAS_URL', `${aliasKey} deve usar protocolo postgres:// ou postgresql://.`);
    }

    const aliasRef = extractSupabaseProjectRefFromPostgresUrl(aliasVal);
    if (supabaseRef && !aliasRef) {
      throw new HomologConfigError(
        'UNVERIFIABLE_DB_ALIAS_PROJECT',
        `Não foi possível comprovar o projeto Supabase em ${aliasKey} para comparar com SUPABASE_URL ('${supabaseRef}').`
      );
    }
    if (supabaseRef && aliasRef && aliasRef !== supabaseRef) {
      throw new HomologConfigError(
        'HOMOLOG_DB_ALIAS_MISMATCH',
        `Configuração ambígua: ${aliasKey} aponta para projeto '${aliasRef}', divergindo de SUPABASE_URL ('${supabaseRef}').`
      );
    }
    if (pgRef && !aliasRef) {
      throw new HomologConfigError(
        'UNVERIFIABLE_DB_ALIAS_PROJECT',
        `Não foi possível comprovar o projeto Supabase em ${aliasKey} para comparar com POSTGRES_URL ('${pgRef}').`
      );
    }
    if (pgRef && aliasRef && aliasRef !== pgRef) {
      throw new HomologConfigError(
        'HOMOLOG_DB_ALIAS_MISMATCH',
        `Configuração ambígua: ${aliasKey} aponta para projeto '${aliasRef}', divergindo de POSTGRES_URL ('${pgRef}').`
      );
    }
  }

  const viteSupabaseUrl =
    typeof envObj.VITE_SUPABASE_URL === 'string' ? envObj.VITE_SUPABASE_URL.trim() : '';
  if (viteSupabaseUrl) {
    if (isPlaceholderValue(viteSupabaseUrl)) {
      throw new HomologConfigError(
        'PLACEHOLDER_VITE_SUPABASE_URL',
        'VITE_SUPABASE_URL contém placeholder no arquivo de homologação.'
      );
    }
    let parsedViteUrl;
    try {
      parsedViteUrl = new URL(viteSupabaseUrl);
    } catch {
      throw new HomologConfigError('INVALID_VITE_SUPABASE_URL', 'VITE_SUPABASE_URL inválida.');
    }
    if (parsedViteUrl.protocol !== 'https:' || parsedViteUrl.origin !== parsedSupabaseUrl.origin) {
      throw new HomologConfigError(
        'HOMOLOG_FRONTEND_URL_MISMATCH',
        'VITE_SUPABASE_URL diverge de SUPABASE_URL no arquivo de homologação.'
      );
    }
  }

  // 4. Validar JWT_SECRET: exigir exatamente 64 caracteres hexadecimais em QUALQUER modo de homologação
  const jwtSecret = typeof envObj.JWT_SECRET === 'string' ? envObj.JWT_SECRET.trim() : '';
  if (
    !jwtSecret ||
    isPlaceholderValue(jwtSecret) ||
    INSECURE_FALLBACK_SECRETS.has(jwtSecret.toLowerCase()) ||
    !HEX_64_REGEX.test(jwtSecret)
  ) {
    throw new HomologConfigError(
      'INVALID_JWT_SECRET',
      'JWT_SECRET ausente, inseguro ou inválido na homologação. É obrigatório informar exatamente 64 caracteres hexadecimais em qualquer modo (NODE_ENV=production ou development).'
    );
  }

  // 5. Exigir DATA_DIR e BACKUP_DIR exclusivos e isolados (incluindo resolução de junctions/symlinks)
  const rawDataDir = typeof envObj.DATA_DIR === 'string' ? envObj.DATA_DIR.trim() : '';
  const rawBackupDir = typeof envObj.BACKUP_DIR === 'string' ? envObj.BACKUP_DIR.trim() : '';
  const rawDocumentsDir = typeof envObj.DOCUMENTS_DIR === 'string' ? envObj.DOCUMENTS_DIR.trim() : '';

  if (!rawDataDir || isPlaceholderValue(rawDataDir)) {
    throw new HomologConfigError(
      'MISSING_EXCLUSIVE_DATA_DIR',
      'DATA_DIR exclusivo é obrigatório para homologação (ex.: ./data-homolog).'
    );
  }
  if (!rawBackupDir || isPlaceholderValue(rawBackupDir)) {
    throw new HomologConfigError(
      'MISSING_EXCLUSIVE_BACKUP_DIR',
      'BACKUP_DIR exclusivo é obrigatório para homologação (ex.: ./backups-homolog).'
    );
  }
  if (rawDocumentsDir && isPlaceholderValue(rawDocumentsDir)) {
    throw new HomologConfigError(
      'PLACEHOLDER_DOCUMENTS_DIR',
      'DOCUMENTS_DIR contém placeholder no arquivo de homologação.'
    );
  }

  const resolvedDataDir = resolveCanonicalPath(
    path.isAbsolute(rawDataDir) ? rawDataDir : path.resolve(projectRoot, rawDataDir)
  );
  const resolvedBackupDir = resolveCanonicalPath(
    path.isAbsolute(rawBackupDir) ? rawBackupDir : path.resolve(projectRoot, rawBackupDir)
  );
  const resolvedDocumentsDir = resolveCanonicalPath(
    rawDocumentsDir
      ? path.isAbsolute(rawDocumentsDir)
        ? rawDocumentsDir
        : path.resolve(projectRoot, rawDocumentsDir)
      : path.join(resolvedDataDir, 'documentos')
  );

  const userProfile = hostEnv?.USERPROFILE || envObj.USERPROFILE || os.homedir();
  const userHome = hostEnv?.HOME || envObj.HOME || os.homedir();
  const prodLocalDataDir = resolveCanonicalPath(path.join(projectRoot, 'data'));
  const defaultProdBackupDir = resolveCanonicalPath(
    process.platform === 'win32'
      ? path.join(userProfile || 'C:\\', 'PowerTech_Backups')
      : path.join(userHome || '/var/backups', 'powertech_backups')
  );
  const defaultProdDocsDir = resolveCanonicalPath(path.join(os.homedir(), 'Documents', 'InfoTech_Documentos'));
  const codeDirectories = ['server', 'src', 'scripts', 'supabase', 'tests', 'dist'].map((d) =>
    resolveCanonicalPath(path.join(projectRoot, d))
  );
  const forbiddenProdDirs = [prodLocalDataDir, defaultProdBackupDir, defaultProdDocsDir, ...codeDirectories];
  if (process.platform === 'win32') {
    forbiddenProdDirs.push(resolveCanonicalPath('C:\\InfoTech_Documentos'));
  }

  validateDirectoryIsolation(resolvedDataDir, 'DATA_DIR', 'DATA_DIR', {
    projectRoot,
    forbiddenRoots: forbiddenProdDirs
  });
  validateDirectoryIsolation(resolvedBackupDir, 'BACKUP_DIR', 'BACKUP_DIR', {
    projectRoot,
    forbiddenRoots: forbiddenProdDirs
  });
  validateDirectoryIsolation(resolvedDocumentsDir, 'DOCUMENTS_DIR', 'DOCUMENTS_DIR', {
    projectRoot,
    forbiddenRoots: forbiddenProdDirs,
    forbiddenExact: [resolvedDataDir, resolvedBackupDir]
  });

  if (isSameOrSubPath(resolvedDataDir, resolvedBackupDir) || isSameOrSubPath(resolvedBackupDir, resolvedDataDir)) {
    throw new HomologConfigError(
      'COLLIDING_HOMOLOG_DIRECTORIES',
      'DATA_DIR e BACKUP_DIR de homologação devem ser diretórios separados.'
    );
  }
  if (isSameOrSubPath(resolvedDocumentsDir, resolvedBackupDir) || isSameOrSubPath(resolvedBackupDir, resolvedDocumentsDir)) {
    throw new HomologConfigError(
      'COLLIDING_HOMOLOG_DIRECTORIES',
      'DOCUMENTS_DIR e BACKUP_DIR de homologação devem ser diretórios separados.'
    );
  }

  // 6. PORT, Buckets e Tunnel seguros
  const rawPort = typeof envObj.PORT === 'string' && envObj.PORT.trim() ? envObj.PORT.trim() : '4567';
  const portNum = Number(rawPort);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new HomologConfigError('INVALID_PORT', `PORT inválida para homologação: ${rawPort}`);
  }

  const photosBucket =
    typeof envObj.SUPABASE_PHOTOS_BUCKET === 'string' && envObj.SUPABASE_PHOTOS_BUCKET.trim()
      ? envObj.SUPABASE_PHOTOS_BUCKET.trim()
      : 'work-order-photos';
  const receiptsBucket =
    typeof envObj.SUPABASE_RECEIPTS_BUCKET === 'string' && envObj.SUPABASE_RECEIPTS_BUCKET.trim()
      ? envObj.SUPABASE_RECEIPTS_BUCKET.trim()
      : 'expense-receipts';

  if (isPlaceholderValue(photosBucket) || isPlaceholderValue(receiptsBucket)) {
    throw new HomologConfigError(
      'PLACEHOLDER_BUCKET_NAME',
      'Os nomes dos buckets Supabase ainda contêm placeholders.'
    );
  }

  const viteApiUrl =
    typeof envObj.VITE_API_URL === 'string' ? envObj.VITE_API_URL.trim() : '';
  if (viteApiUrl && isPlaceholderValue(viteApiUrl)) {
    throw new HomologConfigError(
      'PLACEHOLDER_VITE_API_URL',
      'VITE_API_URL contém placeholder no arquivo de homologação.'
    );
  }

  const rawCaPath =
    (typeof envObj.PGSSLROOTCERT === 'string' && envObj.PGSSLROOTCERT.trim()) ||
    (typeof envObj.SSL_CA_PATH === 'string' && envObj.SSL_CA_PATH.trim()) ||
    path.join('certs', 'prod-ca-2021.crt');

  if (isPlaceholderValue(rawCaPath)) {
    throw new HomologConfigError(
      'PLACEHOLDER_PG_CA_CERT',
      'PGSSLROOTCERT contém placeholder no arquivo de homologação.'
    );
  }
  const resolvedPgCaCertPath = resolveCanonicalPath(
    path.isAbsolute(rawCaPath) ? rawCaPath : path.resolve(projectRoot, rawCaPath)
  );
  if (!fs.existsSync(resolvedPgCaCertPath) || !fs.statSync(resolvedPgCaCertPath).isFile()) {
    throw new HomologConfigError(
      'PG_CA_CERT_NOT_FOUND',
      `Certificado CA oficial não encontrado em ${resolvedPgCaCertPath}.`
    );
  }
  const caContent = fs.readFileSync(resolvedPgCaCertPath, 'utf8');
  if (!caContent.includes('BEGIN CERTIFICATE')) {
    throw new HomologConfigError(
      'PG_CA_CERT_INVALID',
      `Arquivo de certificado CA inválido em ${resolvedPgCaCertPath}.`
    );
  }

  const nodeEnv =
    typeof envObj.NODE_ENV === 'string' && envObj.NODE_ENV.trim()
      ? envObj.NODE_ENV.trim()
      : 'production';

  return {
    resolvedDataDir,
    resolvedBackupDir,
    resolvedDocumentsDir,
    resolvedPgCaCertPath,
    photosBucket,
    receiptsBucket,
    supabaseProjectRef: supabaseRef || pgRef || 'custom',
    port: String(portNum),
    nodeEnv,
    viteApiUrl,
    viteSupabaseUrl,
    viteSupabaseAnonKey:
      typeof envObj.VITE_SUPABASE_ANON_KEY === 'string' ? envObj.VITE_SUPABASE_ANON_KEY.trim() : '',
    enableCloudflareTunnel:
      typeof envObj.ENABLE_CLOUDFLARE_TUNNEL === 'string' && envObj.ENABLE_CLOUDFLARE_TUNNEL.trim()
        ? envObj.ENABLE_CLOUDFLARE_TUNNEL.trim()
        : 'false'
  };
}

function copyOsAllowlist(parentEnv = process.env) {
  const out = {};
  for (const [key, val] of Object.entries(parentEnv || {})) {
    if (val === undefined || val === null) continue;
    if (OS_ALLOWLIST_VARS.has(key.toUpperCase())) {
      out[key] = String(val);
    }
  }
  return out;
}

function buildChildAllowlistEnv({
  resolvedEnvPath,
  parsedHomologEnv,
  validated,
  parentEnv = process.env
}) {
  const childEnv = copyOsAllowlist(parentEnv);

  const assignIfNonEmpty = (key, val) => {
    if (typeof val === 'string' && val.trim() !== '') {
      childEnv[key] = val.trim();
    }
  };

  assignIfNonEmpty('POSTGRES_URL', parsedHomologEnv.POSTGRES_URL);
  assignIfNonEmpty('DATABASE_URL', parsedHomologEnv.DATABASE_URL);
  assignIfNonEmpty('POSTGRES_PRISMA_URL', parsedHomologEnv.POSTGRES_PRISMA_URL);
  assignIfNonEmpty('SUPABASE_DB_URL', parsedHomologEnv.SUPABASE_DB_URL);
  assignIfNonEmpty('SUPABASE_URL', parsedHomologEnv.SUPABASE_URL);
  assignIfNonEmpty('SUPABASE_ANON_KEY', parsedHomologEnv.SUPABASE_ANON_KEY);
  assignIfNonEmpty('SUPABASE_SERVICE_ROLE_KEY', parsedHomologEnv.SUPABASE_SERVICE_ROLE_KEY);

  if (
    typeof parsedHomologEnv.INITIAL_ADMIN_PASSWORD === 'string' &&
    parsedHomologEnv.INITIAL_ADMIN_PASSWORD.trim() &&
    !isPlaceholderValue(parsedHomologEnv.INITIAL_ADMIN_PASSWORD)
  ) {
    childEnv.INITIAL_ADMIN_PASSWORD = parsedHomologEnv.INITIAL_ADMIN_PASSWORD.trim();
  }

  childEnv.JWT_SECRET = parsedHomologEnv.JWT_SECRET.trim();
  childEnv.NODE_ENV = validated.nodeEnv;
  childEnv.PORT = validated.port;
  childEnv.APP_URL =
    typeof parsedHomologEnv.APP_URL === 'string' && parsedHomologEnv.APP_URL.trim()
      ? parsedHomologEnv.APP_URL.trim()
      : `http://localhost:${validated.port}`;
  childEnv.DATA_DIR = validated.resolvedDataDir;
  childEnv.BACKUP_DIR = validated.resolvedBackupDir;
  childEnv.DOCUMENTS_DIR = validated.resolvedDocumentsDir;
  childEnv.SUPABASE_PHOTOS_BUCKET = validated.photosBucket;
  childEnv.SUPABASE_RECEIPTS_BUCKET = validated.receiptsBucket;
  assignIfNonEmpty('SUPABASE_BACKUPS_BUCKET', parsedHomologEnv.SUPABASE_BACKUPS_BUCKET || 'system-backups');
  assignIfNonEmpty('CRON_SECRET', parsedHomologEnv.CRON_SECRET);
  assignIfNonEmpty('BACKUP_ENCRYPTION_KEY', parsedHomologEnv.BACKUP_ENCRYPTION_KEY);
  assignIfNonEmpty('R2_ACCOUNT_ID', parsedHomologEnv.R2_ACCOUNT_ID);
  assignIfNonEmpty('R2_BUCKET', parsedHomologEnv.R2_BUCKET);
  assignIfNonEmpty('R2_ACCESS_KEY_ID', parsedHomologEnv.R2_ACCESS_KEY_ID);
  assignIfNonEmpty('R2_SECRET_ACCESS_KEY', parsedHomologEnv.R2_SECRET_ACCESS_KEY);
  assignIfNonEmpty('R2_ENDPOINT', parsedHomologEnv.R2_ENDPOINT);
  childEnv.PGSSLROOTCERT = validated.resolvedPgCaCertPath;
  childEnv.ENABLE_CLOUDFLARE_TUNNEL = validated.enableCloudflareTunnel;
  childEnv.DOTENV_CONFIG_PATH = resolvedEnvPath;
  childEnv.POWERTECH_HOMOLOG_MODE = 'true';

  if (parsedHomologEnv.DISABLE_BACKGROUND_JOBS === 'true') {
    childEnv.DISABLE_BACKGROUND_JOBS = 'true';
  }

  return childEnv;
}

function loadAndValidateHomologEnv({
  projectRoot = DEFAULT_PROJECT_ROOT,
  argv = process.argv.slice(2),
  targetEnv = null,
  hostEnv = process.env
} = {}) {
  const effectiveLookupEnv = targetEnv || hostEnv;
  const resolvedEnvPath = resolveHomologEnvPath({
    projectRoot,
    argv,
    env: effectiveLookupEnv
  });

  const rawContent = fs.readFileSync(resolvedEnvPath, 'utf8');
  const parsedHomologEnv = dotenv.parse(rawContent);

  if (targetEnv && typeof targetEnv === 'object') {
    clearInheritedEnvVars(targetEnv);
    for (const [k, v] of Object.entries(parsedHomologEnv)) {
      targetEnv[k] = v;
    }
  }

  const validated = validateHomologEnv(parsedHomologEnv, {
    projectRoot,
    hostEnv: effectiveLookupEnv
  });

  const childEnv = buildChildAllowlistEnv({
    resolvedEnvPath,
    parsedHomologEnv,
    validated,
    parentEnv: effectiveLookupEnv
  });

  if (targetEnv && typeof targetEnv === 'object') {
    targetEnv.DOTENV_CONFIG_PATH = childEnv.DOTENV_CONFIG_PATH;
    targetEnv.DATA_DIR = childEnv.DATA_DIR;
    targetEnv.BACKUP_DIR = childEnv.BACKUP_DIR;
    targetEnv.DOCUMENTS_DIR = childEnv.DOCUMENTS_DIR;
    targetEnv.SUPABASE_PHOTOS_BUCKET = childEnv.SUPABASE_PHOTOS_BUCKET;
    targetEnv.SUPABASE_RECEIPTS_BUCKET = childEnv.SUPABASE_RECEIPTS_BUCKET;
    targetEnv.ENABLE_CLOUDFLARE_TUNNEL = childEnv.ENABLE_CLOUDFLARE_TUNNEL;
    targetEnv.PORT = childEnv.PORT;
    targetEnv.NODE_ENV = childEnv.NODE_ENV;
    targetEnv.POWERTECH_HOMOLOG_MODE = 'true';
  }

  return {
    resolvedEnvPath,
    parsedHomologEnv,
    childEnv,
    ...validated
  };
}

function spawnHomologServer({
  childEnv,
  projectRoot = DEFAULT_PROJECT_ROOT,
  stdio = 'inherit'
}) {
  const serverEntryPath = path.resolve(projectRoot, 'server', 'index.js');
  return spawn(process.execPath, [serverEntryPath], {
    cwd: projectRoot,
    env: childEnv,
    stdio,
    windowsHide: true
  });
}

function terminateProcessTree(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill(signal);
  } catch {
    try {
      child.kill();
    } catch {}
  }
  if (process.platform === 'win32' && child.pid) {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        timeout: 3000
      });
    } catch {}
  }
}

function attachChildTerminationHandlers(child) {
  let shuttingDown = false;
  const stopChild = (signal = 'SIGTERM') => {
    if (shuttingDown) return;
    shuttingDown = true;
    terminateProcessTree(child, signal);
  };

  const onSigInt = () => stopChild('SIGINT');
  const onSigTerm = () => stopChild('SIGTERM');
  const onSigHup = () => stopChild('SIGHUP');
  const onSigBreak = () => stopChild('SIGTERM');
  const onExit = () => stopChild('SIGTERM');

  process.on('SIGINT', onSigInt);
  process.on('SIGTERM', onSigTerm);
  process.on('SIGHUP', onSigHup);
  process.on('SIGBREAK', onSigBreak);
  process.on('exit', onExit);

  return {
    stopChild,
    detach: () => {
      process.removeListener('SIGINT', onSigInt);
      process.removeListener('SIGTERM', onSigTerm);
      process.removeListener('SIGHUP', onSigHup);
      process.removeListener('SIGBREAK', onSigBreak);
      process.removeListener('exit', onExit);
    }
  };
}

function bootHomologServer() {
  let info;
  try {
    info = loadAndValidateHomologEnv();
  } catch (err) {
    const code = err?.code || 'HOMOLOG_BOOT_ERROR';
    console.error(`[HomologRunner][BLOQUEADO:${code}] ${err.message}`);
    process.exit(1);
    return null;
  }

  const child = spawnHomologServer({ childEnv: info.childEnv });
  const handlers = attachChildTerminationHandlers(child);

  console.log(
    `[HomologRunner] Ambiente isolado carregado (${path.basename(info.resolvedEnvPath)}) | ` +
      `ChildPID=${child.pid} | Projeto Ref: ${info.supabaseProjectRef} | PORT=${info.port} | DATA_DIR=${info.resolvedDataDir} | ` +
      `BACKUP_DIR=${info.resolvedBackupDir} | DOCUMENTS_DIR=${info.resolvedDocumentsDir} | ` +
      `Buckets=${info.photosBucket},${info.receiptsBucket} | Tunnel=${info.enableCloudflareTunnel}`
  );

  child.on('error', (err) => {
    handlers.detach();
    console.error(`[HomologRunner][SPAWN_ERROR] ${err.message}`);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    handlers.detach();
    if (typeof code === 'number') {
      process.exit(code);
    }
    if (signal) {
      process.exit(1);
    }
    process.exit(0);
  });

  return child;
}

if (require.main === module) {
  bootHomologServer();
}

module.exports = {
  OS_ALLOWLIST_VARS,
  SENSITIVE_INHERITED_VARS,
  HEX_64_REGEX,
  HomologConfigError,
  isPlaceholderValue,
  resolveCanonicalPath,
  isSameOrSubPath,
  resolveHomologEnvPath,
  clearInheritedEnvVars,
  extractSupabaseProjectRefFromUrl,
  extractSupabaseProjectRefFromPostgresUrl,
  validateHomologEnv,
  copyOsAllowlist,
  buildChildAllowlistEnv,
  loadAndValidateHomologEnv,
  spawnHomologServer,
  terminateProcessTree,
  attachChildTerminationHandlers,
  bootHomologServer
};
