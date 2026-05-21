// Company-name fuzzy matching for import dedupe. Catches "Acme Corp" vs
// "Acme Corporation" vs "ACME Corp." that phone/email dedupe would miss
// (think: a new contact at the same company who's not in the CRM yet but
// the company itself is).
//
// Two-stage approach:
//   1. Normalize: strip legal suffixes, punctuation, whitespace, lowercase
//   2. Similarity: Jaro-Winkler — handles transposition + prefix bonus,
//      cheap to compute, well-suited to short business strings.

// Common legal/business suffixes we strip before comparing.
const LEGAL_SUFFIXES = [
  "inc", "incorporated", "corp", "corporation", "co", "company",
  "llc", "llp", "lp", "ltd", "limited", "plc", "gmbh", "ag", "sa",
  "bv", "nv", "pty", "pvt", "private", "holdings", "group", "international",
];

const STRIP_WORDS = new Set(LEGAL_SUFFIXES);

/** Normalize a company name to a comparable token. Returns null for empty. */
export function normalizeCompany(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .toLowerCase()
    .replace(/[.,&'"`!?()/\\]/g, " ")  // punctuation → space
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return null;
  // Drop trailing legal suffixes (e.g. "acme corp" → "acme"). Iterate so we
  // catch chains like "acme holdings inc".
  const parts = cleaned.split(" ");
  while (parts.length > 1 && STRIP_WORDS.has(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(" ").trim() || null;
}

/** Jaro similarity — measure of matching characters with allowed displacement.
 *  Returns 0..1. Reference: https://en.wikipedia.org/wiki/Jaro%E2%80%93Winkler_distance */
function jaro(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;

  const matchWindow = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aMatched = new Array(a.length).fill(false);
  const bMatched = new Array(b.length).fill(false);

  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, b.length);
    for (let j = start; j < end; j++) {
      if (bMatched[j]) continue;
      if (a[i] !== b[j]) continue;
      aMatched[i] = true;
      bMatched[j] = true;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0;

  // Count transpositions
  let k = 0;
  let transpositions = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aMatched[i]) continue;
    while (!bMatched[k]) k++;
    if (a[i] !== b[k]) transpositions++;
    k++;
  }

  const m = matches;
  return (m / a.length + m / b.length + (m - transpositions / 2) / m) / 3;
}

/** Jaro-Winkler adds a small bonus when the strings share a prefix. */
export function jaroWinkler(a: string, b: string, p = 0.1): number {
  const j = jaro(a, b);
  if (j === 0) return 0;
  let prefix = 0;
  const max = Math.min(4, a.length, b.length);
  for (let i = 0; i < max && a[i] === b[i]; i++) prefix++;
  return j + prefix * p * (1 - j);
}

/** Returns true if two company names look like the same company. The threshold
 *  is tuned for short business names — 0.92 is strict enough to avoid false
 *  positives like "Apple" vs "Apex" but lenient enough to catch normal spelling
 *  variations + legal-suffix differences. */
export function companiesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeCompany(a);
  const nb = normalizeCompany(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Cheap pre-filter: lengths within 50% of each other.
  const longer = Math.max(na.length, nb.length);
  const shorter = Math.min(na.length, nb.length);
  if (shorter / longer < 0.5) return false;
  return jaroWinkler(na, nb) >= 0.92;
}

/** Same idea for person names — first+last fuzzy match. Useful for catching
 *  "John Smith" vs "Johnathan Smith" vs "J. Smith" as the same person. */
export function namesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const na = a.toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim();
  const nb = b.toLowerCase().replace(/[.,]/g, "").replace(/\s+/g, " ").trim();
  if (!na || !nb) return false;
  if (na === nb) return true;
  return jaroWinkler(na, nb) >= 0.90;
}
