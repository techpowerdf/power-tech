/**
 * Servidor de Armazenamento Seguro de Comprovantes de Despesas
 * Power Tech Gestão - Módulo Financeiro
 * 
 * Suporta dois modos transparentes de operação:
 * 1. Supabase Storage (Produção / Vercel Serverless):
 *    - Bucket PRIVADO (acesso autenticado via SUPABASE_SERVICE_ROLE_KEY)
 *    - Suporta bucket customizado 'expense-receipts' com fallback seguro para 'work-order-photos' (subpasta receipts/)
 *    - Streaming / proxy autenticado via backend com verificação estrita de JWT
 *    - Bloqueio estrito de acesso sem autenticação
 * 2. Armazenamento Local Seguro (Contingência / Desenvolvimento Local):
 *    - Diretório seguro em data/uploads/receipts/
 *    - Streaming autenticado via endpoint interno com verificação de JWT
 *    - Sanitização de caminhos (Path Traversal Protection)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isSupabaseConfigured, getSupabaseClient } = require('./supabaseService');
const { DATA_DIR } = require('./db');

function getPrimaryReceiptsBucket() {
  const configured = typeof process.env.SUPABASE_RECEIPTS_BUCKET === 'string'
    ? process.env.SUPABASE_RECEIPTS_BUCKET.trim()
    : '';
  return configured || 'expense-receipts';
}

function getFallbackReceiptsBucket() {
  const configured = typeof process.env.SUPABASE_PHOTOS_BUCKET === 'string'
    ? process.env.SUPABASE_PHOTOS_BUCKET.trim()
    : '';
  return configured || 'work-order-photos';
}

const LOCAL_RECEIPTS_DIR = path.join(DATA_DIR, 'uploads', 'receipts');

// Garante existência do diretório local
try {
  if (!fs.existsSync(LOCAL_RECEIPTS_DIR)) {
    fs.mkdirSync(LOCAL_RECEIPTS_DIR, { recursive: true });
  }
} catch (e) {
  // Ignora se não puder criar imediatamente
}

// Flag de simulação para testes automatizados controlados
let simulatedStorageFailure = false;
let simulatedErrorMessage = 'Falha simulada no serviço de armazenamento remoto de comprovantes.';

function setStorageFailureSimulation(enabled, customMessage) {
  simulatedStorageFailure = Boolean(enabled);
  if (customMessage) {
    simulatedErrorMessage = String(customMessage);
  }
}

/**
 * Sanitiza mensagens de erro para evitar vazamento de credenciais
 */
function sanitizeErrorMessage(rawMessage) {
  if (!rawMessage) return 'Erro desconhecido';
  let clean = String(rawMessage);
  clean = clean.replace(/eyJ[a-zA-Z0-9_\-\.]+/g, '[TOKEN_REDACTED]');
  clean = clean.replace(/Bearer\s+[a-zA-Z0-9_\-\.]+/gi, 'Bearer [TOKEN_REDACTED]');
  clean = clean.replace(/(?:apikey|key|token|secret|password|auth)=([^&\s]+)/gi, '$1=[REDACTED]');
  clean = clean.replace(/postgres(?:ql)?:\/\/[^@\s]+@[^\s]+/gi, 'postgresql://[REDACTED_DB_URL]');
  clean = clean.replace(/https:\/\/[a-z0-9_-]+\.supabase\.co[^\s]*/gi, 'https://[SUPABASE_HOST]');
  return clean.slice(0, 300).trim();
}

/**
 * Extensões e tipos MIME estritamente permitidos para comprovantes
 */
const ALLOWED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];

const ALLOWED_MIME_TYPES = {
  '.jpg': ['image/jpeg', 'image/pjpeg', 'image/jpg'],
  '.png': ['image/png', 'image/x-png'],
  '.webp': ['image/webp'],
  '.pdf': ['application/pdf', 'application/x-pdf']
};

/**
 * Detecta a assinatura real do arquivo (Magic Numbers / File Signatures) a partir dos bytes iniciais
 * Garante que arquivos executáveis ou scripts renomeados não passem na validação
 */
function detectBufferSignature(buffer) {
  if (!buffer || buffer.length < 4) return null;

  // JPEG / JPG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { ext: '.jpg', canonicalMime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4E &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0D &&
    buffer[5] === 0x0A &&
    buffer[6] === 0x1A &&
    buffer[7] === 0x0A
  ) {
    return { ext: '.png', canonicalMime: 'image/png' };
  }

  // WebP: RIFF (bytes 0-3) e WEBP (bytes 8-11)
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 && // 'RIFF'
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50 // 'WEBP'
  ) {
    return { ext: '.webp', canonicalMime: 'image/webp' };
  }

  // PDF: %PDF- (bytes 0-4: 0x25, 0x50, 0x44, 0x46, 0x2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2D
  ) {
    return { ext: '.pdf', canonicalMime: 'application/pdf' };
  }

  return null;
}

/**
 * Valida a extensão do arquivo e rejeita qualquer formato não permitido.
 * NUNCA converte extensões proibidas para .jpg.
 */
function validateAndNormalizeExtension(filename) {
  if (!filename || typeof filename !== 'string' || !filename.includes('.')) {
    throw new Error('Extensão de arquivo não identificada. Formatos aceitos: JPG, PNG, WebP e PDF.');
  }
  const ext = path.extname(filename).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    throw new Error(`Extensão de arquivo '${ext}' não permitida. Envie apenas comprovantes em formato JPG, PNG, WebP ou PDF.`);
  }
  return ext === '.jpeg' ? '.jpg' : ext;
}

/**
 * Obtém o MIME type adequado pela extensão
 */
function getReceiptMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  const mimeTypes = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf'
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

/**
 * Salva o arquivo de comprovante (Supabase Storage ou Disco Local)
 * @param {Object} params
 * @param {Buffer} params.buffer
 * @param {string} params.originalName
 * @param {string} [params.mimeType]
 * @param {string} [params.username]
 */
async function saveReceiptFile({ buffer, originalName, mimeType, username }) {
  if (!buffer || buffer.length === 0) {
    throw new Error('Arquivo de comprovante vazio ou inválido.');
  }

  if (buffer.length > 4 * 1024 * 1024) {
    throw new Error('O tamanho do comprovante excede o limite máximo de 4MB.');
  }

  if (simulatedStorageFailure) {
    throw new Error(sanitizeErrorMessage(simulatedErrorMessage));
  }

  // 1. Validação estrita da extensão declarada (rejeita .exe, .js, .html, .bat, etc.)
  const normalizedExt = validateAndNormalizeExtension(originalName);

  // 2. Validação estrita do conteúdo real do arquivo através de Magic Numbers
  const detected = detectBufferSignature(buffer);
  if (!detected) {
    throw new Error('O conteúdo do arquivo é inválido ou corrompido. O arquivo não corresponde a uma imagem ou documento válido (JPG, PNG, WebP ou PDF).');
  }

  // 3. Validação de integridade: a extensão declarada deve coincidir com o tipo real do conteúdo
  if (detected.ext !== normalizedExt) {
    throw new Error(`Incompatibilidade de formato detectada: a extensão declarada (${normalizedExt}) não corresponde ao conteúdo real do arquivo (${detected.ext.replace('.', '').toUpperCase()}).`);
  }

  // 4. Validação do MIME type declarado (se informado)
  if (mimeType && typeof mimeType === 'string') {
    const cleanMime = mimeType.toLowerCase().trim();
    const allowedForExt = ALLOWED_MIME_TYPES[normalizedExt] || [];
    if (!allowedForExt.includes(cleanMime)) {
      throw new Error(`Tipo MIME '${mimeType}' inválido ou incompatível com o formato de arquivo '${normalizedExt}'.`);
    }
  }

  const uniqueName = `rec-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${normalizedExt}`;
  const effectiveMime = detected.canonicalMime;

  const primaryBucket = getPrimaryReceiptsBucket();
  const fallbackBucket = getFallbackReceiptsBucket();

  let savedInCloud = false;
  let activeBucket = primaryBucket;
  let storagePath = `receipts/${uniqueName}`;

  // 1. Armazenamento em Nuvem: Supabase Storage (Produção / Vercel ou quando configurado)
  if (isSupabaseConfigured() || process.env.VERCEL) {
    const supabase = getSupabaseClient();
    if (!supabase || !supabase.storage) {
      throw new Error('Supabase Storage não inicializado ou indisponível.');
    }

    // Tenta upload no bucket primário ('expense-receipts')
    let { error: uploadErr } = await supabase.storage
      .from(primaryBucket)
      .upload(uniqueName, buffer, {
        contentType: effectiveMime,
        upsert: true
      });

    // Se o bucket primário não existir, tenta fallback transparente para 'work-order-photos' com pasta 'receipts/'
    if (uploadErr && uploadErr.message && (uploadErr.message.includes('not found') || uploadErr.message.includes('Bucket'))) {
      const fallbackUpload = await supabase.storage
        .from(fallbackBucket)
        .upload(storagePath, buffer, {
          contentType: effectiveMime,
          upsert: true
        });

      if (fallbackUpload.error) {
        throw new Error(`Falha no upload para Supabase Storage: ${fallbackUpload.error.message}`);
      }
      activeBucket = fallbackBucket;
      uploadErr = null;
    } else if (uploadErr) {
      throw new Error(`Falha no upload para Supabase Storage: ${uploadErr.message}`);
    } else {
      storagePath = uniqueName;
    }

    savedInCloud = true;
  }

  // 2. Armazenamento Local (Desenvolvimento / Contingência local)
  // Sempre grava uma cópia local se não estiver na Vercel para garantir performance e offline
  if (!process.env.VERCEL) {
    try {
      if (!fs.existsSync(LOCAL_RECEIPTS_DIR)) {
        fs.mkdirSync(LOCAL_RECEIPTS_DIR, { recursive: true });
      }
      const localFilePath = path.join(LOCAL_RECEIPTS_DIR, uniqueName);
      fs.writeFileSync(localFilePath, buffer);
    } catch (fsErr) {
      if (!savedInCloud) {
        throw new Error(`Falha ao salvar comprovante no disco local: ${fsErr.message}`);
      }
    }
  }

  return {
    success: true,
    filename: uniqueName,
    receiptUrl: `/api/expenses/receipts/${uniqueName}`,
    size: buffer.length,
    mimeType: effectiveMime,
    savedInCloud,
    storagePath
  };
}

/**
 * Obtém o buffer e metadados do comprovante para streaming seguro
 * @param {string} rawFilename
 */
async function getReceiptFile(rawFilename) {
  const filename = path.basename(rawFilename || '');
  if (!filename) {
    throw new Error('Nome de arquivo inválido.');
  }

  if (simulatedStorageFailure) {
    throw new Error(sanitizeErrorMessage(simulatedErrorMessage));
  }

  const mimeType = getReceiptMimeType(filename);

  // 1. Tenta obter do disco local se o arquivo existir localmente
  const localFilePath = path.join(LOCAL_RECEIPTS_DIR, filename);
  if (fs.existsSync(localFilePath)) {
    const buffer = fs.readFileSync(localFilePath);
    return {
      buffer,
      mimeType,
      size: buffer.length,
      source: 'local'
    };
  }

  // 2. Se não estiver no disco local ou estiver em ambiente serverless Vercel: busca do Supabase Storage
  if (isSupabaseConfigured() || process.env.VERCEL) {
    const supabase = getSupabaseClient();
    if (supabase && supabase.storage) {
      const primaryBucket = getPrimaryReceiptsBucket();
      const fallbackBucket = getFallbackReceiptsBucket();

      // Tenta no bucket primário
      let { data, error } = await supabase.storage.from(primaryBucket).download(filename);

      // Fallback para bucket de fotos na subpasta receipts/
      if (error || !data) {
        const fallbackRes = await supabase.storage.from(fallbackBucket).download(`receipts/${filename}`);
        if (!fallbackRes.error && fallbackRes.data) {
          data = fallbackRes.data;
          error = null;
        }
      }

      if (error || !data) {
        throw new Error('Comprovante não encontrado no armazenamento em nuvem.');
      }

      const arrayBuffer = await data.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      return {
        buffer,
        mimeType,
        size: buffer.length,
        source: 'supabase'
      };
    }
  }

  throw new Error('Comprovante não encontrado.');
}

/**
 * Remove o arquivo de comprovante (Supabase Storage e Disco Local)
 * Verifica se o arquivo está compartilhado com outro registro antes de deletar fisicamente.
 * @param {string} receiptUrlOrName
 * @param {Array} [allOtherExpenses=[]]
 */
async function deleteReceiptFile(receiptUrlOrName, allOtherExpenses = []) {
  if (!receiptUrlOrName || typeof receiptUrlOrName !== 'string') {
    return { success: true, notFound: true };
  }

  const filename = path.basename(receiptUrlOrName.trim());
  if (!filename) {
    return { success: true, notFound: true };
  }

  // Intercepta simulação de falha controlada (para testes automatizados)
  if (simulatedStorageFailure) {
    return {
      success: false,
      error: sanitizeErrorMessage(simulatedErrorMessage)
    };
  }

  // Proteção contra exclusão indevida de arquivos compartilhados:
  // Se outro registro de despesa apontar para o mesmo arquivo, não remove fisicamente
  const isShared = (allOtherExpenses || []).some(
    (e) => e.receiptUrl && path.basename(e.receiptUrl) === filename
  );

  if (isShared) {
    console.log(`[ReceiptStorage] O comprovante ${filename} é referenciado por outras despesas. Arquivo físico mantido.`);
    return { success: true, shared: true };
  }

  let localDeleted = false;
  let cloudDeleted = false;
  let fileError = null;

  // 1. Remove do Supabase Storage
  if (isSupabaseConfigured() || process.env.VERCEL) {
    try {
      const supabase = getSupabaseClient();
      if (supabase && supabase.storage) {
        // Tenta remover no bucket primário e no fallback
        await supabase.storage.from(getPrimaryReceiptsBucket()).remove([filename]);
        await supabase.storage.from(getFallbackReceiptsBucket()).remove([`receipts/${filename}`]);
        cloudDeleted = true;
      }
    } catch (err) {
      console.warn('[ReceiptStorage] Aviso ao remover comprovante do Supabase Storage:', sanitizeErrorMessage(err.message));
      fileError = err.message;
    }
  }

  // 2. Remove do disco local
  try {
    const localFilePath = path.join(LOCAL_RECEIPTS_DIR, filename);
    if (fs.existsSync(localFilePath)) {
      fs.unlinkSync(localFilePath);
      localDeleted = true;
    }
  } catch (err) {
    console.warn('[ReceiptStorage] Aviso ao remover comprovante do disco local:', err.message);
    fileError = err.message;
  }

  return {
    success: true,
    deleted: localDeleted || cloudDeleted,
    fileError: fileError ? sanitizeErrorMessage(fileError) : null
  };
}

module.exports = {
  getPrimaryReceiptsBucket,
  getFallbackReceiptsBucket,
  saveReceiptFile,
  getReceiptFile,
  deleteReceiptFile,
  setStorageFailureSimulation,
  detectBufferSignature,
  validateAndNormalizeExtension,
  ALLOWED_EXTENSIONS,
  ALLOWED_MIME_TYPES,
  LOCAL_RECEIPTS_DIR
};
