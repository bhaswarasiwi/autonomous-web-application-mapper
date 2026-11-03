/**
 * Lightweight token estimator and chunk budgeting utility.
 * Avoids heavy native C++ dependencies while providing a realistic
 * BPE-style token approximation for LLM context planning.
 */

export const MAX_TOKENS_PER_CHUNK = 3500;

/**
 * Estimate token count for a given text string.
 * Uses a heuristic approximating BPE tokenization (e.g. LLaMA / Phi-3 / Tiktoken):
 * - Words with attached spaces are treated as typical single tokens.
 * - Words > 4 characters are split into ~3.8 char subword pieces.
 * - Single punctuation marks / symbols are counted as 1 token.
 * - Excess indentation or consecutive newlines add tokens.
 */
export function tokenCount(text: string): number {
  if (!text) return 0;

  // Split on whitespace or punctuation transitions
  const tokens = text.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}\s]|\n+/gu);
  if (!tokens) return 0;

  let totalTokens = 0;

  for (const token of tokens) {
    if (/^\n+$/.test(token)) {
      // Consecutive newlines: 1 token per 2 newlines (or at least 1)
      totalTokens += Math.ceil(token.length / 2);
    } else if (/^[^\p{L}\p{N}\s]$/u.test(token)) {
      // Single punctuation symbol
      totalTokens += 1;
    } else {
      // Word or number
      const len = token.length;
      if (len <= 4) {
        totalTokens += 1;
      } else {
        totalTokens += Math.ceil(len / 3.8);
      }
    }
  }

  return Math.max(1, totalTokens);
}
