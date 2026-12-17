'use strict';

/**
 * Phone number parser / normaliser.
 *
 * Accepts a messy pasted list (newlines, commas, semicolons, tabs, spaces, dashes,
 * brackets, "+" or "00" prefixes, Arabic-Indic digits, CSV rows with names) and returns
 * WhatsApp JIDs (<digits>@c.us) plus a summary of everything that was skipped and why.
 */

const MIN_DIGITS = 8;
const MAX_DIGITS = 15; // E.164 maximum

/** Converts Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits to ASCII. */
function toAsciiDigits(text) {
  return String(text)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Normalises one phone number string.
 * @returns {{ok: true, number: string} | {ok: false, reason: string}}
 */
function normalizeNumber(raw, defaultCountry = '20') {
  const s = toAsciiDigits(raw).trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (/[^0-9+\s\-().]/.test(s)) return { ok: false, reason: 'contains letters or symbols' };

  const hasPlus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!digits) return { ok: false, reason: 'no digits' };

  if (!hasPlus) {
    if (digits.startsWith('00')) {
      digits = digits.slice(2); // 0020101... -> 20101...
    } else if (digits.startsWith('0')) {
      digits = defaultCountry + digits.slice(1); // 01012345678 -> 201012345678
    } else if (defaultCountry === '20' && /^1[0125]\d{8}$/.test(digits)) {
      digits = '20' + digits; // 1012345678 (leading 0 lost, e.g. by Excel)
    }
  }
  // "+20 0101 234 5678": a stray trunk zero after the country code
  if (digits.startsWith('200') && digits.length === 13) digits = '20' + digits.slice(3);

  if (digits.startsWith('20')) {
    // Egyptian mobile numbers: 20 + (10|11|12|15) + 8 digits. Landlines cannot use WhatsApp.
    if (!/^20(10|11|12|15)\d{8}$/.test(digits)) {
      return { ok: false, reason: 'not a valid Egyptian mobile number' };
    }
  }
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) {
    return { ok: false, reason: `wrong length (${digits.length} digits)` };
  }
  return { ok: true, number: digits };
}

/** Splits pasted text into candidate chunks, one per probable number. */
function splitCandidates(text) {
  const chunks = String(text).split(/[\r\n,;\t|]+/).map((c) => c.trim()).filter(Boolean);
  const out = [];
  for (const chunk of chunks) {
    const ascii = toAsciiDigits(chunk);
    if (/[A-Za-z\u0600-\u06FF]/.test(ascii)) {
      // A row such as "Ahmed Ali 0101 234 5678": pull the phone-like parts out of it.
      const found = ascii.match(/\+?\d[\d\s\-().]{6,}\d/g);
      if (found) found.forEach((f) => out.push(f.trim()));
      else out.push(chunk); // no digits at all -> reported as skipped
    } else if (/^[+\d\s\-().]+$/.test(ascii) && ascii.replace(/\D/g, '').length > MAX_DIGITS) {
      // Several numbers separated only by spaces: "01012345678 01112345678"
      ascii.split(/\s+/).filter(Boolean).forEach((t) => out.push(t));
    } else {
      out.push(chunk);
    }
  }
  return out;
}

/**
 * Parses a pasted list.
 * @returns {{valid: {input: string, number: string, jid: string}[],
 *            skipped: {input: string, reason: string}[],
 *            summary: {total: number, valid: number, skipped: number, duplicates: number}}}
 */
function parseNumbers(text, { defaultCountry = '20' } = {}) {
  const valid = [];
  const skipped = [];
  const seen = new Set();
  let duplicates = 0;
  const candidates = splitCandidates(text || '');

  for (const input of candidates) {
    const r = normalizeNumber(input, defaultCountry);
    if (!r.ok) {
      skipped.push({ input, reason: r.reason });
      continue;
    }
    if (seen.has(r.number)) {
      duplicates += 1;
      skipped.push({ input, reason: 'duplicate' });
      continue;
    }
    seen.add(r.number);
    valid.push({ input, number: r.number, jid: `${r.number}@c.us` });
  }

  return {
    valid,
    skipped,
    summary: { total: candidates.length, valid: valid.length, skipped: skipped.length, duplicates },
  };
}

module.exports = { parseNumbers, normalizeNumber, toAsciiDigits };
