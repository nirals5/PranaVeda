// KAN-75: checks a product's name and description against the Shop copy guide
// (db/shop/COPY.md). Each problem becomes an import warning, never an error,
// so a dry run lists what to fix without blocking the import. Pure.

// ©, ® and ™ count as pictographs in Unicode, but they aren't emojis here.
const EMOJI = /(?![©®™])\p{Extended_Pictographic}/u;

// UK spellings seen in supplier copy. "Grey" is fine in US English too.
const UK_SPELLINGS = [
  'colour', 'colours', 'coloured', 'favourite', 'favourites', 'centre', 'centres', 'metre', 'metres',
  'litre', 'litres', 'fibre', 'organise', 'organised', 'travelling', 'traveller', 'travellers',
  'jewellery', 'catalogue', 'cosy', 'mould', 'aluminium', 'licence', 'practise', 'practising',
];
const UK = new RegExp(`\\b(${UK_SPELLINGS.join('|')})\\b`, 'i');

// A metric weight, volume or length (mm on its own is fine for mat
// thickness) needs a US unit right after it, as in "350 g (12 oz)".
const METRIC = /\b(\d+(?:[.,]\d+)?)\s?(kg|g|gm|gms|cm|m|ml|l)\b/gi;
const US_UNIT_AFTER = /^\s*\([^)]*\b(oz|lb|lbs|ft|in|inches|fl oz|qt|gal)\b[^)]*\)|^\s*\([^)]*″/i;

const RULES: { problem: string; test: RegExp }[] = [
  { problem: 'a price or currency (prices come from the Variants tab)', test: /(\bRs\.?\s?\d|₹|\$\s?\d|\bINR\b|\bUSD\b)/i },
  { problem: 'a call to action ("add to cart", "shop now"): the page already has the button', test: /\b(add\s+(\S+\s+){0,5}to\s+(your\s+)?cart|shop now|buy now|order (yours|now))\b/i },
  { problem: 'return rules (they live on /shipping-returns)', test: /\b(no returns?|returns?\s*:|only replacement|replacement only|non-returnable|exchange only)\b/i },
  { problem: '"colors may vary" (Terms of sale says it once)', test: /colou?rs?\s+may\s+vary/i },
  { problem: 'the supplier name (credited elsewhere)', test: /\bskid\s?o2\b/i },
  { problem: 'a health claim (keep to general wellness)', test: /\b(cures?|heal(s|ing)?|toxins?|detox\w*|anxiety|headaches?|diseases?|injury prevention|prevents? injur\w*|eliminates? toxins?)\b/i },
  { problem: 'a trademark', test: /\b(minecraft|lego|disney|pok[eé]mon|marvel|star wars)\b/i },
  { problem: 'a bullet other than "•"', test: /^\s*[-*–—·▪●◦]\s+\S/m },
];

export function copyProblems(name: string, description: string | null): string[] {
  const text = `${name}\n${description ?? ''}`;
  const problems: string[] = [];

  const emoji = text.match(EMOJI);
  if (emoji) problems.push(`an emoji ("${emoji[0]}")`);

  const uk = text.match(UK);
  if (uk) problems.push(`UK spelling "${uk[1]}" (use US English)`);

  for (const m of text.matchAll(METRIC)) {
    const after = text.slice((m.index ?? 0) + m[0].length);
    if (!US_UNIT_AFTER.test(after)) {
      problems.push(`metric "${m[0]}" with no US unit (write it like "350 g (12 oz)")`);
      break;
    }
  }

  for (const rule of RULES) if (rule.test.test(text)) problems.push(rule.problem);
  return problems;
}
