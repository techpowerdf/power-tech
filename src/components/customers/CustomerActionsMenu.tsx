import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Eye,
  MoreVertical,
  Edit,
  MessageSquare,
  Wrench,
  ShoppingBag,
  Trash2
} from 'lucide-react';
import { Customer } from '../../types';
import { cleanDigits } from '../../services/cnpj';

interface CustomerActionsMenuProps {
  customer: Customer;
  canDelete?: boolean;
  onViewProfile: (customer: Customer) => void;
  onEdit: (customer: Customer) => void;
  onWhatsApp: (customer: Customer) => void;
  onNewOS?: (customer: Customer) => void;
  onNewSale?: (customer: Customer) => void;
  onDelete?: (customer: Customer) => void;
  compact?: boolean;
}

interface MenuPosition {
  top: number;
  left: number;
  openUpwards: boolean;
}

export const CustomerActionsMenu: React.FC<CustomerActionsMenuProps> = ({
  customer,
  canDelete = true,
  onViewProfile,
  onEdit,
  onWhatsApp,
  onNewOS,
  onNewSale,
  onDelete,
  compact = false
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({
    top: 0,
    left: 0,
    openUpwards: false
  });
  const triggerRef = useRef<HTMLButtonElement>(null);

  const hasValidPhone = Math.max(cleanDigits(customer.whatsapp).length, cleanDigits(customer.phone).length) >= 8;

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 228;
    const estimatedMenuHeight = canDelete ? 290 : 245;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpwards = spaceBelow < estimatedMenuHeight && rect.top > estimatedMenuHeight * 0.6;

    const top = openUpwards
      ? Math.max(8, rect.top - 6)
      : Math.min(window.innerHeight - 8, rect.bottom + 6);

    const rawLeft = rect.right - menuWidth;
    const left = Math.max(8, Math.min(rawLeft, window.innerWidth - menuWidth - 8));

    setPosition({ top, left, openUpwards });
  };

  const handleToggleMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!isOpen) {
      updatePosition();
      setIsOpen(true);
    } else {
      setIsOpen(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    const handleViewportChange = () => {
      setIsOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [isOpen]);

  const runAction = (callback: () => void) => {
    setIsOpen(false);
    callback();
  };

  return (
    <div className="inline-flex items-center justify-center gap-1.5">
      <button
        type="button"
        onClick={() => onViewProfile(customer)}
        className={`inline-flex items-center justify-center gap-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 transition ${
          compact ? 'px-2.5 py-1.5 text-[11px] font-semibold' : 'p-1.5'
        }`}
        title="Ver ficha e histórico do cliente"
      >
        <Eye className="app-action-icon" />
        {compact && <span>Ficha</span>}
      </button>

      {compact && (
        <button
          type="button"
          onClick={() => onWhatsApp(customer)}
          className={`inline-flex items-center justify-center gap-1 rounded-lg border transition px-2.5 py-1.5 text-[11px] font-semibold ${
            hasValidPhone
              ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border-emerald-500/20'
              : 'bg-slate-800/60 text-slate-400 border-slate-800 hover:bg-slate-800'
          }`}
          title={hasValidPhone ? 'Conversar no WhatsApp' : 'Cliente sem telefone cadastrado'}
        >
          <MessageSquare className="app-action-icon" />
          <span>Whats</span>
        </button>
      )}

      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleMenu}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Mais ações do cliente ${customer.name}`}
        title={`Ações de ${customer.name}`}
        className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition px-2 py-1.5 text-[11px] font-semibold"
      >
        <MoreVertical className="app-action-icon" />
        <span>Ações</span>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50" onClick={() => setIsOpen(false)}>
            <div
              role="menu"
              aria-label={`Menu de ações de ${customer.name}`}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: '228px',
                transform: position.openUpwards ? 'translateY(-100%)' : undefined
              }}
              className="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl py-1.5 text-xs overflow-hidden"
            >
              <div className="px-3 py-1.5 border-b border-slate-800 bg-slate-950/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block truncate">
                  {customer.name}
                </span>
              </div>

              <div className="py-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onViewProfile(customer))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>Ficha e Histórico</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onEdit(customer))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Edit className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Editar Cadastro</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onWhatsApp(customer))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Conversar no WhatsApp</span>
                </button>
              </div>

              {(onNewOS || onNewSale) && (
                <div className="border-t border-slate-800 py-1">
                  {onNewOS && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(() => onNewOS(customer))}
                      className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <Wrench className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>Nova OS para Cliente</span>
                    </button>
                  )}

                  {onNewSale && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(() => onNewSale(customer))}
                      className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <ShoppingBag className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Nova Venda no PDV</span>
                    </button>
                  )}
                </div>
              )}

              {canDelete && onDelete && (
                <div className="border-t border-slate-800 pt-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onDelete(customer))}
                    className="w-full px-3 py-2 text-left text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5 font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Excluir Cliente</span>
                  </button>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
