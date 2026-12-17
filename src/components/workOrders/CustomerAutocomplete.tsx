import React, { useMemo, useRef, useState } from 'react';
import { Check, Search, UserCheck, Users, X } from 'lucide-react';
import { Customer } from '../../types';
import { cleanDigits } from '../../services/cnpj';

interface CustomerAutocompleteProps {
  customers: Customer[];
  selectedCustomerId: string;
  searchText: string;
  onSearchTextChange: (value: string) => void;
  onSelectCustomer: (customer: Customer | null) => void;
}

function normalizeSearchStr(val: unknown): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterCustomersForAutocomplete(customers: Customer[], rawQuery: string): Customer[] {
  const list = Array.isArray(customers) ? customers : [];
  const qNorm = normalizeSearchStr(rawQuery);
  const qDigits = cleanDigits(rawQuery);

  if (!qNorm && !qDigits) {
    return list.slice(0, 20);
  }

  return list
    .filter((c) => {
      if (!c) return false;
      const nameNorm = normalizeSearchStr(c.name);
      const tradeNorm = normalizeSearchStr(c.tradeName);
      const docRaw = normalizeSearchStr(c.document || (c as any).cpfCnpj);
      const docDigits = cleanDigits(c.document || (c as any).cpfCnpj);
      const phoneDigits = cleanDigits(c.phone || c.whatsapp);

      if (qNorm && (nameNorm.includes(qNorm) || tradeNorm.includes(qNorm) || docRaw.includes(qNorm))) {
        return true;
      }
      if (qDigits && (docDigits.includes(qDigits) || phoneDigits.includes(qDigits))) {
        return true;
      }
      return false;
    })
    .slice(0, 20);
}

export const CustomerAutocomplete: React.FC<CustomerAutocompleteProps> = ({
  customers,
  selectedCustomerId,
  searchText,
  onSearchTextChange,
  onSelectCustomer
}) => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedCustomer = useMemo(
    () => (selectedCustomerId ? customers.find((c) => c.id === selectedCustomerId) || null : null),
    [customers, selectedCustomerId]
  );

  // Quando um cliente já foi selecionado e o input ainda exibe exatamente o nome dele,
  // mostra sugestões filtradas apenas se o usuário editar o texto de pesquisa.
  const effectiveFilterQuery = useMemo(() => {
    if (
      selectedCustomer &&
      normalizeSearchStr(searchText) === normalizeSearchStr(selectedCustomer.name)
    ) {
      return '';
    }
    return searchText;
  }, [searchText, selectedCustomer]);

  const suggestions = useMemo(
    () => filterCustomersForAutocomplete(customers, effectiveFilterQuery),
    [customers, effectiveFilterQuery]
  );

  const handleChooseCustomer = (customer: Customer | null) => {
    onSelectCustomer(customer);
    onSearchTextChange(customer ? (customer.name || '').toUpperCase() : '');
    setIsOpen(false);
    setHighlightedIndex(-1);
  };

  const handleClear = () => {
    onSelectCustomer(null);
    onSearchTextChange('');
    setHighlightedIndex(-1);
    setIsOpen(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setIsOpen(true);
      setHighlightedIndex(0);
      return;
    }

    if (!isOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (suggestions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (suggestions.length > 0) {
        setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
        handleChooseCustomer(suggestions[highlightedIndex]);
      } else if (suggestions.length === 1 && effectiveFilterQuery.trim() !== '') {
        handleChooseCustomer(suggestions[0]);
      } else {
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setIsOpen(false);
      setHighlightedIndex(-1);
    }
  };

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          id="os-customer-select"
          name="customerAutocomplete"
          type="text"
          role="combobox"
          aria-expanded={isOpen}
          aria-controls="os-customer-suggestions"
          aria-autocomplete="list"
          autoComplete="off"
          value={searchText}
          onFocus={() => {
            setIsOpen(true);
            setHighlightedIndex(-1);
          }}
          onBlur={() => {
            setIsOpen(false);
            setHighlightedIndex(-1);
          }}
          onChange={(e) => {
            onSearchTextChange(e.target.value);
            if (!isOpen) setIsOpen(true);
            setHighlightedIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Buscar cliente por nome, razão social ou CPF/CNPJ..."
          className={`w-full bg-slate-900 border rounded-lg pl-8 pr-8 py-2 text-xs text-white focus:outline-none focus:border-blue-500 ${
            selectedCustomer ? 'border-emerald-500/50' : 'border-slate-700'
          }`}
        />
        {(searchText || selectedCustomerId) && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleClear}
            className="absolute right-2 p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition"
            title="Limpar seleção / Cliente Avulso"
            aria-label="Limpar seleção de cliente"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && (
        <div
          id="os-customer-suggestions"
          role="listbox"
          className="absolute z-40 mt-1 w-full bg-slate-900 border border-slate-700 rounded-xl shadow-2xl max-h-60 overflow-y-auto divide-y divide-slate-800/80"
        >
          <button
            type="button"
            role="option"
            aria-selected={!selectedCustomerId}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handleChooseCustomer(null)}
            className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition ${
              !selectedCustomerId
                ? 'bg-blue-600/15 text-blue-300 font-semibold'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>Cliente Avulso / Balcão (sem vínculo)</span>
            </span>
            {!selectedCustomerId && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
          </button>

          {suggestions.length > 0 ? (
            suggestions.map((c, idx) => {
              const isSelected = c.id === selectedCustomerId;
              const isHighlighted = idx === highlightedIndex;
              const docDisplay = c.document || (c as any).cpfCnpj || '';
              const phoneDisplay = c.whatsapp || c.phone || '';
              return (
                <button
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleChooseCustomer(c)}
                  className={`w-full text-left px-3 py-2 text-xs transition flex items-start justify-between gap-2 ${
                    isHighlighted
                      ? 'bg-blue-600/25 text-white'
                      : isSelected
                      ? 'bg-emerald-600/15 text-emerald-200'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-bold truncate">{c.name}</div>
                    <div className="text-[10px] text-slate-400 flex flex-wrap gap-x-2">
                      {c.tradeName && <span className="text-blue-300 truncate">{c.tradeName}</span>}
                      {docDisplay && <span className="font-mono">{docDisplay}</span>}
                      {phoneDisplay && <span>{phoneDisplay}</span>}
                    </div>
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />}
                </button>
              );
            })
          ) : (
            <div className="px-3 py-2.5 text-[11px] text-slate-400 italic">
              Nenhum cliente cadastrado encontrado para &ldquo;{searchText}&rdquo;. Preencha os dados manualmente para atendimento avulso.
            </div>
          )}
        </div>
      )}

      {selectedCustomer && (
        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-emerald-400 font-semibold">
          <UserCheck className="w-3 h-3 shrink-0" />
          <span className="truncate">
            Cadastro vinculado ({selectedCustomer.name}) &bull; Não criará cliente duplicado
          </span>
        </div>
      )}
    </div>
  );
};
