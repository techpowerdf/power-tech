const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const {
  copyOsAllowlist,
  loadAndValidateHomologEnv,
  terminateProcessTree
} = require('./start_homolog');

const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');

function resolveViteCliPath(projectRoot = DEFAULT_PROJECT_ROOT) {
  const viteCliPath = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteCliPath)) {
    throw new Error(`Binario Vite nao encontrado em: ${viteCliPath}`);
  }
  return viteCliPath;
}

function buildViteHomologEnv({
  homologInfo,
  isolatedEnvDir,
  parentEnv = process.env
}) {
  const childEnv = copyOsAllowlist(parentEnv);

  childEnv.POWERTECH_HOMOLOG_VITE = '1';
  childEnv.HOMOLOG_VITE_ENV_DIR = isolatedEnvDir;
  childEnv.HOMOLOG_BACKEND_PORT = String(homologInfo.port || '4567');

  const vitePort =
    homologInfo.parsedHomologEnv &&
    typeof homologInfo.parsedHomologEnv.HOMOLOG_VITE_PORT === 'string' &&
    homologInfo.parsedHomologEnv.HOMOLOG_VITE_PORT.trim()
      ? homologInfo.parsedHomologEnv.HOMOLOG_VITE_PORT.trim()
      : '5173';
  childEnv.HOMOLOG_VITE_PORT = vitePort;

  // Nunca herdar NODE_ENV de producao no Vite dev server nem deixar chaves VITE_* vazias fora de homologacao
  childEnv.NODE_ENV = 'development';

  if (homologInfo.viteApiUrl) {
    childEnv.VITE_API_URL = homologInfo.viteApiUrl;
  }
  if (homologInfo.viteSupabaseUrl) {
    childEnv.VITE_SUPABASE_URL = homologInfo.viteSupabaseUrl;
  }
  if (homologInfo.viteSupabaseAnonKey) {
    childEnv.VITE_SUPABASE_ANON_KEY = homologInfo.viteSupabaseAnonKey;
  }

  return childEnv;
}

function createIsolatedViteEnvDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pt-homolog-vite-env-'));
}

function removeDirQuiet(dirPath) {
  try {
    if (dirPath && fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {}
}

function bootViteHomolog() {
  let info;
  try {
    info = loadAndValidateHomologEnv();
  } catch (err) {
    const code = err?.code || 'HOMOLOG_VITE_BOOT_ERROR';
    console.error(`[HomologVite][BLOQUEADO:${code}] ${err.message}`);
    process.exit(1);
    return null;
  }

  const isolatedEnvDir = createIsolatedViteEnvDir();
  const viteChildEnv = buildViteHomologEnv({
    homologInfo: info,
    isolatedEnvDir
  });

  const viteBin = resolveViteCliPath(DEFAULT_PROJECT_ROOT);
  const passThroughArgs = process.argv
    .slice(2)
    .filter((arg, idx, arr) => {
      if (arg === '--env-file' || arg.startsWith('--env-file=')) return false;
      if (idx > 0 && arr[idx - 1] === '--env-file') return false;
      return true;
    });

  console.log(
    `[HomologVite] Iniciando Vite em modo homologacao isolado | envDir=${isolatedEnvDir} | proxy /api -> http://127.0.0.1:${info.port}`
  );

  const child = spawn(process.execPath, [viteBin, '--mode', 'homologacao', ...passThroughArgs], {
    cwd: DEFAULT_PROJECT_ROOT,
    env: viteChildEnv,
    stdio: 'inherit',
    windowsHide: true
  });

  let cleaned = false;
  const cleanup = () => {
    if (!cleaned) {
      cleaned = true;
      removeDirQuiet(isolatedEnvDir);
    }
  };

  const stopChild = (signal = 'SIGTERM') => {
    terminateProcessTree(child, signal);
    cleanup();
  };

  process.on('SIGINT', () => stopChild('SIGINT'));
  process.on('SIGTERM', () => stopChild('SIGTERM'));
  process.on('SIGHUP', () => stopChild('SIGHUP'));
  process.on('SIGBREAK', () => stopChild('SIGTERM'));
  process.on('exit', () => stopChild('SIGTERM'));

  child.on('error', (err) => {
    cleanup();
    console.error(`[HomologVite][SPAWN_ERROR] ${err.message}`);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    cleanup();
    if (typeof code === 'number') process.exit(code);
    if (signal) process.exit(1);
    process.exit(0);
  });

  return child;
}

if (require.main === module) {
  bootViteHomolog();
}

module.exports = {
  resolveViteCliPath,
  buildViteHomologEnv,
  createIsolatedViteEnvDir,
  bootViteHomolog
};
