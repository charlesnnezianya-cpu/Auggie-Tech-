import {
  getCountries,
  getCountryCallingCode,
  isValidPhoneNumber,
  parsePhoneNumberFromString,
  CountryCode,
} from 'libphonenumber-js';

export interface Country {
  name: string;
  code: string;
  dialCode: string;
  flag: string;
}

const REGION_DISPLAY_OVERRIDES: Record<string, string> = {
  AC: 'Ascension Island',
  TA: 'Tristan da Cunha',
};

function isoToFlagEmoji(isoCode: string): string {
  const clean = isoCode.toUpperCase();
  if (!/^[A-Z]{2}$/.test(clean)) return '🌐';
  return String.fromCodePoint(
    0x1f1e6 + (clean.charCodeAt(0) - 65),
    0x1f1e6 + (clean.charCodeAt(1) - 65)
  );
}

function buildWorldCountries(): Country[] {
  let displayNames: Intl.DisplayNames | null = null;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
      displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
    }
  } catch {
    displayNames = null;
  }

  const countries: Country[] = [];
  for (const rawCode of getCountries()) {
    const code = rawCode.toUpperCase() as CountryCode;
    let dialDigits = '';
    try {
      dialDigits = getCountryCallingCode(code);
    } catch {
      continue;
    }

    let name = REGION_DISPLAY_OVERRIDES[code] || code;
    if (!REGION_DISPLAY_OVERRIDES[code] && displayNames) {
      try {
        name = displayNames.of(code) || code;
      } catch {
        name = code;
      }
    }

    countries.push({
      name,
      code,
      dialCode: `+${dialDigits}`,
      flag: isoToFlagEmoji(code),
    });
  }

  return countries.sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  );
}

export const WORLD_COUNTRIES: Country[] = buildWorldCountries();

export function findCountryByCode(code?: string | null): Country {
  const target = (code || 'NG').trim().toUpperCase();
  return (
    WORLD_COUNTRIES.find((c) => c.code === target) ||
    WORLD_COUNTRIES.find((c) => c.code === 'NG') ||
    WORLD_COUNTRIES[0]
  );
}

export function findCountryByName(name?: string | null): Country | undefined {
  const target = (name || '').trim().toLowerCase();
  if (!target) return undefined;
  return WORLD_COUNTRIES.find((c) => c.name.toLowerCase() === target);
}

export function filterCountries(query: string): Country[] {
  const q = query.trim().toLowerCase();
  if (!q) return WORLD_COUNTRIES;
  const qNoPlus = q.replace(/^\+/, '');
  return WORLD_COUNTRIES.filter((c) => {
    const dialNoPlus = c.dialCode.replace(/^\+/, '');
    return (
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.dialCode.includes(q) ||
      (qNoPlus.length > 0 && dialNoPlus.startsWith(qNoPlus))
    );
  });
}

export function getPhonePlaceholder(countryCode: string): string {
  const placeholders: Record<string, string> = {
    NG: '801 234 5678',
    US: '201 555 0123',
    CA: '416 555 0198',
    GB: '7911 123456',
    GH: '24 123 4567',
    ZA: '71 123 4567',
    KE: '712 345 678',
    AE: '50 123 4567',
    DE: '1512 3456789',
    FR: '6 12 34 56 78',
    IN: '98765 43210',
    AU: '412 345 678',
  };
  return placeholders[countryCode.toUpperCase()] || 'Phone number';
}

export function validatePhoneForCountry(
  rawValue: string,
  countryCode: string
): { isValid: boolean; e164: string; national: string } {
  const trimmed = (rawValue || '').trim();
  const code = (countryCode || 'NG').toUpperCase() as CountryCode;
  if (!trimmed) {
    return { isValid: false, e164: '', national: '' };
  }

  // First try parsing directly as international (+...) or national within selected country
  try {
    const parsedDirect = parsePhoneNumberFromString(trimmed, code);
    if (parsedDirect && parsedDirect.isValid()) {
      return {
        isValid: true,
        e164: parsedDirect.format('E.164'),
        national: parsedDirect.formatNational(),
      };
    }

    // Also try with dial code prefix if user pasted digits without leading '+'
    const country = findCountryByCode(code);
    const digitsOnly = trimmed.replace(/\D/g, '');
    if (digitsOnly) {
      const candidate = `${country.dialCode}${digitsOnly}`;
      if (isValidPhoneNumber(candidate, code)) {
        const parsedWithDial = parsePhoneNumberFromString(candidate, code);
        return {
          isValid: true,
          e164: parsedWithDial ? parsedWithDial.format('E.164') : candidate,
          national: parsedWithDial ? parsedWithDial.formatNational() : trimmed,
        };
      }
      // Handle local numbers pasted with leading trunk zero (e.g. 0801... for NG)
      const strippedZero = digitsOnly.replace(/^0+/, '');
      if (strippedZero && strippedZero !== digitsOnly) {
        const candidateNoZero = `${country.dialCode}${strippedZero}`;
        if (isValidPhoneNumber(candidateNoZero, code)) {
          const parsedNoZero = parsePhoneNumberFromString(candidateNoZero, code);
          return {
            isValid: true,
            e164: parsedNoZero ? parsedNoZero.format('E.164') : candidateNoZero,
            national: parsedNoZero ? parsedNoZero.formatNational() : trimmed,
          };
        }
      }
    }
  } catch {
    return { isValid: false, e164: '', national: trimmed };
  }

  return { isValid: false, e164: '', national: trimmed };
}
