import { WORD_TERMS, EMBEDDED_TERMS } from './blocklist.js';
import { getLlm } from '../ai/llm.js';

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

/** Lowercase letters and spaces only: accents stripped, leetspeak mapped, symbols -> spaces. */
function fold(text) {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // accents
    .toLowerCase()
    .replace(/[013457@$!8]/g, (c) => LEET[c])
    .replace(/[^a-z\s]/g, ' '); // punctuation and other symbols become separators
}

const collapseAll = (s) => s.replace(/([a-z])\1+/g, '$1'); // "fuuuck" -> "fuck"
const collapseLong = (s) => s.replace(/([a-z])\1{2,}/g, '$1$1'); // "asssss" -> "ass", keeps "ass"

/**
 * Two views of a message used for matching:
 *  - words: folded words, runs of 3+ letters cut to 2 ("You are a CHUTIYAAA" -> [..., "chutiyaa"])
 *  - squashed: all letters joined with every repeat collapsed, so "f.u.c.k" and "fuuuck" -> "fuck"
 */
export function normalize(text) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return { words: words.map(collapseLong), squashed: collapseAll(words.join('')) };
}

// Whole-word terms are compared without collapsing, so "ass" never becomes "as".
const WORDS = new Set(WORD_TERMS.map((t) => fold(t).replace(/\s+/g, '')));
const EMBEDDED = EMBEDDED_TERMS.map((t) => collapseAll(fold(t).replace(/\s+/g, '')));

/** Step 1: the local blocklist. Returns true when the message must be blocked. */
export function isBlockedLocally(text) {
  const { words, squashed } = normalize(text);
  if (words.some((w) => WORDS.has(w))) return true;
  return EMBEDDED.some((term) => squashed.includes(term));
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Two-step moderation.
 * 1. Local blocklist (fast, always on). A hit blocks without calling the LLM.
 * 2. LLM classifier, with a timeout. On timeout or error the local verdict (allowed) stands.
 * Returns { allowed, reason: 'blocklist' | 'classifier' | null, moderatedBy: 'local' | 'llm' | 'local-fallback' }.
 */
export async function moderate(text, { timeoutMs = 1500 } = {}) {
  if (isBlockedLocally(text)) return { allowed: false, reason: 'blocklist', moderatedBy: 'local' };

  try {
    const { abusive } = await withTimeout(Promise.resolve(getLlm().classifyAbuse(text)), timeoutMs);
    return abusive
      ? { allowed: false, reason: 'classifier', moderatedBy: 'llm' }
      : { allowed: true, reason: null, moderatedBy: 'llm' };
  } catch (err) {
    console.warn(`[moderation] classifier unavailable (${err.message}); using local filter`);
    return { allowed: true, reason: null, moderatedBy: 'local-fallback' };
  }
}
