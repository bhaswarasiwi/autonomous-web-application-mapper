/**
 * Destructive element classifier. Spec §8.6.
 * Matches text / aria-label patterns in English and Indonesian.
 */

const DESTRUCTIVE_PATTERNS: RegExp[] = [
  // English
  /\bdelete\b/i,
  /\bremove\b/i,
  /\bdrop\b/i,
  /\bdestroy\b/i,
  /\breset\b/i,
  /\bdiscard\b/i,
  /\berase\b/i,
  /\bclear\s+all\b/i,
  /\bwipe\b/i,
  /\bpurge\b/i,
  /\bdeactivate\b/i,
  /\bban\b/i,
  /\brevoke\b/i,
  /\bterminate\b/i,
  /\bforce.?logout\b/i,
  /\bsign.?out\b/i,
  /\blog.?out\b/i,
  // Payment / Checkout mutation patterns
  /\b(pay\s+now|bayar\s+sekarang|place\s+order|confirm\s+payment|submit\s+payment)\b/i,
  /\b(pay|bayar)\b(?!\s+(history|method|options?|settings?|display|cara|info))/i,
  // Indonesian
  /\bhapus\b/i,
  /\bhilangkan\b/i,
  /\bbuang\b/i,
  /\bbatalkan\b/i,
  /\bnonaktifkan\b/i,
  /\bblokir\b/i,
  /\bcabut\b/i,
  /\bkeluar\b/i,
];

export interface DestructiveResult {
  isDestructive: boolean;
  reason: string | null;
}

export function classifyDestructive(
  text: string,
  ariaLabel: string | null,
  extraPatterns: string[] = [],
  isInsideDialog = false,
): DestructiveResult {
  const inputs = [text, ariaLabel].filter((s): s is string => Boolean(s));
  const patterns = [
    ...DESTRUCTIVE_PATTERNS,
    ...extraPatterns.map((p) => new RegExp(p, 'i')),
  ];

  for (const input of inputs) {
    const trimmed = input.trim();

    // Dialog dismiss exemption: Cancel/batal/close buttons inside modals/dialogs are dismiss actions, not destructive
    if (isInsideDialog && /^(cancel|batal|close|tutup|dismiss|kembali)$/i.test(trimmed)) {
      continue;
    }

    for (const pattern of patterns) {
      if (pattern.test(input)) {
        return {
          isDestructive: true,
          reason: `pattern /${pattern.source}/i matched in "${input.slice(0, 60)}"`,
        };
      }
    }
  }

  return { isDestructive: false, reason: null };
}
