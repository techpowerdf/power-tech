import React, { useState, useEffect } from 'react';
import {
  DatabaseBackup,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  Download,
  RotateCcw,
  Lock,
  Upload,
  X,
  KeyRound,
  FileArchive
} from 'lucide-react';
import { api } from '../../services/api';
import {
  BackupHistoryItem,
  BackupInspectResult,
  CloudBackupStatusSummary
} from '../../types';
import {
  LocalBackupClientState,
  getDefaultDirectoryHandle,
  markBackupIdSynced,
  pickAndPersistDefaultDirectory,
  queryHandlePermission,
  recordLocalSaveFailure,
  reauthorizeDefaultDirectory,
  saveBlobUsingOtherLocation,
  triggerBrowserDownload,
  writeBlobToDirectoryHandle
} from '../../utils/localBackupStorage';

interface ManualBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  localState: LocalBackupClientState;
  onCompleted: (feedback: { type: 'success' | 'error'; message: string }) => Promise<void> | void;
  onRefreshLocalState: () => Promise<void>;
}

export const ManualBackupModal: React.FC<ManualBackupModalProps> = ({
  isOpen,
  onClose,
  localState,
  onCompleted,
  onRefreshLocalState
}) => {
  const [passphrase, setPassphrase] = useState('');
  const [includeMedia, setIncludeMedia] = useState(true);
  const [busyMode, setBusyMode] = useState<'default' | 'other' | 'cloud' | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setModalError(null);
      setBusyMode(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const formatKb = (bytes: number) => `${(Math.max(0, Number(bytes || 0)) / 1024).toFixed(1)} KB`;

  const handleRunCloudAndDownload = async (mode: 'default' | 'other' | 'cloud') => {
    setBusyMode(mode);
    setModalError(null);
    try {
      const cloudRes = await api.runBackupNow();
      if (!cloudRes?.success || !cloudRes.backupId) {
        throw new Error(cloudRes?.message || 'Não foi possível gerar snapshot em nuvem.');
      }

      if (mode === 'cloud') {
        await onCompleted({
          type: 'success',
          message: `Snapshot "${cloudRes.fileName}" salvo com AES-256-GCM no bucket privado da nuvem (${formatKb(cloudRes.size)}).`
        });
        onClose();
        return;
      }

      const exported = await api.exportBackupZip({
        backupId: cloudRes.backupId,
        passphrase: passphrase.trim() || undefined,
        includeMedia
      });

      if (mode === 'default') {
        let dirHandle = await getDefaultDirectoryHandle();
        let folderName = localState.defaultFolderName || 'Downloads do Navegador';

        if (localState.supportedDirectoryPicker) {
          if (!dirHandle) {
            const picked = await pickAndPersistDefaultDirectory();
            dirHandle = picked.handle;
            folderName = picked.folderName;
          } else {
            const perm = await queryHandlePermission(dirHandle);
            if (perm !== 'granted') {
              const reauth = await reauthorizeDefaultDirectory();
              if (!reauth.granted) {
                throw new Error('Permissão para gravar na pasta padrão foi negada ou cancelada.');
              }
              folderName = reauth.folderName || folderName;
            }
          }

          await writeBlobToDirectoryHandle(dirHandle, exported.fileName, exported.blob);
          await markBackupIdSynced(exported.backupId, {
            backupId: exported.backupId,
            fileName: exported.fileName,
            folderName,
            sizeBytes: exported.blob.size,
            savedAt: new Date().toISOString(),
            status: 'sucesso',
            method: 'directory_picker'
          });
          await api.recordLocalSync({
            backupId: exported.backupId,
            folderName,
            status: 'sucesso',
            fileName: exported.fileName,
            sizeBytes: exported.blob.size
          });
          await onRefreshLocalState();
          await onCompleted({
            type: 'success',
            message: `Backup salvo na nuvem e copiado para a pasta padrão "${folderName}" (${exported.fileName} — ${formatKb(exported.blob.size)}).`
          });
          onClose();
          return;
        }

        // Navegador sem File System Access API -> download explícito transparente
        triggerBrowserDownload(exported.fileName, exported.blob);
        await markBackupIdSynced(exported.backupId, {
          backupId: exported.backupId,
          fileName: exported.fileName,
          folderName: 'Downloads do Navegador',
          sizeBytes: exported.blob.size,
          savedAt: new Date().toISOString(),
          status: 'sucesso',
          method: 'browser_download'
        });
        await api.recordLocalSync({
          backupId: exported.backupId,
          folderName: 'Downloads do Navegador',
          status: 'sucesso',
          fileName: exported.fileName,
          sizeBytes: exported.blob.size
        });
        await onRefreshLocalState();
        await onCompleted({
          type: 'success',
          message: `Snapshot salvo na nuvem e download iniciado pelo navegador (${exported.fileName}).`
        });
        onClose();
        return;
      }

      // Escolher outro local
      const savedOther = await saveBlobUsingOtherLocation(exported.fileName, exported.blob);
      await markBackupIdSynced(exported.backupId, {
        backupId: exported.backupId,
        fileName: exported.fileName,
        folderName: savedOther.locationLabel,
        sizeBytes: exported.blob.size,
        savedAt: new Date().toISOString(),
        status: 'sucesso',
        method: savedOther.method
      });
      await api.recordLocalSync({
        backupId: exported.backupId,
        folderName: savedOther.locationLabel,
        status: 'sucesso',
        fileName: exported.fileName,
        sizeBytes: exported.blob.size
      });
      await onRefreshLocalState();
      await onCompleted({
        type: 'success',
        message: `Backup salvo na nuvem e exportado para "${savedOther.locationLabel}" (${formatKb(exported.blob.size)}).`
      });
      onClose();
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setModalError('Seleção de pasta ou arquivo cancelada pelo usuário. O snapshot na nuvem permanece preservado.');
      } else {
        const msg = err?.message || 'Erro ao gerar backup manual.';
        setModalError(msg);
        await recordLocalSaveFailure({
          backupId: '',
          fileName: '',
          folderName: localState.defaultFolderName || 'Local',
          sizeBytes: 0,
          savedAt: new Date().toISOString(),
          status: 'erro',
          error: msg
        }).catch(() => {});
      }
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400">
              <DatabaseBackup className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Gerar Backup Manual Completo</h3>
              <p className="text-[11px] text-slate-400">
                Salva snapshot criptografado (AES-256-GCM) na nuvem e exporta pacote .zip
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busyMode !== null}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
            <label className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-blue-400" />
              Senha adicional para exportação (opcional)
            </label>
            <input
              type="password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder="Deixe vazio para usar apenas a chave segura do servidor"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-blue-500 focus:outline-none"
            />
            <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={includeMedia}
                onChange={(e) => setIncludeMedia(e.target.checked)}
                className="rounded border-slate-700 text-blue-600"
              />
              Incluir fotos de OS e comprovantes de despesas no arquivo .zip (até 20 MB inline)
            </label>
          </div>

          {modalError && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{modalError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleRunCloudAndDownload('default')}
              disabled={busyMode !== null}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600/15 hover:bg-emerald-600/25 p-4 text-left transition disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-emerald-300 font-bold text-xs">
                <FolderOpen className="w-4 h-4" />
                <span>{busyMode === 'default' ? 'Salvando...' : 'Usar diretório padrão'}</span>
              </div>
              <span className="text-[11px] text-slate-300">
                {localState.supportedDirectoryPicker
                  ? localState.hasDefaultFolder
                    ? `Pasta: "${localState.defaultFolderName}" (${localState.permissionState === 'granted' ? 'permissão ativa' : 'solicitará autorização'})`
                    : 'Selecionar e memorizar pasta padrão deste PC'
                  : 'Baixar pelo navegador (sem suporte a pasta fixa)'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleRunCloudAndDownload('other')}
              disabled={busyMode !== null}
              className="flex flex-col items-start gap-1.5 rounded-xl border border-blue-500/40 bg-blue-600/15 hover:bg-blue-600/25 p-4 text-left transition disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-blue-300 font-bold text-xs">
                <Download className="w-4 h-4" />
                <span>{busyMode === 'other' ? 'Exportando...' : 'Escolher outro local'}</span>
              </div>
              <span className="text-[11px] text-slate-300">
                {localState.supportedSavePicker
                  ? 'Escolher onde gravar (Pen Drive, OneDrive ou outra pasta)'
                  : 'Baixar arquivo .zip na pasta Downloads'}
              </span>
            </button>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={() => handleRunCloudAndDownload('cloud')}
              disabled={busyMode !== null}
              className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 underline underline-offset-2 disabled:opacity-50"
            >
              {busyMode === 'cloud' ? 'Gerando snapshot...' : 'Gerar somente snapshot na nuvem (sem baixar)'}
            </button>
            <button
              type="button"
              onClick={onClose}
              disabled={busyMode !== null}
              className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface RestoreBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  cloudStatus: CloudBackupStatusSummary | null;
  history: BackupHistoryItem[];
  initialBackupId?: string | null;
  onRestoreBackup: (
    target: {
      source?: 'cloud' | 'upload' | 'path';
      backupId?: string;
      fileBase64?: string;
      fileName?: string;
      passphrase?: string;
    },
    adminPassword?: string
  ) => Promise<any>;
}

export const RestoreBackupModal: React.FC<RestoreBackupModalProps> = ({
  isOpen,
  onClose,
  cloudStatus,
  history,
  initialBackupId,
  onRestoreBackup
}) => {
  const [sourceMode, setSourceMode] = useState<'cloud' | 'upload'>('cloud');
  const [selectedBackupId, setSelectedBackupId] = useState<string>('');
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedBase64, setUploadedBase64] = useState<string>('');
  const [passphrase, setPassphrase] = useState<string>('');
  const [adminPassword, setAdminPassword] = useState<string>('');
  const [confirmedUnderstand, setConfirmedUnderstand] = useState<boolean>(false);
  const [inspectResult, setInspectResult] = useState<BackupInspectResult | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const validSnapshots = history.filter(
    (item) => item && item.status === 'sucesso' && item.supabaseStatus === 'sucesso'
  );

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setInspectResult(null);
    setAdminPassword('');
    setPassphrase('');
    setConfirmedUnderstand(false);
    if (initialBackupId) {
      setSourceMode('cloud');
      setSelectedBackupId(initialBackupId);
    } else if (validSnapshots[0]?.id) {
      setSelectedBackupId(validSnapshots[0].id);
    }
  }, [isOpen, initialBackupId]);

  if (!isOpen) return null;

  const restoreBlocked = cloudStatus ? !cloudStatus.restoreAllowed : false;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setInspectResult(null);
    setErrorMsg(null);
    if (!file) {
      setUploadedFileName('');
      setUploadedBase64('');
      return;
    }
    setUploadedFileName(file.name);
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    setUploadedBase64(btoa(binary));
  };

  const handleInspect = async () => {
    setIsInspecting(true);
    setErrorMsg(null);
    setInspectResult(null);
    try {
      const payload =
        sourceMode === 'cloud'
          ? { source: 'cloud' as const, backupId: selectedBackupId, passphrase: passphrase.trim() || undefined }
          : { source: 'upload' as const, fileBase64: uploadedBase64, fileName: uploadedFileName, passphrase: passphrase.trim() || undefined };
      const res = await api.inspectBackup(payload);
      setInspectResult(res);
      if (res.requiresPassphrase) {
        setErrorMsg('Este backup requer a senha definida na exportação para descriptografar e validar.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Falha ao validar arquivo de backup.');
    } finally {
      setIsInspecting(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!inspectResult?.valid) return;
    setIsRestoring(true);
    setErrorMsg(null);
    try {
      const target =
        sourceMode === 'cloud'
          ? { source: 'cloud' as const, backupId: selectedBackupId, passphrase: passphrase.trim() || undefined }
          : { source: 'upload' as const, fileBase64: uploadedBase64, fileName: uploadedFileName, passphrase: passphrase.trim() || undefined };
      const res = await onRestoreBackup(target, adminPassword);
      if (!res?.success) {
        throw new Error(res?.error || 'Falha ao restaurar sistema.');
      }
      alert(`${res.message}\nSnapshot preventivo: ${res.safetyCopy || 'salvo'}`);
      window.location.reload();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro ao restaurar backup.');
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Restauração Segura do Sistema</h3>
              <p className="text-[11px] text-slate-400">
                Validação SHA-256 + snapshot preventivo automático antes de restaurar
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isRestoring}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {restoreBlocked && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
              <strong>Restauração bloqueada em produção:</strong> Nesta etapa, os testes de restauração estão restritos ao ambiente de homologação.
            </div>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setSourceMode('cloud');
                setInspectResult(null);
                setErrorMsg(null);
              }}
              className={`flex-1 py-2 px-3 rounded-xl border text-xs font-bold transition ${
                sourceMode === 'cloud'
                  ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                  : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              Snapshot da Nuvem (Supabase)
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode('upload');
                setInspectResult(null);
                setErrorMsg(null);
              }}
              className={`flex-1 py-2 px-3 rounded-xl border text-xs font-bold transition ${
                sourceMode === 'upload'
                  ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                  : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              Enviar Arquivo (.zip / .enc / .json)
            </button>
          </div>

          {sourceMode === 'cloud' ? (
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300">Selecione o Snapshot na Nuvem:</label>
              <select
                value={selectedBackupId}
                onChange={(e) => {
                  setSelectedBackupId(e.target.value);
                  setInspectResult(null);
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {validSnapshots.length === 0 && <option value="">Nenhum snapshot em nuvem encontrado</option>}
                {validSnapshots.map((s) => (
                  <option key={s.id} value={s.id}>
                    {new Date(s.createdAt).toLocaleString('pt-BR')} — {s.fileName} ({(s.fileSizeBytes / 1024).toFixed(1)} KB)
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">Arquivo de Backup:</label>
              <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-4 cursor-pointer hover:border-blue-500/60 transition">
                <Upload className="w-4 h-4 text-blue-400" />
                <span className="text-xs text-slate-300">
                  {uploadedFileName ? `Selecionado: ${uploadedFileName}` : 'Clique para selecionar arquivo .zip, .enc ou .json'}
                </span>
                <input type="file" accept=".zip,.enc,.json" onChange={handleFileChange} className="hidden" />
              </label>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                Senha do arquivo (se foi protegido na exportação):
              </label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Opcional"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleInspect}
                disabled={
                  restoreBlocked ||
                  isInspecting ||
                  (sourceMode === 'cloud' ? !selectedBackupId : !uploadedBase64)
                }
                className="w-full py-2 px-4 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-bold text-white transition disabled:opacity-50"
              >
                {isInspecting ? 'Validando SHA-256...' : '1. Validar Integridade e Pré-visualizar'}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {inspectResult?.valid && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Integridade SHA-256 Validada ({inspectResult.format})
                </span>
                <span className="text-[11px] font-mono text-slate-300">
                  {inspectResult.checksumSha256?.slice(0, 14)}...
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-lg bg-slate-950/60 p-2">
                  <span className="text-slate-400 block">Ordens de Serviço</span>
                  <strong className="text-white">{inspectResult.collections?.workOrders ?? 0}</strong>
                </div>
                <div className="rounded-lg bg-slate-950/60 p-2">
                  <span className="text-slate-400 block">Vendas / Orçamentos</span>
                  <strong className="text-white">
                    {inspectResult.collections?.sales ?? 0} / {inspectResult.collections?.quotes ?? 0}
                  </strong>
                </div>
                <div className="rounded-lg bg-slate-950/60 p-2">
                  <span className="text-slate-400 block">Clientes / Produtos</span>
                  <strong className="text-white">
                    {inspectResult.collections?.customers ?? 0} / {inspectResult.collections?.products ?? 0}
                  </strong>
                </div>
                <div className="rounded-lg bg-slate-950/60 p-2">
                  <span className="text-slate-400 block">InfinitePay / Mídias</span>
                  <strong className="text-white">
                    {inspectResult.collections?.infinitePayTransactions ?? 0} / {inspectResult.mediaTotalFiles ?? 0}
                  </strong>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-emerald-500/20">
                <label className="flex items-start gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmedUnderstand}
                    onChange={(e) => setConfirmedUnderstand(e.target.checked)}
                    className="mt-0.5 rounded border-slate-700 text-amber-500"
                  />
                  <span>
                    Confirmo a restauração dos dados acima. Um snapshot preventivo do estado atual será gravado antes da substituição.
                  </span>
                </label>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="w-3.5 h-3.5 text-amber-400 absolute left-3 top-2.5" />
                    <input
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Digite a senha do administrador para confirmar"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 pl-9 pr-3 py-2 text-xs text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleConfirmRestore}
                    disabled={!confirmedUnderstand || !adminPassword.trim() || isRestoring || restoreBlocked}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-bold text-white transition disabled:opacity-50"
                  >
                    {isRestoring ? 'Restaurando...' : '2. Confirmar Restauração'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
