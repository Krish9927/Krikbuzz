// Terms are written plainly and normalized with the same function as messages, so leetspeak,
// accents, repeated letters and separators in messages still match.
//
// WORD_TERMS match whole words only (short words that appear inside normal words, e.g. "ass" in
// "class"). EMBEDDED_TERMS also match inside a run of letters, which catches "f.u.c.k" and
// "fuckoff" but must only hold words that never appear inside normal words.

export const WORD_TERMS = [
  // English
  'ass',
  'arse',
  'bitch',
  'cunt',
  'dick',
  'fag',
  'slut',
  'whore',
  'wanker',
  // Hinglish abbreviations and short words
  'bc',
  'mc',
  'bsdk',
  'chod',
  'gand',
  'kutta',
  'kutte',
  'kutti',
  'randi',
  'saala',
  'harami',
  'kamina',
  'kamine',
];

export const EMBEDDED_TERMS = [
  // English
  'fuck',
  'motherfucker',
  'bastard',
  'asshole',
  'bullshit',
  'retard',
  // Hinglish
  'chutiya',
  'chutia',
  'chotiya',
  'madarchod',
  'maderchod',
  'behenchod',
  'bhenchod',
  'bhosdike',
  'bhosadike',
  'bhosdi',
  'gandu',
  'lauda',
  'lavda',
  'lawde',
  'lodu',
  'jhantu',
  'chinal',
  'haramkhor',
];
