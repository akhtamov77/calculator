export const PRIMARY_CURRENCIES = ['USD', 'EUR', 'RUB', 'UZS'];
export const FEATURED_FOREIGN_CURRENCIES = ['USD', 'EUR', 'RUB'];

/**
 * Normalize raw CBU API array into a currency map keyed by 3-letter code
 * and extract the active rate Date string (DD.MM.YYYY).
 */
export function normalizeCbuRates(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error("Markaziy bank API'si bo'sh ma'lumot qaytardi.");
  }

  const currencies = new Map();
  let activeDate = '';

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const code = String(item.Ccy || '').trim().toUpperCase();
    const rate = Number.parseFloat(item.Rate);
    const nominal = Number.parseFloat(item.Nominal);
    const diff = Number.parseFloat(item.Diff ?? '0');

    if (!code || !Number.isFinite(rate) || rate <= 0 || !Number.isFinite(nominal) || nominal <= 0) {
      continue;
    }

    if (!activeDate && typeof item.Date === 'string' && item.Date.trim()) {
      activeDate = item.Date.trim();
    }

    currencies.set(code, {
      code,
      nameUz: String(item.CcyNm_UZ || item.CcyNm_EN || code).trim(),
      nameEn: String(item.CcyNm_EN || code).trim(),
      nominal,
      rate,
      unitRateInUzs: rate / nominal,
      diff: Number.isFinite(diff) ? diff : 0,
      date: typeof item.Date === 'string' ? item.Date.trim() : activeDate
    });
  }

  if (currencies.size === 0) {
    throw new Error("API javobida yaroqli valyuta kurslari topilmadi.");
  }

  currencies.set('UZS', {
    code: 'UZS',
    nameUz: "O‘zbekiston so‘mi",
    nameEn: 'Uzbekistani Som',
    nominal: 1,
    rate: 1,
    unitRateInUzs: 1,
    diff: 0,
    date: activeDate
  });

  return {
    date: activeDate,
    currencies
  };
}

/**
 * Convert an amount between any two currencies using unit rates (Rate / Nominal).
 */
export function convertCurrency(amount, fromCode, toCode, currencies) {
  if (!Number.isFinite(amount) || amount < 0) {
    return null;
  }
  const from = currencies.get(fromCode);
  const to = currencies.get(toCode);
  if (!from || !to) {
    return null;
  }
  if (fromCode === toCode) {
    return amount;
  }
  return (amount * from.unitRateInUzs) / to.unitRateInUzs;
}

/**
 * Convert an amount from one currency into a list of target currencies.
 */
export function convertToCurrencies(amount, fromCode, targetCodes, currencies) {
  return targetCodes.map((toCode) => {
    const target = currencies.get(toCode);
    const converted = convertCurrency(amount, fromCode, toCode, currencies);
    const unitRate = convertCurrency(1, fromCode, toCode, currencies);
    return {
      code: toCode,
      nameUz: target ? target.nameUz : toCode,
      nominal: target ? target.nominal : 1,
      rate: target ? target.rate : null,
      amount: converted,
      unitRate,
      isSource: fromCode === toCode
    };
  });
}

/**
 * Parse a user-entered decimal string allowing spaces and commas.
 */
export function parseAmountInput(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const cleaned = rawValue.replace(/\s+/g, '').replace(',', '.').trim();
  if (!cleaned) return 0;
  if (!/^\d*\.?\d*$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Format converted numbers cleanly for display without trailing zeros.
 */
export function formatNumber(value, maxDecimals = 2) {
  if (!Number.isFinite(value)) return '0';
  const rounded = Number(value.toFixed(maxDecimals));
  const parts = rounded.toString().split('.');
  const intFormatted = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  if (!parts[1]) return intFormatted;
  return `${intFormatted}.${parts[1]}`;
}

/**
 * Format an input value cleanly while preserving reasonable precision for small unit rates.
 */
export function formatConvertedAmount(value) {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  if (Math.abs(value) < 0.01) {
    return formatNumber(value, 6);
  }
  if (Math.abs(value) < 1) {
    return formatNumber(value, 4);
  }
  return formatNumber(value, 2);
}

/**
 * Convert DD.MM.YYYY (from CBU API) into YYYY-MM-DD (for HTML date input).
 */
export function cbuDateToIso(cbuDate) {
  if (typeof cbuDate !== 'string') return '';
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(cbuDate.trim());
  if (!match) return '';
  return `${match[3]}-${match[2]}-${match[1]}`;
}
