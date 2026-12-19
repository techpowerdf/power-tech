const crypto = require('crypto');
const zlib = require('zlib');

const ENVELOPE_FORMAT = 'powertech-backup-enc-v2';
const ALGORITHM = 'aes-256-gcm';
const AAD = Buffer.from('powertech-backup-v2', 'utf8');
const HEX_64_REGEX = /^[0-9a-f]{64}$/i;
const REDACTED_TOKEN = '__REDACTED__';

function isProductionRuntime() {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

/**
 * Resolve a chave mestre AES-256 a partir de BACKUP_ENCRYPTION_KEY.
 * Em testes/dev isolados sem Supabase/produção, usa derivação determinística local apenas como contingência.
 */
function resolveMasterEncryptionKey({ allowDevFallback = true } = {}) {
  const raw = typeof process.env.BACKUP_ENCRYPTION_KEY === 'string'
    ? process.env.BACKUP_ENCRYPTION_KEY.trim()
    : '';

  if (raw) {
    if (HEX_64_REGEX.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    if (raw.length >= 16) {
      return crypto.createHash('sha256').update(raw, 'utf8').digest();
    }
    throw new Error('BACKUP_ENCRYPTION_KEY inválida: defina ao menos 64 caracteres hexadecimais.');
  }

  if (isProductionRuntime() && !allowDevFallback) {
    throw new Error('BACKUP_ENCRYPTION_KEY não configurada no ambiente de produção.');
  }

  const jwtFallback = typeof process.env.JWT_SECRET === 'string' && process.env.JWT_SECRET.trim()
    ? process.env.JWT_SECRET.trim()
    : 'powertech-dev-only-backup-key';

  if (isProductionRuntime() && process.env.POWERTECH_HOMOLOG_MODE !== 'true') {
    throw new Error('BACKUP_ENCRYPTION_KEY é obrigatória para criptografia de backup em produção.');
  }

  return crypto.createHash('sha256').update(`backup-dev:${jwtFallback}`, 'utf8').digest();
}

function hasMasterEncryptionKeyConfigured() {
  const raw = typeof process.env.BACKUP_ENCRYPTION_KEY === 'string'
    ? process.env.BACKUP_ENCRYPTION_KEY.trim()
    : '';
  return raw.length >= 16;
}

function computeSha256(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input || ''), 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function deriveEncryptionKey(keyMode, salt, passphrase = '') {
  if (keyMode === 'passphrase_pbkdf2') {
    if (!passphrase || typeof passphrase !== 'string') {
      const err = new Error('Este arquivo de backup está protegido por senha. Informe a senha de descriptografia.');
      err.code = 'BACKUP_PASSPHRASE_REQUIRED';
      err.statusCode = 400;
      throw err;
    }
    return crypto.pbkdf2Sync(passphrase, salt, 100000, 32, 'sha512');
  }

  const master = resolveMasterEncryptionKey({ allowDevFallback: true });
  return Buffer.from(crypto.hkdfSync('sha256', master, salt, AAD, 32));
}

/**
 * Sanitiza cópia do banco para exportação externa ou armazenamento seguro.
 * - Nunca inclui variáveis de ambiente ou credenciais externas.
 * - Redige tokens fiscais sensíveis na exportação externa (`mode === 'export'`).
 * - Preserva hashes PBKDF2 de usuários apenas dentro do container cifrado AES-256-GCM.
 */
function sanitizeDatabaseForBackup(db, { mode = 'cloud' } = {}) {
  const cloned = JSON.parse(JSON.stringify(db && typeof db === 'object' ? db : {}));

  // Remove eventuais chaves acidentais de ambiente/segredos de runtime
  for (const forbiddenKey of [
    'SUPABASE_SERVICE_ROLE_KEY',
    'JWT_SECRET',
    'CRON_SECRET',
    'BACKUP_ENCRYPTION_KEY',
    'POSTGRES_URL',
    'R2_SECRET_ACCESS_KEY',
    'R2_ACCESS_KEY_ID',
    'env',
    'secrets'
  ]) {
    if (Object.prototype.hasOwnProperty.call(cloned, forbiddenKey)) {
      delete cloned[forbiddenKey];
    }
  }

  if (mode === 'export' && cloned.fiscalConfig && typeof cloned.fiscalConfig === 'object') {
    const rawToken = typeof cloned.fiscalConfig.apiToken === 'string'
      ? cloned.fiscalConfig.apiToken.trim()
      : '';
    if (rawToken && rawToken !== REDACTED_TOKEN) {
      cloned.fiscalConfig = {
        ...cloned.fiscalConfig,
        apiToken: REDACTED_TOKEN
      };
    }
  }

  return cloned;
}

/**
 * Compacta (gzip) e cifra JSON do banco com AES-256-GCM + SHA-256.
 */
function encryptBackupPayload(plainDataOrJson, { passphrase = '' } = {}) {
  const plainJson = typeof plainDataOrJson === 'string'
    ? plainDataOrJson
    : JSON.stringify(plainDataOrJson, null, 2);

  const plainBuffer = Buffer.from(plainJson, 'utf8');
  const plaintextSha256 = computeSha256(plainBuffer);
  const compressed = zlib.gzipSync(plainBuffer, { level: 6 });

  const trimmedPassphrase = typeof passphrase === 'string' ? passphrase.trim() : '';
  const keyMode = trimmedPassphrase ? 'passphrase_pbkdf2' : 'server_env_key';
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const aesKey = deriveEncryptionKey(keyMode, salt, trimmedPassphrase);

  const cipher = crypto.createCipheriv(ALGORITHM, aesKey, iv);
  cipher.setAAD(AAD);
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope = {
    format: ENVELOPE_FORMAT,
    algorithm: ALGORITHM,
    compression: 'gzip',
    keyMode,
    kdf: keyMode === 'passphrase_pbkdf2' ? 'pbkdf2-sha512-100000' : 'hkdf-sha256',
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    plaintextSha256,
    ciphertext: ciphertext.toString('base64')
  };

  const envelopeBuffer = Buffer.from(JSON.stringify(envelope), 'utf8');
  const encryptedSha256 = computeSha256(envelopeBuffer);

  return {
    envelope,
    envelopeBuffer,
    plaintextSha256,
    encryptedSha256,
    keyMode,
    plaintextBytes: plainBuffer.length,
    encryptedBytes: envelopeBuffer.length
  };
}

function parseEnvelope(rawInput) {
  let envelope = rawInput;
  if (Buffer.isBuffer(rawInput) || typeof rawInput === 'string') {
    const rawStr = Buffer.isBuffer(rawInput) ? rawInput.toString('utf8') : rawInput;
    envelope = JSON.parse(rawStr);
  }
  if (!envelope || typeof envelope !== 'object' || envelope.format !== ENVELOPE_FORMAT) {
    const err = new Error('Formato de arquivo criptografado inválido ou não reconhecido.');
    err.code = 'INVALID_ENCRYPTED_BACKUP';
    err.statusCode = 400;
    throw err;
  }
  if (envelope.algorithm !== ALGORITHM) {
    const err = new Error('Algoritmo de criptografia não suportado.');
    err.code = 'UNSUPPORTED_BACKUP_ALGORITHM';
    err.statusCode = 400;
    throw err;
  }
  return envelope;
}

/**
 * Descriptografa, descompacta e valida checksum SHA-256 de `database.enc`.
 */
function decryptBackupPayload(rawInput, { passphrase = '' } = {}) {
  const envelope = parseEnvelope(rawInput);
  const keyMode = envelope.keyMode === 'passphrase_pbkdf2' ? 'passphrase_pbkdf2' : 'server_env_key';
  const salt = Buffer.from(String(envelope.salt || ''), 'hex');
  const iv = Buffer.from(String(envelope.iv || ''), 'hex');
  const authTag = Buffer.from(String(envelope.authTag || ''), 'hex');
  const ciphertext = Buffer.from(String(envelope.ciphertext || ''), 'base64');

  const aesKey = deriveEncryptionKey(keyMode, salt, typeof passphrase === 'string' ? passphrase.trim() : '');

  let compressed;
  try {
    const decipher = crypto.createDecipheriv(ALGORITHM, aesKey, iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(authTag);
    compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (decryptErr) {
    const err = new Error(
      keyMode === 'passphrase_pbkdf2'
        ? 'Senha incorreta ou arquivo de backup adulterado.'
        : 'Não foi possível descriptografar o backup com a chave do servidor ou arquivo adulterado.'
    );
    err.code = 'BACKUP_DECRYPT_FAILED';
    err.statusCode = 400;
    throw err;
  }

  let plainBuffer;
  try {
    plainBuffer = zlib.gunzipSync(compressed);
  } catch {
    const err = new Error('Falha ao descompactar os dados do backup.');
    err.code = 'BACKUP_DECOMPRESS_FAILED';
    err.statusCode = 400;
    throw err;
  }

  const computedPlainSha = computeSha256(plainBuffer);
  if (envelope.plaintextSha256 && computedPlainSha !== envelope.plaintextSha256) {
    const err = new Error('Falha de integridade SHA-256 após descriptografia do backup.');
    err.code = 'BACKUP_CHECKSUM_MISMATCH';
    err.statusCode = 400;
    throw err;
  }

  const data = JSON.parse(plainBuffer.toString('utf8'));
  return {
    data,
    plaintextSha256: computedPlainSha,
    keyMode
  };
}

module.exports = {
  ENVELOPE_FORMAT,
  ALGORITHM,
  REDACTED_TOKEN,
  hasMasterEncryptionKeyConfigured,
  computeSha256,
  sanitizeDatabaseForBackup,
  encryptBackupPayload,
  decryptBackupPayload,
  parseEnvelope
};
