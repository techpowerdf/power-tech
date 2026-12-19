import React, { useState, useEffect } from 'react';
import {
  DatabaseBackup,
  ShieldCheck,
  ShieldAlert,
  Cloud,
  HardDrive,
  Clock,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  FolderOpen,
  Save,
  Download,
  RefreshCw,
  FileArchive
} from 'lucide-react';
import {
  BackupSettings,
  BackupHistoryItem,
  CloudBackupStatusSummary
} from '../types';
import { api } from '../services/api';
import {
  LocalBackupClientState,
  loadLocalBackupClientState,
  markBackupIdSynced,
  pickAndPersistDefaultDirectory,
  reauthorizeDefaultDirectory,
  saveBlobUsingOtherLocation
} from '../utils/localBackupStorage';
import { ManualBackupModal, RestoreBackupModal } from './backup/BackupModals';

interface BackupViewProps {
  settings: BackupSettings;
  history: BackupHistoryItem[];
  files: Array<{ fileName: string; filePath: string; size: number; mtime: string; type: string }>;
  cloudStatus: CloudBackupStatusSummary | null;
  onRefreshBackup: () => Promise<void>;
  onRunBackup: (opts?: string | { customDestination?: string; passphrase?: string }) => Promise<any>;
  onUpdateSettings: (settings: Partial<BackupSettings>) => Promise<void>;
  onRestoreBackup: (
    target:
      | string
      | {
          source?: 'cloud' | 'upload' | 'path';
          backupId?: string;
          fileBase64?: string;
          fileName?: string;
          passphrase?: string;
          backupFilePath?: string;
        },
    adminPassword?: string
  ) => Promise<any>;
}

const formatKb = (bytes?: number) => {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / 1024).toFixed(1)} KB`;
};

const renderSupabaseBadge = (item: BackupHistoryItem) => {
  if (item.supabaseStatus === 'sucesso') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
        Supabase: Concluído
      </span>
    );
  }
  if (item.supabaseStatus === 'erro') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
        Supabase: Falha
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-700/40 text-slate-300 border border-slate-600/40">
      Modo Offline
    </span>
  );
};

const renderR2Badge = (item: BackupHistoryItem) => {
  if (item.r2Status === 'sucesso') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
        R2: Replicado
      </span>
    );
  }
  if (item.r2Status === 'erro') {
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
        R2: Falha
      </span>
    );
  }
  return (
    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
      R2: Não configurado
    </span>
  );
};

export const BackupView: React.FC<BackupViewProps> = ({
  settings,
  history,
  cloudStatus,
  onRefreshBackup,
  onUpdateSettings,
  onRestoreBackup
}) => {
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [autoDailyBackup, setAutoDailyBackup] = useState<boolean>(settings.autoDailyBackup ?? true);
  const [autoLocalSyncEnabled, setAutoLocalSyncEnabled] = useState<boolean>(settings.autoLocalSyncEnabled ?? true);
  const [retainDays, setRetainDays] = useState<number>(settings.retainDays || 30);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(false);

  const [isManualModalOpen, setIsManualModalOpen] = useState<boolean>(false);
  const [isRestoreModalOpen, setIsRestoreModalOpen] = useState<boolean>(false);
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [localState, setLocalState] = useState<LocalBackupClientState>({
    supportedDirectoryPicker: false,
    supportedSavePicker: false,
    hasDefaultFolder: false,
    defaultFolderName: '',
    permissionState: 'unsupported',
    syncedBackupIds: [],
    lastSaveInfo: null
  });

  const refreshLocalClientState = async () => {
    const state = await loadLocalBackupClientState();
    setLocalState(state);
  };

  useEffect(() => {
    refreshLocalClientState();
  }, []);

  useEffect(() => {
    setAutoDailyBackup(settings.autoDailyBackup ?? true);
    setAutoLocalSyncEnabled(settings.autoLocalSyncEnabled ?? true);
    setRetainDays(settings.retainDays || 30);
  }, [settings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSettings(true);
    setFeedback(null);
    try {
      await onUpdateSettings({
        autoDailyBackup,
        autoLocalSyncEnabled,
        retainDays
      });
      setFeedback({
        type: 'success',
        message: 'Configurações de backup em nuvem, retenção e cópia local salvas com sucesso.'
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: `Erro ao salvar configurações: ${err?.message || 'falha inesperada'}`
      });
    } finally {
      setIsSavingSettings(false);
    }
  };

  const handleConfigureDefaultFolder = async () => {
    try {
      const picked = await pickAndPersistDefaultDirectory();
      await onUpdateSettings({ localDefaultFolderName: picked.folderName });
      await refreshLocalClientState();
      setFeedback({
        type: 'success',
        message: `Pasta padrão "${picked.folderName}" configurada com permissão ativa neste navegador.`
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setFeedback({ type: 'error', message: err?.message || 'Não foi possível definir a pasta local.' });
      }
    }
  };

  const handleReauthorizeFolder = async () => {
    try {
      const res = await reauthorizeDefaultDirectory();
      await refreshLocalClientState();
      if (res.granted) {
        setFeedback({ type: 'success', message: `Permissão reativada para a pasta "${res.folderName}".` });
      } else {
        setFeedback({ type: 'error', message: 'Permissão de pasta não concedida pelo navegador.' });
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Erro ao reautorizar pasta.' });
    }
  };

  const handleDownloadSnapshot = async (item: BackupHistoryItem) => {
    setDownloadingId(item.id);
    setFeedback(null);
    try {
      const exported = await api.exportBackupZip({ backupId: item.id, includeMedia: true });
      const saved = await saveBlobUsingOtherLocation(exported.fileName, exported.blob);
      await markBackupIdSynced(item.id, {
        backupId: item.id,
        fileName: exported.fileName,
        folderName: saved.locationLabel,
        sizeBytes: exported.blob.size,
        savedAt: new Date().toISOString(),
        status: 'sucesso',
        method: saved.method
      });
      await api.recordLocalSync({
        backupId: item.id,
        folderName: saved.locationLabel,
        status: 'sucesso',
        fileName: exported.fileName,
        sizeBytes: exported.blob.size
      });
      await refreshLocalClientState();
      await onRefreshBackup();
      setFeedback({
        type: 'success',
        message: `Pacote ${exported.fileName} salvo em "${saved.locationLabel}".`
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setFeedback({ type: 'error', message: err?.message || 'Falha ao baixar snapshot.' });
      }
    } finally {
      setDownloadingId(null);
    }
  };

  const isProtected = cloudStatus?.protectionState === 'protegido';
  const latestValid = cloudStatus?.latestValidCloudBackup || null;
  const r2Configured = Boolean(cloudStatus?.r2?.configured);

  const bannerColors = isProtected
    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
    : cloudStatus?.protectionState === 'erro'
      ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
      : 'border-amber-500/30 bg-amber-500/10 text-amber-400';

  const permissionLabelMap: Record<string, string> = {
    granted: 'Permissão ativa neste navegador',
    prompt: 'Requer reautorização para gravar',
    denied: 'Permissão bloqueada pelo navegador',
    unconfigured: 'Nenhuma pasta padrão selecionada',
    unsupported: 'Navegador não suporta acesso direto a pasta'
  };

  return (
    <div className="space-y-6">
      {/* Banner Honesto de Status */}
      <div className="app-dark-banner bg-gradient-to-r from-slate-900 to-slate-950 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center shrink-0 ${bannerColors}`}>
              {isProtected ? <ShieldCheck className="w-8 h-8" /> : <ShieldAlert className="w-8 h-8" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-white">
                  {cloudStatus?.protectionLabel || 'Verificando rotina de backup na nuvem...'}
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                    isProtected
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  }`}
                >
                  {isProtected ? 'PROTEGIDO' : 'ATENÇÃO'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-800 text-slate-300 border border-slate-700">
                  {cloudStatus?.environment === 'homologation'
                    ? 'Homologação'
                    : cloudStatus?.environment === 'production'
                      ? 'Produção'
                      : 'Ambiente Local'}
                </span>
              </div>

              <p className="text-xs text-slate-400 mt-1">
                Backups em nuvem protegidos por AES-256-GCM e checksum SHA-256 com cópia automática independente do computador da loja.
              </p>

              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400 mt-2">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-400" />
                  Último backup em nuvem:{' '}
                  <strong className="text-slate-200">
                    {latestValid?.createdAt
                      ? new Date(latestValid.createdAt).toLocaleString('pt-BR')
                      : 'Nenhum válido'}
                  </strong>
                </span>
                {cloudStatus?.cron?.nextScheduledRunAt && (
                  <span>
                    Próximo Cron:{' '}
                    <strong className="text-slate-200">
                      {new Date(cloudStatus.cron.nextScheduledRunAt).toLocaleString('pt-BR')}
                    </strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRestoreTargetId(null);
                setIsRestoreModalOpen(true);
              }}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-bold text-xs transition"
            >
              <RotateCcw className="w-4 h-4 text-amber-400" />
              <span>Restaurar Backup</span>
            </button>
            <button
              type="button"
              onClick={() => setIsManualModalOpen(true)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/25 transition"
            >
              <DatabaseBackup className="w-4 h-4" />
              <span>Fazer Backup Agora</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`mt-4 p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>

      {/* 4 Cards de Destino e Cobertura */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <Cloud className="w-4 h-4 text-emerald-400" />
              Supabase Cloud
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                cloudStatus?.supabase?.bucketReady && cloudStatus?.supabase?.isPrivate
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {cloudStatus?.supabase?.bucketReady ? 'Bucket Privado' : 'Pendente'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Bucket: <code className="text-slate-200">{cloudStatus?.supabase?.bucketName || 'system-backups'}</code>
          </p>
          <p className="text-[11px] text-slate-400">
            Último tamanho: <strong className="text-slate-200">{latestValid ? formatKb(latestValid.fileSizeBytes) : '—'}</strong> · Mídias espelhadas:{' '}
            <strong className="text-slate-200">{latestValid?.mediaTotalFiles ?? 0}</strong>
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-blue-400" />
              Cron Diário Vercel
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                cloudStatus?.cron?.enabled && cloudStatus?.cron?.secretConfigured
                  ? 'bg-blue-500/15 text-blue-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {cloudStatus?.cron?.enabled ? 'Ativo' : 'Desativado'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Agenda: <strong className="text-slate-200">{cloudStatus?.cron?.scheduleLabel || '19:00 (22:00 UTC)'}</strong>
          </p>
          <p className="text-[11px] text-slate-400">
            Plano Hobby: 1x/dia mesmo com o PC da loja desligado.
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <FileArchive className="w-4 h-4 text-cyan-400" />
              2ª Cópia (Cloudflare R2)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                r2Configured ? 'bg-cyan-500/15 text-cyan-300' : 'bg-slate-800 text-slate-400'
              }`}
            >
              {r2Configured ? 'Configurado' : 'Não configurado'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            {r2Configured
              ? `Replicação externa ativa no bucket ${cloudStatus?.r2?.bucket}.`
              : 'Conector pronto e desativado até configurar as credenciais R2_* nas variáveis de ambiente.'}
          </p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white flex items-center gap-1.5">
              <HardDrive className="w-4 h-4 text-purple-400" />
              Cópia Local (Este PC)
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                localState.permissionState === 'granted'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {localState.permissionState === 'granted' ? 'Pasta Ativa' : 'Manual / Pendente'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 truncate" title={localState.defaultFolderName || ''}>
            Pasta: <strong className="text-slate-200">{localState.defaultFolderName || 'Não definida'}</strong>
          </p>
          <p className="text-[10px] text-slate-400">
            {permissionLabelMap[localState.permissionState]}
            {localState.lastSaveInfo?.savedAt
              ? ` · Último: ${new Date(localState.lastSaveInfo.savedAt).toLocaleString('pt-BR')}`
              : ''}
          </p>
        </div>
      </div>

      {/* Configurações & Pasta Local */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
            <HardDrive className="w-5 h-5 text-blue-400" />
            <h3 className="text-sm font-bold text-white">Agendamento, Retenção e Sincronização Local</h3>
          </div>

          <form onSubmit={handleSaveSettings} className="space-y-4">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoDailyBackup}
                onChange={(e) => setAutoDailyBackup(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 text-blue-600"
              />
              <div>
                <span className="text-xs font-semibold text-slate-200 block">
                  Ativar backup automático diário na nuvem (Vercel Cron 0 22 * * * / 19h Brasília)
                </span>
                <span className="text-[11px] text-slate-400">
                  Executa na nuvem mesmo com o computador da loja desligado, com proteção anti-duplicidade.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoLocalSyncEnabled}
                onChange={(e) => setAutoLocalSyncEnabled(e.target.checked)}
                className="mt-0.5 rounded border-slate-700 text-blue-600"
              />
              <div>
                <span className="text-xs font-semibold text-slate-200 block">
                  Sincronizar automaticamente para a pasta padrão do PC quando a sessão estiver aberta
                </span>
                <span className="text-[11px] text-slate-400">
                  Requer navegador compatível (Chrome/Edge) e permissão ativa na pasta selecionada; nunca repete downloads do mesmo snapshot.
                </span>
              </div>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="text-[11px] text-slate-400 block mb-1">
                  Retenção de Snapshots na Nuvem (Dias):
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={retainDays}
                  onChange={(e) => setRetainDays(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  O snapshot válido mais recente sempre é preservado, mesmo fora do prazo.
                </p>
              </div>

              <div className="flex flex-col justify-between">
                <label className="text-[11px] text-slate-400 block mb-1">
                  Pasta Padrão Neste Computador (OneDrive / HD / Rede):
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleConfigureDefaultFolder}
                    className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-white transition"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{localState.hasDefaultFolder ? 'Alterar Pasta Padrão' : 'Definir Pasta Padrão'}</span>
                  </button>
                  {localState.permissionState === 'prompt' && (
                    <button
                      type="button"
                      onClick={handleReauthorizeFolder}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-xs font-semibold text-amber-300 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reautorizar</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSavingSettings}
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-md shadow-blue-600/25 transition disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{isSavingSettings ? 'Salvando...' : 'Salvar Configurações'}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Limitações e Boas Práticas */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <h4 className="text-xs font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-400" />
            Transparência e Segurança
          </h4>
          <div className="space-y-2 text-[11px] text-slate-400 leading-relaxed">
            <p>
              <strong className="text-slate-200">1. Backup na nuvem independente:</strong> O agendamento diário salva o banco completo e espelha fotos de OS e comprovantes no bucket privado <code className="text-slate-300">system-backups</code>.
            </p>
            <p>
              <strong className="text-slate-200">2. Cópia local no PC:</strong> Por segurança do navegador, gravações automáticas em pasta fixa (ex.: OneDrive) exigem sessão aberta e permissão ativa. Sem suporte, o navegador faz download normal ao solicitar backup manual.
            </p>
            <p>
              <strong className="text-slate-200">3. Criptografia e Sigilo:</strong> Os snapshots utilizam <strong className="text-slate-200">AES-256-GCM + SHA-256</strong> e nunca expõem chaves de serviço (<code className="text-slate-300">SERVICE_ROLE_KEY</code>, <code className="text-slate-300">JWT_SECRET</code>, <code className="text-slate-300">CRON_SECRET</code>) nem tokens fiscais ativos na exportação.
            </p>
          </div>
        </div>
      </div>

      {/* Histórico Unificado em Nuvem */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
        <div className="p-4 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <DatabaseBackup className="w-4 h-4 text-emerald-400" />
            <h3 className="text-xs font-bold text-white">
              Histórico de Snapshots e Replicações ({history.length})
            </h3>
          </div>
          <span className="text-[11px] text-slate-400">
            Diferenciação explícita: Supabase Cloud · Cloudflare R2 · Cópia Local
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-[11px] font-bold uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-3 px-4">Snapshot / Data</th>
                <th className="py-3 px-4">Tipo</th>
                <th className="py-3 px-4">Tamanho / Mídias</th>
                <th className="py-3 px-4">Status dos Destinos</th>
                <th className="py-3 px-4 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {history.map((item) => {
                const syncedHere =
                  item.localSyncStatus === 'sucesso' || localState.syncedBackupIds.includes(item.id);
                return (
                  <tr key={item.id} className="hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4">
                      <div className="font-mono text-[11px] text-white font-semibold">{item.fileName}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        {new Date(item.createdAt).toLocaleString('pt-BR')}
                        {item.checksumSha256 ? ` · SHA256 ${item.checksumSha256.slice(0, 10)}...` : ''}
                      </div>
                      {item.errorMessage && (
                        <div className="text-[10px] text-rose-400 mt-0.5">{item.errorMessage}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          item.type === 'automatico'
                            ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                            : item.type === 'pre_restore'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                        }`}
                      >
                        {item.type === 'pre_restore' ? 'pré-restauração' : item.type}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-[11px] text-slate-300 whitespace-nowrap">
                      <div>{formatKb(item.fileSizeBytes)}</div>
                      <div className="text-[10px] text-slate-400">
                        {item.mediaTotalFiles ?? 0} mídia(s) · {item.collectionsCount ?? '—'} coleções
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {renderSupabaseBadge(item)}
                        {renderR2Badge(item)}
                        {syncedHere ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                            Local: Sincronizado
                          </span>
                        ) : item.localSyncStatus === 'erro' ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30">
                            Local: Falha
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
                            Local: Pendente
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center whitespace-nowrap">
                      {item.status === 'sucesso' ? (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadSnapshot(item)}
                            disabled={downloadingId === item.id}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold border border-slate-700 inline-flex items-center gap-1 disabled:opacity-50"
                            title="Baixar arquivo ZIP criptografado"
                          >
                            <Download className="w-3.5 h-3.5 text-emerald-400" />
                            <span>{downloadingId === item.id ? 'Baixando...' : 'Baixar ZIP'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRestoreTargetId(item.id);
                              setIsRestoreModalOpen(true);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold border border-amber-500/30 inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Restaurar</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-rose-400 font-semibold">Indisponível</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {history.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    Nenhum backup registrado ainda. Clique em "Fazer Backup Agora" para gerar o primeiro snapshot em nuvem.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ManualBackupModal
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
        localState={localState}
        onCompleted={async (fb) => {
          setFeedback(fb);
          await onRefreshBackup();
        }}
        onRefreshLocalState={refreshLocalClientState}
      />

      <RestoreBackupModal
        isOpen={isRestoreModalOpen}
        onClose={() => setIsRestoreModalOpen(false)}
        cloudStatus={cloudStatus}
        history={history}
        initialBackupId={restoreTargetId}
        onRestoreBackup={onRestoreBackup}
      />
    </div>
  );
};
