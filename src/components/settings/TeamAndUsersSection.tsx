import React from 'react';
import { createPortal } from 'react-dom';
import {
  UserCog,
  KeyRound,
  Eye,
  EyeOff,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Shield,
  ShieldCheck,
  UserPlus,
  Edit,
  UserX,
  UserCheck,
  Trash2,
  X,
  BadgeDollarSign,
  Plus
} from 'lucide-react';
import {
  AuthUser,
  DEFAULT_ADMIN_PERMISSIONS,
  Seller,
  SystemUser,
  UserPermissions
} from '../../types';
import { PERMISSION_MODULES_LIST } from './settingsCatalog';

export interface UserFormDataState {
  name: string;
  username: string;
  password: string;
  role: 'admin' | 'operador';
  active: boolean;
  permissions: UserPermissions;
}

export interface SellerFormDataState {
  name: string;
  phone: string;
  commissionRate: number;
  active: boolean;
}

interface TeamAndUsersSectionProps {
  currentUser?: AuthUser | null;
  // Credenciais do próprio usuário logado
  profileName: string;
  profileUsername: string;
  profileCurrentPassword: string;
  profileNewPassword: string;
  profileConfirmPassword: string;
  showCurrentPass: boolean;
  showNewPass: boolean;
  profileLoading: boolean;
  profileFeedback: { type: 'success' | 'error'; message: string } | null;
  onProfileNameChange: (val: string) => void;
  onProfileUsernameChange: (val: string) => void;
  onProfileCurrentPasswordChange: (val: string) => void;
  onProfileNewPasswordChange: (val: string) => void;
  onProfileConfirmPasswordChange: (val: string) => void;
  onToggleShowCurrentPass: () => void;
  onToggleShowNewPass: () => void;
  onSaveProfile: (e: React.FormEvent) => Promise<void>;
  // Usuários (Admin)
  usersList: SystemUser[];
  loadingUsers: boolean;
  userListFeedback: { type: 'success' | 'error'; message: string } | null;
  userModalOpen: boolean;
  editingUserId: string | null;
  userFormData: UserFormDataState;
  userModalFeedback: string | null;
  savingUser: boolean;
  onOpenNewUser: () => void;
  onOpenEditUser: (u: SystemUser) => void;
  onCloseUserModal: () => void;
  onUserFormChange: (next: UserFormDataState) => void;
  onApplyPermissionPreset: (preset: 'admin' | 'balcao' | 'tecnico') => void;
  onSaveUser: (e: React.FormEvent) => Promise<void>;
  onToggleUserActive: (u: SystemUser) => Promise<void>;
  onDeleteUser: (u: SystemUser) => void;
  // Vendedores
  sellers: Seller[];
  sellerListFeedback: { type: 'success' | 'error'; message: string } | null;
  sellerModalOpen: boolean;
  editingSeller: Seller | null;
  sellerFormData: SellerFormDataState;
  sellerFeedback: { type: 'success' | 'error'; message: string } | null;
  savingSeller: boolean;
  onOpenNewSeller: () => void;
  onOpenEditSeller: (s: Seller) => void;
  onCloseSellerModal: () => void;
  onSellerFormChange: (next: SellerFormDataState) => void;
  onSaveSellerForm: (e: React.FormEvent) => Promise<void>;
  onToggleSellerActive: (s: Seller) => Promise<void>;
  onDeleteSellerClick: (s: Seller) => void;
}

export const TeamAndUsersSection: React.FC<TeamAndUsersSectionProps> = ({
  currentUser,
  profileName,
  profileUsername,
  profileCurrentPassword,
  profileNewPassword,
  profileConfirmPassword,
  showCurrentPass,
  showNewPass,
  profileLoading,
  profileFeedback,
  onProfileNameChange,
  onProfileUsernameChange,
  onProfileCurrentPasswordChange,
  onProfileNewPasswordChange,
  onProfileConfirmPasswordChange,
  onToggleShowCurrentPass,
  onToggleShowNewPass,
  onSaveProfile,
  usersList,
  loadingUsers,
  userListFeedback,
  userModalOpen,
  editingUserId,
  userFormData,
  userModalFeedback,
  savingUser,
  onOpenNewUser,
  onOpenEditUser,
  onCloseUserModal,
  onUserFormChange,
  onApplyPermissionPreset,
  onSaveUser,
  onToggleUserActive,
  onDeleteUser,
  sellers,
  sellerListFeedback,
  sellerModalOpen,
  editingSeller,
  sellerFormData,
  sellerFeedback,
  savingSeller,
  onOpenNewSeller,
  onOpenEditSeller,
  onCloseSellerModal,
  onSellerFormChange,
  onSaveSellerForm,
  onToggleSellerActive,
  onDeleteSellerClick
}) => {
  const isAdmin = currentUser?.role === 'admin';

  const renderModalPortal = (node: React.ReactNode) => {
    if (typeof document !== 'undefined' && document.body && typeof document.createElement === 'function') {
      return createPortal(node, document.body);
    }
    return node;
  };

  return (
    <div className="space-y-6">
      {/* A. MINHA CONTA E CREDENCIAIS (Visível para qualquer usuário autenticado com acesso à seção) */}
      <div className="macos-settings-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
              <UserCog className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {isAdmin ? 'Credenciais de Acesso do Administrador' : 'Minha Conta & Credenciais'}
              </h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Atualize o nome de exibição, usuário de login e senha da conta conectada no momento.
              </p>
            </div>
          </div>
          <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-bold uppercase">
            {isAdmin ? 'Acesso Master' : 'Conta Conectada'}
          </span>
        </div>

        {profileFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              profileFeedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            {profileFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{profileFeedback.message}</span>
          </div>
        )}

        <form onSubmit={onSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Nome de Exibição *</label>
              <input
                type="text"
                required
                value={profileName}
                onChange={(e) => onProfileNameChange(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-200 block mb-1">Usuário de Login *</label>
              <input
                type="text"
                required
                value={profileUsername}
                onChange={(e) => onProfileUsernameChange(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white font-mono focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="border-t border-slate-800/80 pt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <KeyRound className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-bold text-white">Alteração de Senha (Opcional)</span>
              <span className="text-[11px] font-medium text-slate-400">(deixe em branco para manter a senha atual)</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Senha Atual</label>
                <div className="relative">
                  <input
                    type={showCurrentPass ? 'text' : 'password'}
                    placeholder="Digite a senha atual..."
                    value={profileCurrentPassword}
                    onChange={(e) => onProfileCurrentPasswordChange(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white pr-8 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={onToggleShowCurrentPass}
                    className="absolute right-2 top-2 text-slate-400 hover:text-slate-200"
                  >
                    {showCurrentPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Nova Senha</label>
                <div className="relative">
                  <input
                    type={showNewPass ? 'text' : 'password'}
                    placeholder="Mínimo 6 caracteres..."
                    value={profileNewPassword}
                    onChange={(e) => onProfileNewPasswordChange(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white pr-8 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={onToggleShowNewPass}
                    className="absolute right-2 top-2 text-slate-400 hover:text-slate-200"
                  >
                    {showNewPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Confirmar Nova Senha</label>
                <input
                  type={showNewPass ? 'text' : 'password'}
                  placeholder="Repita a nova senha..."
                  value={profileConfirmPassword}
                  onChange={(e) => onProfileConfirmPasswordChange(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs font-semibold text-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={profileLoading}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md shadow-indigo-600/25 transition active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {profileLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Salvar Minhas Credenciais</span>
            </button>
          </div>
        </form>
      </div>

      {/* B. USUÁRIOS & PERMISSÕES (Exclusivo Admin) */}
      {isAdmin && (
        <div className="macos-settings-card rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/30 flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Usuários do Sistema & Permissões por Módulo</h3>
                <p className="text-xs font-medium text-slate-400 mt-0.5">
                  Controle exatamente quais módulos (incluindo Financeiro, Empresas, Relatórios e Fiscal) cada colaborador acessa.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenNewUser}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md shadow-purple-600/25 transition active:scale-[0.98] cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Novo Usuário</span>
            </button>
          </div>

          {userListFeedback && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                userListFeedback.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              }`}
            >
              {userListFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{userListFeedback.message}</span>
            </div>
          )}

          <div className="macos-settings-inset overflow-x-auto rounded-xl">
            {loadingUsers ? (
              <div className="py-8 flex items-center justify-center gap-2 text-slate-400 text-xs">
                <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
                <span>Carregando usuários cadastrados...</span>
              </div>
            ) : usersList.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400">
                Nenhum usuário cadastrado.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-slate-400">
                    <th className="py-2.5 px-3 font-semibold">Nome</th>
                    <th className="py-2.5 px-3 font-semibold">Login</th>
                    <th className="py-2.5 px-3 font-semibold">Perfil</th>
                    <th className="py-2.5 px-3 font-semibold">Permissões</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Status</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-slate-300">
                  {usersList.map((u) => {
                    const isSelf = u.id === currentUser?.id;
                    const permsCount = PERMISSION_MODULES_LIST.filter((m) => u.permissions?.[m.key] === true).length;
                    return (
                      <tr key={u.id} className="hover:bg-slate-900/40 transition">
                        <td className="py-3 px-3 font-medium text-white">
                          <div className="flex items-center gap-2">
                            <span>{u.name}</span>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 font-bold uppercase">
                                Você
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold text-slate-300">{u.username}</td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                              u.role === 'admin'
                                ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                                : 'bg-slate-800 text-slate-300 border-slate-700'
                            }`}
                          >
                            {u.role === 'admin' ? 'Administrador' : 'Operador'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-xs font-medium text-slate-400">
                          {u.role === 'admin' ? (
                            <span className="text-emerald-400 font-semibold">Acesso Total</span>
                          ) : (
                            <span>{permsCount} de {PERMISSION_MODULES_LIST.length} módulos</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              u.active !== false
                                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${u.active !== false ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                            {u.active !== false ? 'Ativo' : 'Inativo'}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenEditUser(u)}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
                              title="Editar perfil e permissões"
                            >
                              <Edit className="w-3.5 h-3.5" />
                            </button>
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onToggleUserActive(u)}
                                  className={`p-1.5 rounded-lg transition ${
                                    u.active !== false
                                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-400'
                                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400'
                                  }`}
                                  title={u.active !== false ? 'Desativar usuário' : 'Ativar usuário'}
                                >
                                  {u.active !== false ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteUser(u)}
                                  className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition"
                                  title="Excluir usuário permanentemente"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* C. VENDEDORES & ATENDENTES */}
      <div className="macos-settings-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <BadgeDollarSign className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Vendedores, Atendentes & Comissões</h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Cadastre responsáveis para seleção no fechamento do PDV, OS e apuração de comissões em relatórios.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenNewSeller}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/25 transition active:scale-[0.98] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Vendedor</span>
          </button>
        </div>

        {sellerListFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              sellerListFeedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            }`}
          >
            {sellerListFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{sellerListFeedback.message}</span>
          </div>
        )}

        {sellers.length === 0 ? (
          <div className="macos-settings-inset py-8 text-center text-xs text-slate-400 rounded-xl border-dashed p-6 space-y-2">
            <BadgeDollarSign className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="font-semibold text-slate-300">Nenhum vendedor cadastrado ainda.</p>
          </div>
        ) : (
          <div className="macos-settings-inset overflow-x-auto rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/60 text-slate-400">
                  <th className="py-2.5 px-3 font-semibold">Vendedor</th>
                  <th className="py-2.5 px-3 font-semibold">Telefone / WhatsApp</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Comissão</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-300">
                {sellers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-900/40 transition">
                    <td className="py-3 px-3 font-medium text-white">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center font-bold text-[10px]">
                          {s.name.charAt(0)}
                        </div>
                        <span>{s.name}</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-400">{s.phone || '—'}</td>
                    <td className="py-3 px-3 text-center">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        {Number(s.commissionRate || 0)}%
                      </span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          s.active !== false
                            ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                        }`}
                      >
                        {s.active !== false ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenEditSeller(s)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition"
                          title="Editar vendedor"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleSellerActive(s)}
                          className={`p-1.5 rounded-lg transition ${
                            s.active !== false
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-400'
                              : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-400'
                          }`}
                          title={s.active !== false ? 'Desativar vendedor' : 'Ativar vendedor'}
                        >
                          {s.active !== false ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSellerClick(s)}
                          className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition"
                          title="Excluir vendedor"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Modal de Usuário & Permissões */}
      {userModalOpen && renderModalPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-purple-400" />
                <h3 className="text-base font-bold text-white">
                  {editingUserId ? 'Editar Usuário & Permissões' : 'Cadastrar Novo Usuário'}
                </h3>
              </div>
              <button
                type="button"
                onClick={onCloseUserModal}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={onSaveUser} className="flex flex-col flex-1 min-h-0">
              <div className="p-6 space-y-4 overflow-y-auto flex-1">
                {userModalFeedback && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{userModalFeedback}</span>
                  </div>
                )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">Nome Completo *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: João da Silva"
                    value={userFormData.name}
                    onChange={(e) => onUserFormChange({ ...userFormData, name: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">Usuário de Login *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: joao.silva"
                    value={userFormData.username}
                    onChange={(e) => onUserFormChange({ ...userFormData, username: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-purple-500 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">
                    {editingUserId ? 'Nova Senha (vazio para manter)' : 'Senha de Acesso *'}
                  </label>
                  <input
                    type="password"
                    placeholder={editingUserId ? 'Manter senha atual...' : 'Mínimo 6 caracteres'}
                    value={userFormData.password}
                    onChange={(e) => onUserFormChange({ ...userFormData, password: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">Cargo / Papel</label>
                  <select
                    value={userFormData.role}
                    onChange={(e) => {
                      const newRole = e.target.value as 'admin' | 'operador';
                      onUserFormChange({
                        ...userFormData,
                        role: newRole,
                        permissions: newRole === 'admin' ? { ...DEFAULT_ADMIN_PERMISSIONS } : userFormData.permissions
                      });
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs text-white focus:outline-none focus:border-purple-500"
                  >
                    <option value="operador">Operador / Colaborador (Personalizado)</option>
                    <option value="admin">Administrador (Acesso Irrestrito)</option>
                  </select>
                </div>
              </div>

              {userFormData.role === 'operador' && (
                <div className="space-y-3 border-t border-slate-800/80 pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-bold text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-purple-400" />
                      <span>Permissões por Módulo ({PERMISSION_MODULES_LIST.length} módulos)</span>
                    </label>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span className="text-slate-400">Perfis prontos:</span>
                      <button
                        type="button"
                        onClick={() => onApplyPermissionPreset('balcao')}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                      >
                        Operador Balcão
                      </button>
                      <button
                        type="button"
                        onClick={() => onApplyPermissionPreset('tecnico')}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
                      >
                        Técnico Bancada
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
                    {PERMISSION_MODULES_LIST.map((m) => {
                      const isChecked = !!userFormData.permissions[m.key];
                      return (
                        <label
                          key={m.key}
                          className={`flex items-start gap-2.5 p-2 rounded-xl border cursor-pointer transition ${
                            isChecked
                              ? 'bg-purple-950/30 border-purple-500/40 text-purple-200'
                              : 'bg-slate-950/60 border-slate-800/80 text-slate-400 hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) =>
                              onUserFormChange({
                                ...userFormData,
                                permissions: {
                                  ...userFormData.permissions,
                                  [m.key]: e.target.checked
                                }
                              })
                            }
                            className="mt-0.5 rounded border-slate-700 text-purple-600 focus:ring-0 w-3.5 h-3.5"
                          />
                          <div className="min-w-0">
                            <span className="font-semibold text-xs block text-white leading-tight">
                              {m.icon} {m.label}
                            </span>
                            <span className="text-[11px] font-medium text-slate-400 block leading-snug mt-0.5">{m.desc}</span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              </div>

              <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={onCloseUserModal}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs shadow-md shadow-purple-600/25 transition disabled:opacity-50"
                >
                  {savingUser && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingUserId ? 'Salvar Alterações' : 'Criar Usuário'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Vendedor */}
      {sellerModalOpen && renderModalPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <BadgeDollarSign className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">
                  {editingSeller ? 'Editar Vendedor' : 'Cadastrar Novo Vendedor'}
                </h3>
              </div>
              <button
                type="button"
                onClick={onCloseSellerModal}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={onSaveSellerForm} className="p-5 space-y-4">
              {sellerFeedback && (
                <div
                  className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                    sellerFeedback.type === 'success'
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                  }`}
                >
                  <span>{sellerFeedback.message}</span>
                </div>
              )}

              <div>
                <label className="text-xs font-semibold text-slate-200 block mb-1">Nome Completo do Vendedor *</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Carlos Oliveira"
                  value={sellerFormData.name}
                  onChange={(e) => onSellerFormChange({ ...sellerFormData, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500 uppercase"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">Telefone / WhatsApp</label>
                  <input
                    type="text"
                    placeholder="(00) 00000-0000"
                    value={sellerFormData.phone}
                    onChange={(e) => onSellerFormChange({ ...sellerFormData, phone: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-200 block mb-1">Comissão Padrão (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={sellerFormData.commissionRate}
                    onChange={(e) => onSellerFormChange({ ...sellerFormData, commissionRate: Number(e.target.value) })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2.5 text-xs font-semibold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={sellerFormData.active}
                  onChange={(e) => onSellerFormChange({ ...sellerFormData, active: e.target.checked })}
                  className="rounded border-slate-700 text-emerald-600 focus:ring-0 w-4 h-4 cursor-pointer"
                />
                <span>Vendedor Ativo (disponível no PDV e OS)</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onCloseSellerModal}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingSeller}
                  className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/25 transition disabled:opacity-50"
                >
                  {savingSeller && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingSeller ? 'Salvar Vendedor' : 'Cadastrar Vendedor'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
