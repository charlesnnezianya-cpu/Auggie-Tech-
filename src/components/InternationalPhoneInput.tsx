import React, { useState, useRef, useEffect } from 'react';
import { Search, ChevronDown } from 'lucide-react';
import { WORLD_COUNTRIES, Country } from '../data/countries';
import { isValidPhoneNumber } from 'libphonenumber-js';

interface InternationalPhoneInputProps {
  value: string;
  onChange: (phone: string, country: Country, isValid: boolean) => void;
  defaultCountryCode?: string;
}

export const InternationalPhoneInput: React.FC<InternationalPhoneInputProps> = ({
  value,
  onChange,
  defaultCountryCode = 'US',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCountry, setSelectedCountry] = useState<Country>(
    WORLD_COUNTRIES.find((c) => c.code === defaultCountryCode) || WORLD_COUNTRIES[0]
  );
  const dropdownRef = useRef<HTMLDivElement>(null);

  const filteredCountries = WORLD_COUNTRIES.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.dialCode.includes(searchQuery) ||
      c.code.toLowerCase().includes(searchQuery.toLowerCase())
  );

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const evaluatePhoneValidity = (rawVal: string, country: Country): boolean => {
    const trimmed = (rawVal || '').trim();
    if (!trimmed) return false;
    const fullNumber = trimmed.startsWith('+') ? trimmed : `${country.dialCode}${trimmed}`;
    return isValidPhoneNumber(fullNumber, country.code as any);
  };

  useEffect(() => {
    if ((value || '').trim()) return;
    const matched = WORLD_COUNTRIES.find((c) => c.code === defaultCountryCode);
    if (matched && matched.code !== selectedCountry.code) {
      setSelectedCountry(matched);
      onChange(value, matched, false);
    }
  }, [defaultCountryCode]);

  const handleSelectCountry = (country: Country) => {
    setSelectedCountry(country);
    setIsOpen(false);
    setSearchQuery('');
    const isValid = evaluatePhoneValidity(value, country);
    onChange(value, country, isValid);
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const isValid = evaluatePhoneValidity(val, selectedCountry);
    onChange(val, selectedCountry, isValid);
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <div className="flex gap-2">
        {/* Country Selector Button */}
        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          className="flex items-center gap-2 bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl px-3.5 py-2.5 text-white text-sm shrink-0 transition-colors focus:outline-none focus:border-cyan-400"
        >
          <span className="text-base">{selectedCountry.flag}</span>
          <span className="font-mono text-xs font-bold text-cyan-400">{selectedCountry.dialCode}</span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        </button>

        {/* Phone Number Input */}
        <input
          type="tel"
          required
          maxLength={32}
          placeholder="801 234 5678"
          value={value}
          onChange={handlePhoneChange}
          className="w-full bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 text-white text-sm focus:outline-none focus:border-cyan-400 font-mono"
        />
      </div>

      {/* Searchable Country Dropdown */}
      {isOpen && (
        <div className="absolute top-full left-0 mt-2 w-[min(20rem,calc(100vw-3rem))] max-w-full bg-slate-900 border border-cyan-500/40 rounded-2xl shadow-2xl z-50 overflow-hidden animate-fadeIn">
          <div className="p-3 border-b border-slate-800 bg-slate-950">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Search country or code (+234)..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-white text-xs focus:outline-none focus:border-cyan-400"
                autoFocus
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-800/50">
            {filteredCountries.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">No country found</div>
            ) : (
              filteredCountries.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  onClick={() => handleSelectCountry(c)}
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between text-xs hover:bg-slate-800 transition-colors ${
                    selectedCountry.code === c.code ? 'bg-cyan-500/10 text-cyan-300 font-bold' : 'text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">{c.flag}</span>
                    <span className="font-medium">{c.name}</span>
                  </div>
                  <span className="font-mono text-cyan-400">{c.dialCode}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
