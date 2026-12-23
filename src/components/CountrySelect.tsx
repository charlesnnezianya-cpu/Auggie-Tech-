import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check } from 'lucide-react';
import { Country, filterCountries, findCountryByCode } from '../data/countries';

interface CountrySelectProps {
  value: string; // country code (ISO alpha-2)
  onChange: (country: Country) => void;
  disabled?: boolean;
  id?: string;
}

export const CountrySelect: React.FC<CountrySelectProps> = ({
  value,
  onChange,
  disabled = false,
  id,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = findCountryByCode(value);
  const filtered = useMemo(() => filterCountries(searchQuery), [searchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchQuery, isOpen]);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const handleSelect = (country: Country) => {
    onChange(country);
    setIsOpen(false);
    setSearchQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.min(filtered.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter' && filtered[highlightedIndex]) {
      e.preventDefault();
      handleSelect(filtered[highlightedIndex]);
    }
  };

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        className="w-full min-h-[42px] flex items-center justify-between gap-2 bg-white/[0.045] hover:bg-white/[0.065] border border-white/15 focus:border-sky-400 focus:bg-white/[0.07] rounded-lg px-3 py-2 text-sm text-slate-100 transition-colors focus:outline-none disabled:opacity-50"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <span className="text-base leading-none shrink-0" aria-hidden="true">
            {selected.flag}
          </span>
          <span className="truncate font-medium">{selected.name}</span>
          <span className="text-xs font-mono text-slate-400 shrink-0 tabular-nums">
            {selected.dialCode}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label="Select country"
          onKeyDown={handleKeyDown}
          className="absolute bottom-full sm:bottom-auto sm:top-full left-0 right-0 mb-1.5 sm:mb-0 sm:mt-1.5 bg-[#0f1d35] border border-white/15 rounded-xl shadow-2xl z-[60] overflow-hidden"
        >
          <div className="p-2 border-b border-white/10">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search country or code (+234)..."
                aria-label="Search country or calling code"
                className="w-full bg-white/[0.05] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div ref={listRef} className="max-h-56 overflow-y-auto divide-y divide-white/[0.05]">
            {filtered.length === 0 ? (
              <div className="py-5 px-3 text-center text-xs text-slate-400">
                No matching countries found.
              </div>
            ) : (
              filtered.map((c, idx) => {
                const isSelected = c.code === selected.code;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={c.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelect(c)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                      isSelected
                        ? 'bg-sky-500/15 text-sky-200 font-semibold'
                        : isHighlighted
                          ? 'bg-white/[0.07] text-white'
                          : 'text-slate-200 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span className="text-base leading-none shrink-0" aria-hidden="true">
                        {c.flag}
                      </span>
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-slate-400 tabular-nums">{c.dialCode}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-sky-400" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
