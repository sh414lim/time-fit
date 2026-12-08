// Presentation-only adapter. Keep the domain/API decimal contract strict.
export function normalizeManualMoneyInput(value) {
  if (typeof value !== 'string' || value.length > 64) return value;
  const text = value.trim();
  // Never strip arbitrary punctuation or use Number: malformed grouping must fail.
  return /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replace(/,/g, '') : value;
}
