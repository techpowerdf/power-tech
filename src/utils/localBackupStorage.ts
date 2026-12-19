export type DirectoryPermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unconfigured';

export interface LocalBackupSaveInfo {
  backupId: string;
  fileName: string;
  folderName: string;
  sizeBytes: number;
  savedAt: string;
  status: 'sucesso' | 'erro';
  error?: string;
  method?: 'directory_picker' | 'save_picker' | 'browser_download';
}

export interface LocalBackupClientState {
  supportedDirectoryPicker: boolean;
  supportedSavePicker: boolean;
  hasDefaultFolder: boolean;
  defaultFolderName: string;
  permissionState: DirectoryPermissionState;
  syncedBackupIds: string[];
  lastSaveInfo: LocalBackupSaveInfo | null;
}

const DB_NAME = 'powertech-backup-fs-v1';
const STORE_NAME = 'kv';
const KEY_DIR_HANDLE = 'defaultDirectoryHandle';
const KEY_DIR_NAME = 'defaultDirectoryName';
const KEY_SYNCED_IDS = 'syncedBackupIds';
const KEY_LAST_SAVE = 'lastLocalSaveInfo';

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

export function supportsSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showSaveFilePicker === 'function';
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T = any>(key: string): Promise<T | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
    }
  });
}

async function idbSet(key: string, value: any): Promise<boolean> {
  const db = await openIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
    }
  });
}

export async function queryHandlePermission(handle: any): Promise<DirectoryPermissionState> {
  if (!handle || typeof handle.queryPermission !== 'function') {
    return supportsDirectoryPicker() ? 'unconfigured' : 'unsupported';
  }
  try {
    const state = await handle.queryPermission({ mode: 'readwrite' });
    if (state === 'granted' || state === 'prompt' || state === 'denied') {
      return state;
    }
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestHandlePermission(handle: any): Promise<DirectoryPermissionState> {
  if (!handle || typeof handle.requestPermission !== 'function') {
    return supportsDirectoryPicker() ? 'unconfigured' : 'unsupported';
  }
  try {
    const state = await handle.requestPermission({ mode: 'readwrite' });
    if (state === 'granted' || state === 'prompt' || state === 'denied') {
      return state;
    }
    return 'denied';
  } catch {
    return 'denied';
  }
}

export async function getDefaultDirectoryHandle(): Promise<any | null> {
  return idbGet<any>(KEY_DIR_HANDLE);
}

export async function getSyncedBackupIds(): Promise<string[]> {
  const ids = await idbGet<string[]>(KEY_SYNCED_IDS);
  return Array.isArray(ids) ? ids : [];
}

export async function markBackupIdSynced(backupId: string, saveInfo: LocalBackupSaveInfo): Promise<void> {
  if (backupId) {
    const current = await getSyncedBackupIds();
    const next = [backupId, ...current.filter((id) => id !== backupId)].slice(0, 120);
    await idbSet(KEY_SYNCED_IDS, next);
  }
  await idbSet(KEY_LAST_SAVE, saveInfo);
}

export async function recordLocalSaveFailure(saveInfo: LocalBackupSaveInfo): Promise<void> {
  await idbSet(KEY_LAST_SAVE, saveInfo);
}

export async function loadLocalBackupClientState(): Promise<LocalBackupClientState> {
  const dirPicker = supportsDirectoryPicker();
  const savePicker = supportsSaveFilePicker();
  const handle = await getDefaultDirectoryHandle();
  const storedName = (await idbGet<string>(KEY_DIR_NAME)) || '';
  const syncedBackupIds = await getSyncedBackupIds();
  const lastSaveInfo = await idbGet<LocalBackupSaveInfo>(KEY_LAST_SAVE);

  let permissionState: DirectoryPermissionState = 'unsupported';
  if (dirPicker) {
    permissionState = handle ? await queryHandlePermission(handle) : 'unconfigured';
  }

  return {
    supportedDirectoryPicker: dirPicker,
    supportedSavePicker: savePicker,
    hasDefaultFolder: Boolean(handle),
    defaultFolderName: handle?.name || storedName || '',
    permissionState,
    syncedBackupIds,
    lastSaveInfo
  };
}

export async function pickAndPersistDefaultDirectory(): Promise<{
  handle: any;
  folderName: string;
  permissionState: DirectoryPermissionState;
}> {
  if (!supportsDirectoryPicker()) {
    throw new Error('Este navegador não suporta seleção persistente de pasta local (use download padrão).');
  }
  const handle = await (window as any).showDirectoryPicker({
    id: 'powertech-backup-default',
    mode: 'readwrite'
  });
  let permissionState = await queryHandlePermission(handle);
  if (permissionState !== 'granted') {
    permissionState = await requestHandlePermission(handle);
  }
  if (permissionState !== 'granted') {
    throw new Error('Permissão de gravação na pasta escolhida não foi concedida.');
  }
  await idbSet(KEY_DIR_HANDLE, handle);
  await idbSet(KEY_DIR_NAME, handle.name || 'Pasta Padrão');
  return {
    handle,
    folderName: handle.name || 'Pasta Padrão',
    permissionState
  };
}

export async function reauthorizeDefaultDirectory(): Promise<{
  granted: boolean;
  folderName: string;
  permissionState: DirectoryPermissionState;
}> {
  const handle = await getDefaultDirectoryHandle();
  if (!handle) {
    return {
      granted: false,
      folderName: '',
      permissionState: supportsDirectoryPicker() ? 'unconfigured' : 'unsupported'
    };
  }
  const permissionState = await requestHandlePermission(handle);
  return {
    granted: permissionState === 'granted',
    folderName: handle.name || '',
    permissionState
  };
}

export async function writeBlobToDirectoryHandle(dirHandle: any, fileName: string, blob: Blob): Promise<void> {
  const safeFileName = fileName.replace(/[\\/:*?"<>|]/g, '_');
  const fileHandle = await dirHandle.getFileHandle(safeFileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export function triggerBrowserDownload(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, 1500);
}

export async function saveBlobUsingOtherLocation(fileName: string, blob: Blob): Promise<{
  method: 'save_picker' | 'browser_download';
  locationLabel: string;
}> {
  if (supportsSaveFilePicker()) {
    const fileHandle = await (window as any).showSaveFilePicker({
      suggestedName: fileName,
      types: [
        {
          description: 'Backup Criptografado Power Tech (.zip)',
          accept: { 'application/zip': ['.zip'] }
        }
      ]
    });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return {
      method: 'save_picker',
      locationLabel: fileHandle.name || fileName
    };
  }

  triggerBrowserDownload(fileName, blob);
  return {
    method: 'browser_download',
    locationLabel: 'Downloads do Navegador'
  };
}
