import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Search, ChevronDown, Check } from 'lucide-react';
import {
  Country,
  filterCountries,
  findCountryByCode,
  getPhonePlaceholder,
  validatePhoneForCountry,
} from '../data/countries';

interface InternationalPhoneInputProps {
  value: string;
  onChange: (phone: string, country: Country, isValid: boolean) => void;
  defaultCountryCode?: string;
  disabled?: boolean;
  id?: string;
}

export const InternationalPhoneInput: React.FC<InternationalPhoneInputProps> = ({
  value,
  onChange,
  defaultCountryCode = 'NG',
  disabled = false,
  id,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [selectedCountry, setSelectedCountry] = useState<Country>(() =>
    findCountryByCode(defaultCountryCode)
  );
  const [hasManuallyPickedCountry, setHasManuallyPickedCountry] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const filteredCountries = useMemo(() => filterCountries(searchQuery), [searchQuery]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [searchQuery, isOpen]);

  useEffect(() => {
    if (isOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [isOpen]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  // Sync phone country code when destination country changes, unless user manually picked a different phone country or already entered digits
  useEffect(() => {
    if (hasManuallyPickedCountry || (value || '').trim()) return;
    const matched = findCountryByCode(defaultCountryCode);
    if (matched.code !== selectedCountry.code) {
      setSelectedCountry(matched);
      onChange(value, matched, false);
    }
  }, [defaultCountryCode, hasManuallyPickedCountry, selectedCountry.code, value, onChange]);

  const validation = useMemo(
    () => validatePhoneForCountry(value, selectedCountry.code),
    [value, selectedCountry.code]
  );

  const handleSelectCountry = (country: Country) => {
    setHasManuallyPickedCountry(true);
    setSelectedCountry(country);
    setIsOpen(false);
    setSearchQuery('');
    const result = validatePhoneForCountry(value, country.code);
    onChange(value, country, result.isValid);
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const result = validatePhoneForCountry(val, selectedCountry.code);
    onChange(val, selectedCountry, result.isValid);
  };

  const handleDropdownKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.min(filteredCountries.length - 1, prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter' && filteredCountries[highlightedIndex]) {
      e.preventDefault();
      handleSelectCountry(filteredCountries[highlightedIndex]);
    }
  };

  const showInvalidHint = value.trim().length >= 4 && !validation.isValid;

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Unified flat input group */}
      <div
        className={`flex items-stretch min-h-[42px] bg-white/[0.045] border rounded-lg transition-colors focus-within:bg-white/[0.07] ${
          showInvalidHint
            ? 'border-amber-400/60 focus-within:border-amber-400'
            : 'border-white/15 focus-within:border-sky-400'
        } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
      >
        {/* Country Selector Button */}
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-label={`Select calling code. Current: ${selectedCountry.name} ${selectedCountry.dialCode}`}
          onClick={() => setIsOpen((prev) => !prev)}
          className="flex items-center gap-1.5 px-3 py-2 text-slate-100 text-sm shrink-0 border-r border-white/12 hover:bg-white/[0.05] rounded-l-lg transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400"
        >
          <span className="text-base leading-none" aria-hidden="true">
            {selectedCountry.flag}
          </span>
          <span className="font-mono text-xs font-medium text-sky-300 tabular-nums">
            {selectedCountry.dialCode}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {/* Phone Number Input */}
        <input
          id={id}
          type="tel"
          inputMode="tel"
          required
          disabled={disabled}
          maxLength={32}
          autoComplete="tel-national"
          placeholder={getPhonePlaceholder(selectedCountry.code)}
          value={value}
          onChange={handlePhoneChange}
          aria-invalid={showInvalidHint}
          className="flex-1 min-w-0 bg-transparent px-3 py-2 text-white text-sm placeholder:text-slate-500 focus:outline-none font-mono tabular-nums"
        />
      </div>

      {showInvalidHint && (
        <p className="mt-1 text-[11px] text-amber-300/90">
          Enter a valid {selectedCountry.name} phone number ({selectedCountry.dialCode}).
        </p>
      )}

      {/* Searchable Country Dropdown */}
      {isOpen && (
        <div
          role="listbox"
          aria-label="Select country calling code"
          onKeyDown={handleDropdownKeyDown}
          className="absolute top-full left-0 mt-1.5 w-[min(21rem,calc(100vw-2rem))] max-w-full bg-[#0f1d35] border border-white/15 rounded-xl shadow-2xl z-[60] overflow-hidden"
        >
          <div className="p-2 border-b border-white/10">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search country or code (+234)..."
                aria-label="Search country or calling code"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-white/[0.05] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-white text-xs placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-white/[0.05]">
            {filteredCountries.length === 0 ? (
              <div className="py-5 px-3 text-center text-xs text-slate-400">
                No matching countries found.
              </div>
            ) : (
              filteredCountries.map((c, idx) => {
                const isSelected = selectedCountry.code === c.code;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={c.code}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectCountry(c)}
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
