import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpCircle,
  SlidersHorizontal,
  History,
  Edit,
  Ban,
  RotateCcw,
  Trash2,
  MoreVertical
} from 'lucide-react';
import { Product } from '../../types';

interface ProductActionsMenuProps {
  product: Product;
  canManageInventory?: boolean;
  canDelete?: boolean;
  disabled?: boolean;
  compact?: boolean;
  onStockEntry?: (product: Product) => void;
  onStockAdjust?: (product: Product) => void;
  onViewHistory: (product: Product) => void;
  onEdit: (product: Product) => void;
  onInactivate?: (product: Product) => void;
  onReactivate?: (product: Product) => void;
  onDelete?: (product: Product) => void;
}

interface MenuPosition {
  top: number;
  left: number;
  openUpwards: boolean;
}

export const ProductActionsMenu: React.FC<ProductActionsMenuProps> = ({
  product,
  canManageInventory = true,
  canDelete = true,
  disabled = false,
  compact = false,
  onStockEntry,
  onStockAdjust,
  onViewHistory,
  onEdit,
  onInactivate,
  onReactivate,
  onDelete
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({
    top: 0,
    left: 0,
    openUpwards: false
  });
  const triggerRef = useRef<HTMLButtonElement>(null);

  const isPhysical = product.category !== 'mao_de_obra';
  const isProductActive = product.isActive !== false;

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 228;
    const estimatedMenuHeight = canDelete ? 300 : 250;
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
    if (disabled) return;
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

  if (!canManageInventory) {
    return (
      <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">
        Somente leitura
      </span>
    );
  }

  return (
    <div className="inline-flex items-center justify-center gap-1.5">
      {isPhysical && isProductActive && onStockEntry && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onStockEntry(product)}
          className={`inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 transition disabled:opacity-50 ${
            compact ? 'px-2.5 py-1.5 text-[11px] font-semibold' : 'p-1.5'
          }`}
          title="Registrar Entrada de Estoque"
          aria-label={`Entrada de estoque para ${product.name}`}
        >
          <ArrowUpCircle className="w-3.5 h-3.5" />
          {compact && <span>Entrada</span>}
        </button>
      )}

      {!isProductActive && onReactivate && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onReactivate(product)}
          className={`inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/20 transition disabled:opacity-50 ${
            compact ? 'px-2.5 py-1.5 text-[11px] font-semibold' : 'px-2 py-1.5 text-[11px] font-semibold'
          }`}
          title="Reativar Produto"
          aria-label={`Reativar Produto ${product.name}`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reativar</span>
        </button>
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleToggleMenu}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Mais ações de ${product.name}`}
        title={`Ações de ${product.name}`}
        className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50"
      >
        <MoreVertical className="w-3.5 h-3.5" />
        <span>Ações</span>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-50" onClick={() => setIsOpen(false)}>
            <div
              role="menu"
              aria-label={`Menu de ações de ${product.name}`}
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
                <span className="text-[10px] font-mono text-slate-400 block truncate">
                  {product.code || 'S/N'}
                </span>
                <span className="text-[11px] font-bold text-white block truncate">
                  {product.name}
                </span>
              </div>

              {isPhysical && isProductActive && (onStockEntry || onStockAdjust) && (
                <div className="py-1">
                  {onStockEntry && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(() => onStockEntry(product))}
                      className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Entrada de Estoque</span>
                    </button>
                  )}

                  {onStockAdjust && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => runAction(() => onStockAdjust(product))}
                      className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>Ajuste de Estoque (+/-)</span>
                    </button>
                  )}
                </div>
              )}

              <div className="border-t border-slate-800 py-1 first:border-t-0">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onViewHistory(product))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <History className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>Histórico de Movimentações</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onEdit(product))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Edit className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Editar Cadastro</span>
                </button>

                {isProductActive && onInactivate && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onInactivate(product))}
                    className="w-full px-3 py-2 text-left text-amber-300 hover:bg-amber-500/10 flex items-center gap-2.5 font-medium transition-colors"
                  >
                    <Ban className="w-3.5 h-3.5 shrink-0" />
                    <span>Inativar Produto</span>
                  </button>
                )}

                {!isProductActive && onReactivate && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onReactivate(product))}
                    className="w-full px-3 py-2 text-left text-emerald-400 hover:bg-emerald-500/10 flex items-center gap-2.5 font-medium transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>Reativar Produto</span>
                  </button>
                )}
              </div>

              {canDelete && onDelete && (
                <div className="border-t border-slate-800 pt-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onDelete(product))}
                    className="w-full px-3 py-2 text-left text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5 font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Excluir Produto</span>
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
