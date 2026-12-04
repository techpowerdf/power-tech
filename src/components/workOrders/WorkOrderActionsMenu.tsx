import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Eye,
  MoreVertical,
  Edit,
  PlusCircle,
  MessageSquare,
  Star,
  Printer,
  Trash2
} from 'lucide-react';
import { WorkOrder } from '../../types';

interface WorkOrderActionsMenuProps {
  workOrder: WorkOrder;
  canDelete?: boolean;
  showReviewAction?: boolean;
  onView: (os: WorkOrder) => void;
  onEdit: (os: WorkOrder) => void;
  onAddItems: (os: WorkOrder) => void;
  onSendWhatsApp: (os: WorkOrder) => void;
  onSendReview: (os: WorkOrder) => void;
  onPrint: (os: WorkOrder) => void;
  onDelete?: (os: WorkOrder) => void;
  compact?: boolean;
}

interface MenuPosition {
  top: number;
  left: number;
  openUpwards: boolean;
}

export const WorkOrderActionsMenu: React.FC<WorkOrderActionsMenuProps> = ({
  workOrder,
  canDelete = false,
  showReviewAction = true,
  onView,
  onEdit,
  onAddItems,
  onSendWhatsApp,
  onSendReview,
  onPrint,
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

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const menuWidth = 224;
    const estimatedMenuHeight = canDelete ? 310 : 265;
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
        onClick={() => onView(workOrder)}
        className={`inline-flex items-center justify-center gap-1 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 transition ${
          compact ? 'px-2.5 py-1.5 text-[11px] font-semibold' : 'p-1.5'
        }`}
        title="Visualizar Ordem de Serviço"
      >
        <Eye className="app-action-icon" />
        {compact && <span>Ver</span>}
      </button>

      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleMenu}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label={`Mais ações da OS #${workOrder.number}`}
        title={`Ações da OS #${workOrder.number}`}
        className={`inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition ${
          compact ? 'px-2.5 py-1.5 text-[11px] font-semibold' : 'px-2 py-1.5 text-[11px] font-semibold'
        }`}
      >
        <MoreVertical className="app-action-icon" />
        <span>Ações</span>
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-50"
            onClick={() => setIsOpen(false)}
          >
            <div
              role="menu"
              aria-label={`Menu de ações da OS #${workOrder.number}`}
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                top: `${position.top}px`,
                left: `${position.left}px`,
                width: '224px',
                transform: position.openUpwards ? 'translateY(-100%)' : undefined
              }}
              className="bg-slate-900 border border-slate-800 rounded-xl shadow-2xl py-1.5 text-xs overflow-hidden"
            >
              <div className="px-3 py-1.5 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  OS #{workOrder.number}
                </span>
                <span className="text-[10px] font-semibold text-blue-400 truncate max-w-[130px]">
                  {workOrder.customerName}
                </span>
              </div>

              <div className="py-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onView(workOrder))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>Visualizar OS</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onEdit(workOrder))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Edit className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>Editar OS</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onAddItems(workOrder))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Adicionar Peça / Serviço</span>
                </button>
              </div>

              <div className="border-t border-slate-800 py-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onSendWhatsApp(workOrder))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Enviar via WhatsApp</span>
                </button>

                {showReviewAction && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onSendReview(workOrder))}
                    className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                  >
                    <Star className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Enviar Avaliação</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(() => onPrint(workOrder))}
                  className="w-full px-3 py-2 text-left text-slate-200 hover:bg-slate-500/15 flex items-center gap-2.5 font-medium transition-colors"
                >
                  <Printer className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>Imprimir / Salvar PDF</span>
                </button>
              </div>

              {canDelete && onDelete && (
                <div className="border-t border-slate-800 pt-1">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runAction(() => onDelete(workOrder))}
                    className="w-full px-3 py-2 text-left text-rose-400 hover:bg-rose-500/10 flex items-center gap-2.5 font-semibold transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Excluir OS</span>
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
