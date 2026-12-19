const {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand
} = require('@aws-sdk/client-s3');

let testR2ClientOverride = null;

function setR2ClientForTesting(client) {
  testR2ClientOverride = client || null;
}

function isMissingOrPlaceholder(val) {
  if (!val || typeof val !== 'string') return true;
  const trimmed = val.trim();
  return !trimmed || /COLE_AQUI|PREENCHER|PLACEHOLDER|^<.*>$/i.test(trimmed);
}

/**
 * Lê configurações Cloudflare R2 do ambiente sem expor segredos.
 * Permanecerá com status `nao_configurado` até todas as credenciais serem fornecidas.
 */
function getR2Config() {
  const accountId = typeof process.env.R2_ACCOUNT_ID === 'string' ? process.env.R2_ACCOUNT_ID.trim() : '';
  const bucket = typeof process.env.R2_BUCKET === 'string' ? process.env.R2_BUCKET.trim() : '';
  const accessKeyId = typeof process.env.R2_ACCESS_KEY_ID === 'string' ? process.env.R2_ACCESS_KEY_ID.trim() : '';
  const secretAccessKey = typeof process.env.R2_SECRET_ACCESS_KEY === 'string' ? process.env.R2_SECRET_ACCESS_KEY.trim() : '';
  const customEndpoint = typeof process.env.R2_ENDPOINT === 'string' ? process.env.R2_ENDPOINT.trim() : '';

  const missingKeys = [];
  if (isMissingOrPlaceholder(accountId) && isMissingOrPlaceholder(customEndpoint)) missingKeys.push('R2_ACCOUNT_ID');
  if (isMissingOrPlaceholder(bucket)) missingKeys.push('R2_BUCKET');
  if (isMissingOrPlaceholder(accessKeyId)) missingKeys.push('R2_ACCESS_KEY_ID');
  if (isMissingOrPlaceholder(secretAccessKey)) missingKeys.push('R2_SECRET_ACCESS_KEY');

  const configured = missingKeys.length === 0;
  const endpoint = !isMissingOrPlaceholder(customEndpoint)
    ? customEndpoint
    : (!isMissingOrPlaceholder(accountId) ? `https://${accountId}.r2.cloudflarestorage.com` : '');

  return {
    configured,
    status: configured ? 'configurado' : 'nao_configurado',
    bucket: configured ? bucket : '',
    endpoint: configured ? endpoint : '',
    accessKeyId: configured ? accessKeyId : '',
    secretAccessKey: configured ? secretAccessKey : '',
    missingKeys
  };
}

function getR2Client() {
  if (testR2ClientOverride) {
    return {
      client: testR2ClientOverride,
      bucket: process.env.R2_BUCKET || 'powertech-r2-test'
    };
  }
  const cfg = getR2Config();
  if (!cfg.configured) return null;

  const client = new S3Client({
    region: 'auto',
    endpoint: cfg.endpoint,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey
    }
  });
  return { client, bucket: cfg.bucket };
}

async function objectExistsInR2(client, bucket, key) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (err) {
    const code = err?.name || err?.Code || '';
    const status = err?.$metadata?.httpStatusCode;
    if (status === 404 || code === 'NotFound' || code === 'NoSuchKey') {
      return false;
    }
    throw err;
  }
}

/**
 * Replica snapshot e novos objetos de mídia no Cloudflare R2.
 * Quando credenciais não estão configuradas, retorna `nao_configurado` sem efetuar conexões externas.
 */
async function replicateBackupToR2({
  backupId,
  manifestBuffer,
  databaseEncBuffer,
  checksumBuffer,
  mediaUploads = [],
  timeBudgetMs = 4500
}) {
  const cfg = getR2Config();
  if (!cfg.configured && !testR2ClientOverride) {
    return {
      r2Status: 'nao_configurado',
      replicated: false,
      uploadedMediaCount: 0,
      message: 'Cloudflare R2 não configurado (aguardando credenciais R2_*).'
    };
  }

  const resolved = getR2Client();
  if (!resolved) {
    return {
      r2Status: 'nao_configurado',
      replicated: false,
      uploadedMediaCount: 0,
      message: 'Cloudflare R2 não configurado.'
    };
  }

  const { client, bucket } = resolved;
  const startedAt = Date.now();

  try {
    const prefix = `snapshots/${backupId}`;
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: `${prefix}/manifest.json`,
      Body: manifestBuffer,
      ContentType: 'application/json'
    }));
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: `${prefix}/database.enc`,
      Body: databaseEncBuffer,
      ContentType: 'application/json'
    }));
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: `${prefix}/checksum.sha256`,
      Body: checksumBuffer,
      ContentType: 'text/plain; charset=utf-8'
    }));

    let uploadedMediaCount = 0;
    for (const media of mediaUploads) {
      if (Date.now() - startedAt > timeBudgetMs) break;
      const mirrorKey = `media-mirror/${media.bucket}/${media.storagePath}`;
      const exists = await objectExistsInR2(client, bucket, mirrorKey);
      if (!exists && media.buffer) {
        await client.send(new PutObjectCommand({
          Bucket: bucket,
          Key: mirrorKey,
          Body: media.buffer,
          ContentType: media.contentType || 'application/octet-stream'
        }));
        uploadedMediaCount++;
      }
    }

    return {
      r2Status: 'sucesso',
      replicated: true,
      uploadedMediaCount,
      message: `Snapshot replicado no Cloudflare R2 (${bucket}).`
    };
  } catch (err) {
    return {
      r2Status: 'erro',
      replicated: false,
      uploadedMediaCount: 0,
      message: err?.message ? String(err.message).slice(0, 240) : 'Falha ao replicar backup no Cloudflare R2.'
    };
  }
}

async function cleanupOldR2Snapshots(staleBackupIds = []) {
  if (!Array.isArray(staleBackupIds) || staleBackupIds.length === 0) return { deleted: 0 };
  const resolved = getR2Client();
  if (!resolved) return { deleted: 0, skipped: true };

  const { client, bucket } = resolved;
  let deleted = 0;
  for (const id of staleBackupIds) {
    try {
      const listed = await client.send(new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: `snapshots/${id}/`
      }));
      const objs = (listed?.Contents || []).map((c) => ({ Key: c.Key })).filter((o) => o.Key);
      if (objs.length > 0) {
        await client.send(new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objs, Quiet: true }
        }));
        deleted += objs.length;
      }
    } catch (err) {
      console.warn(`[R2Backup] Falha ao remover snapshot expirado ${id}:`, err?.message || err);
    }
  }
  return { deleted };
}

async function streamBodyToBuffer(body) {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) return body;
  if (typeof body.transformToByteArray === 'function') {
    const arr = await body.transformToByteArray();
    return Buffer.from(arr);
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function downloadR2Object(key) {
  const resolved = getR2Client();
  if (!resolved) {
    throw new Error('Cloudflare R2 não configurado.');
  }
  const res = await resolved.client.send(new GetObjectCommand({
    Bucket: resolved.bucket,
    Key: key
  }));
  return streamBodyToBuffer(res.Body);
}

module.exports = {
  getR2Config,
  replicateBackupToR2,
  cleanupOldR2Snapshots,
  downloadR2Object,
  setR2ClientForTesting
};
