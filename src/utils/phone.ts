/**
 * Phone identity helpers shared by lead import, inbox matching, and exclusion checks.
 *
 * A WhatsApp number is only comparable after normalization: leads may be stored as
 * "+92 321 4230067", "923214230067" or "03214230067", while Baileys reports the
 * canonical E.164 digits ("923214230067@s.whatsapp.net"). Comparing raw strings
 * (the old behaviour) silently failed to match, so replies created duplicate
 * inbox threads and "previously contacted" exclusion never triggered.
 */

export function phoneDigits(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\D/g, '') : '';
}

/**
 * Canonical comparison key for a phone number, or '' when it is not a plausible
 * number. Leading trunk zeros are dropped and a bare 10-digit local number is
 * treated as US/CA (+1), matching the CSV importer's historical behaviour.
 */
export function normalizePhoneKey(value: unknown): string {
  let digits = phoneDigits(value);
  if (digits.length < 7) return '';
  // International prefix written as 00 (e.g. 0092...)
  if (digits.startsWith('00')) digits = digits.slice(2);
  // Trunk zero: 0321... -> 321... (matched to 92321... by suffix rules below)
  const hadTrunkZero = digits.startsWith('0');
  if (hadTrunkZero) digits = digits.slice(1);
  // Only a bare 10-digit number WITHOUT a trunk zero is treated as US/CA (+1);
  // 0321... must stay 321... so it suffix-matches the full international number.
  if (!hadTrunkZero && digits.length === 10) digits = `1${digits}`;
  return digits;
}

/**
 * True when two phone-ish values refer to the same subscriber. Exact digit match
 * wins; otherwise a shorter key matches when it is a suffix of the longer one and
 * the remaining prefix is a plausible country code (1-3 digits). This makes
 * "+923214230067" match "03214230067" and "923214230067" match each other,
 * without ever matching a random LID or a different subscriber.
 */
export function phonesMatch(a: unknown, b: unknown): boolean {
  const ka = normalizePhoneKey(a);
  const kb = normalizePhoneKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const [longer, shorter] = ka.length > kb.length ? [ka, kb] : [kb, ka];
  return longer.endsWith(shorter) && longer.length - shorter.length <= 3 && shorter.length >= 7;
}

/** Build a lookup map from normalized phone key -> value (first wins). */
export function phoneIndex<T>(items: T[], getPhone: (item: T) => unknown): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const key = normalizePhoneKey(getPhone(item));
    if (key && !map.has(key)) map.set(key, item);
  }
  return map;
}

/** Look up an item by phone, tolerating trunk-zero / country-code variations. */
export function findByPhone<T>(index: Map<string, T>, value: unknown): T | undefined {
  const key = normalizePhoneKey(value);
  if (!key) return undefined;
  const exact = index.get(key);
  if (exact !== undefined) return exact;
  // Suffix fallback: stored number may omit the country code (or vice versa).
  for (const [storedKey, item] of index) {
    const [longer, shorter] = key.length > storedKey.length ? [key, storedKey] : [storedKey, key];
    if (longer.endsWith(shorter) && longer.length - shorter.length <= 3 && shorter.length >= 7) {
      return item;
    }
  }
  return undefined;
}
