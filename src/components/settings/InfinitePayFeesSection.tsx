import React, { useState } from 'react';
import {
  CreditCard,
  CheckCircle2,
  AlertCircle,
  Edit2,
  Trash2,
  Save,
  Loader2,
  Power,
  X
} from 'lucide-react';
import {
  InfinitePayFeeConfig,
  InfinitePayFeeRule,
  InfinitePaySingleModalityKey
} from '../../types';
import {
  CREDIT_INSTALLMENT_FEE_KEYS,
  SINGLE_FEE_MODALITIES,
  formatFeePercent,
  parseFeeRateInput
} from '../../utils/infinitePayFees';

interface InfinitePayFeesSectionProps {
  value?: InfinitePayFeeConfig;
  onChange: (next: InfinitePayFeeConfig) => void;
  onSaveFees?: (next: InfinitePayFeeConfig) => Promise<void>;
  isSaving?: boolean;
}

type EditingTarget =
  | { group: 'modalities'; key: InfinitePaySingleModalityKey; label: string }
  | { group: 'creditInstallments'; key: string; label: string };

export const InfinitePayFeesSection: React.FC<InfinitePayFeesSectionProps> = ({
  value,
  onChange,
  onSaveFees,
  isSaving = false
}) => {
  const config: InfinitePayFeeConfig = {
    modalities: { ...(value?.modalities || {}) },
    creditInstallments: { ...(value?.creditInstallments || {}) },
    ...(value?.updatedAt ? { updatedAt: value.updatedAt } : {})
  };

  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [rateDraft, setRateDraft] = useState<string>('');
  const [enabledDraft, setEnabledDraft] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const openEditor = (target: EditingTarget, currentRule?: InfinitePayFeeRule) => {
    setErrorMsg(null);
    setFeedbackMsg(null);
    setEditing(target);
    setRateDraft(currentRule ? String(currentRule.ratePercent) : '');
    setEnabledDraft(currentRule ? currentRule.enabled !== false : true);
  };

  const applyAndOptionallySave = async (nextConfig: InfinitePayFeeConfig, statusText: string) => {
    onChange(nextConfig);
    setFeedbackMsg(statusText);
    if (onSaveFees) {
      try {
        await onSaveFees(nextConfig);
        setFeedbackMsg(`${statusText} Salvo no servidor.`);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Erro ao salvar taxas InfinitePay.');
      }
    }
  };

  const handleConfirmEdit = async () => {
    if (!editing) return;
    setErrorMsg(null);
    const parsed = parseFeeRateInput(rateDraft);
    if (!parsed.valid || parsed.value === undefined) {
      setErrorMsg(parsed.error || 'Informe um percentual válido entre 0% e 100%.');
      return;
    }

    const nextConfig: InfinitePayFeeConfig = {
      modalities: { ...(config.modalities || {}) },
      creditInstallments: { ...(config.creditInstallments || {}) }
    };

    const nextRule: InfinitePayFeeRule = {
      enabled: enabledDraft,
      ratePercent: parsed.value
    };

    if (editing.group === 'modalities') {
      nextConfig.modalities![editing.key] = nextRule;
    } else {
      nextConfig.creditInstallments![editing.key] = nextRule;
    }

    setEditing(null);
    await applyAndOptionallySave(
      nextConfig,
      `Taxa de ${editing.label} definida para ${formatFeePercent(parsed.value)}.`
    );
  };

  const handleToggleEnabled = async (
    group: 'modalities' | 'creditInstallments',
    key: string,
    label: string,
    currentRule?: InfinitePayFeeRule
  ) => {
    if (!currentRule) return;
    setErrorMsg(null);
    const nextConfig: InfinitePayFeeConfig = {
      modalities: { ...(config.modalities || {}) },
      creditInstallments: { ...(config.creditInstallments || {}) }
    };
    const nextEnabled = currentRule.enabled === false;
    const updatedRule: InfinitePayFeeRule = {
      enabled: nextEnabled,
      ratePercent: currentRule.ratePercent
    };

    if (group === 'modalities') {
      nextConfig.modalities![key as InfinitePaySingleModalityKey] = updatedRule;
    } else {
      nextConfig.creditInstallments![key] = updatedRule;
    }

    await applyAndOptionallySave(
      nextConfig,
      `${label} ${nextEnabled ? 'ativada' : 'desativada'}.`
    );
  };

  const handleDeleteRule = async (
    group: 'modalities' | 'creditInstallments',
    key: string,
    label: string
  ) => {
    setErrorMsg(null);
    const nextConfig: InfinitePayFeeConfig = {
      modalities: { ...(config.modalities || {}) },
      creditInstallments: { ...(config.creditInstallments || {}) }
    };

    if (group === 'modalities') {
      delete nextConfig.modalities![key as InfinitePaySingleModalityKey];
    } else {
      delete nextConfig.creditInstallments![key];
    }

    if (editing && editing.group === group && editing.key === key) {
      setEditing(null);
    }

    await applyAndOptionallySave(
      nextConfig,
      `Configuração de taxa de ${label} removida (cálculo líquido ficará indisponível até novo cadastro).`
    );
  };

  const configuredSingleCount = SINGLE_FEE_MODALITIES.filter(
    (m) => Boolean(config.modalities?.[m.key])
  ).length;
  const configuredInstallmentsCount = CREDIT_INSTALLMENT_FEE_KEYS.filter(
    (k) => Boolean(config.creditInstallments?.[k])
  ).length;

  return (
    <div className="macos-settings-card rounded-2xl p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-500/15 text-blue-400 border border-blue-500/30 flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">
              Taxas Manuais InfinitePay (Cálculo Estimado no PDV)
            </h3>
            <p className="text-xs font-medium text-slate-400 mt-0.5">
              Cadastre manualmente o percentual de cada modalidade e de 2x a 12x. Nenhuma taxa é preenchida por padrão: informe 0% apenas quando quiser taxa zero explícita.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-bold">
          <span className="px-2.5 py-1 rounded-full bg-slate-900 border border-slate-700 text-slate-300">
            {configuredSingleCount}/4 à vista &bull; {configuredInstallmentsCount}/11 parcelado
          </span>
          {onSaveFees && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() =>
                editing ? handleConfirmEdit() : applyAndOptionallySave(config, 'Tabela InfinitePay salva.')
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow-sm transition cursor-pointer disabled:opacity-50"
            >
              {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Salvar Taxas InfinitePay</span>
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackMsg && !errorMsg && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedbackMsg}</span>
          </div>
          <button type="button" onClick={() => setFeedbackMsg(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Editor inline selecionado */}
      {editing && (
        <div className="p-4 rounded-xl bg-blue-950/30 border border-blue-500/40 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-blue-300 uppercase tracking-wider">
              Configurar Taxa — {editing.label}
            </h4>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setErrorMsg(null);
              }}
              className="text-slate-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">
                Taxa Percentual (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                placeholder="Ex: 1.99 ou 0"
                value={rateDraft}
                onChange={(e) => setRateDraft(e.target.value)}
                data-testid="infinitepay-rate-input"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-bold focus:outline-none focus:border-blue-500"
              />
            </div>

            <label className="flex items-center gap-2 cursor-pointer py-2">
              <input
                type="checkbox"
                checked={enabledDraft}
                onChange={(e) => setEnabledDraft(e.target.checked)}
                className="rounded border-slate-700 text-blue-600 focus:ring-0 w-4 h-4 cursor-pointer"
              />
              <span className="text-xs font-semibold text-slate-200">Modalidade ativa no PDV</span>
            </label>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(null);
                  setErrorMsg(null);
                }}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleConfirmEdit}
                data-testid="infinitepay-confirm-rate-btn"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Aplicar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modalidades à vista / unitárias */}
      <div className="space-y-2.5">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
          Modalidades Principais (Dinheiro, PIX, Débito e Crédito à vista)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {SINGLE_FEE_MODALITIES.map((mod) => {
            const rule = config.modalities?.[mod.key];
            const isConfigured = Boolean(rule);
            const isActive = rule?.enabled !== false;
            return (
              <div
                key={mod.key}
                data-testid={`infinitepay-modality-${mod.key}`}
                className="macos-settings-inset rounded-xl p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold text-white">{mod.label}</span>
                    {!isConfigured ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
                        Não configurada
                      </span>
                    ) : isActive ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        Ativa &bull; {formatFeePercent(rule?.ratePercent)}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        Desativada ({formatFeePercent(rule?.ratePercent)})
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{mod.description}</p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditor({ group: 'modalities', key: mod.key, label: mod.label }, rule)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    title={isConfigured ? `Editar taxa de ${mod.label}` : `Cadastrar taxa de ${mod.label}`}
                  >
                    <Edit2 className="w-3 h-3" />
                    <span>{isConfigured ? 'Editar' : 'Cadastrar'}</span>
                  </button>
                  {isConfigured && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleEnabled('modalities', mod.key, mod.label, rule)}
                        className={`p-1.5 rounded-lg border transition cursor-pointer ${
                          isActive
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25'
                            : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                        }`}
                        title={isActive ? 'Desativar modalidade' : 'Ativar modalidade'}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRule('modalities', mod.key, mod.label)}
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-400 cursor-pointer"
                        title={`Excluir taxa de ${mod.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Crédito parcelado 2x a 12x */}
      <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Crédito Parcelado (2x até 12x)
          </h4>
          <span className="text-[11px] font-medium text-slate-400">
            Cada parcela pode possuir sua própria taxa percentual
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {CREDIT_INSTALLMENT_FEE_KEYS.map((instKey) => {
            const label = `Crédito ${instKey}x`;
            const rule = config.creditInstallments?.[instKey];
            const isConfigured = Boolean(rule);
            const isActive = rule?.enabled !== false;
            return (
              <div
                key={instKey}
                data-testid={`infinitepay-installment-${instKey}`}
                className="macos-settings-inset rounded-xl p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white">{label}</div>
                  {!isConfigured ? (
                    <span className="text-[11px] font-medium text-slate-400 block mt-0.5">
                      Não cadastrada
                    </span>
                  ) : isActive ? (
                    <span className="text-[11px] font-bold text-emerald-400 block mt-0.5">
                      Ativa &bull; {formatFeePercent(rule?.ratePercent)}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-300 block mt-0.5">
                      Desativada ({formatFeePercent(rule?.ratePercent)})
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditor({ group: 'creditInstallments', key: instKey, label }, rule)}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold cursor-pointer"
                    title={isConfigured ? `Editar taxa de ${label}` : `Cadastrar taxa de ${label}`}
                  >
                    {isConfigured ? 'Editar' : 'Definir'}
                  </button>
                  {isConfigured && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleToggleEnabled('creditInstallments', instKey, label, rule)}
                        className={`p-1 rounded-lg border cursor-pointer ${
                          isActive
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                            : 'bg-slate-800 border-slate-700 text-slate-400'
                        }`}
                        title={isActive ? 'Desativar parcela' : 'Ativar parcela'}
                      >
                        <Power className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteRule('creditInstallments', instKey, label)}
                        className="p-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-400 cursor-pointer"
                        title={`Excluir taxa de ${label}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
