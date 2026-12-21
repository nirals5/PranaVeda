# Shop copy guide (KAN-73, KAN-75)

How product names and descriptions are written in the Shop Library (Products tab). The shop sells in the US, and the copy should feel like a high-quality product: calm, clear and accurate.

When you ask Claude to "check the Shop Library copy" or add a product, Claude rewrites the text to this guide. `npm run shop:import -- <file> --dry-run` lists every product that breaks a rule it can check (`db/shop/copy.ts`); those are warnings and never stop an import.

## Layout

- A short opening paragraph, then a list headed `Features:` (bags and accessories), `Details:` (T-shirts and specs) or `What's in the kit:`, then at most one closing sentence.
- Bullets are `• ` only, never emojis, `-` or `*`. One idea per bullet, in sentence case. A bullet can start with a short lead and a colon (`• Secure grip: an embossed surface that holds`).
- Products of the same style share the same feature wording: every Basic Style bag, every Block Style bag, every Double Block bag, every Travel-lite bag and every T-shirt reads the same way.
- No emojis anywhere, in names or descriptions. *(checked)*

## Language

- US English: color, favorite, center, traveler. *(checked for common UK spellings)* "Grey" is fine.
- US units: mm is fine for mat thickness. Weights, lengths and volumes give the US unit too, as in `350 g (12 oz)`, `2.5 m (8.2 ft)` and `9″ × 6″ × 3″`. *(checked)*
- Plain, warm sentences. No ALL CAPS, internal notes or translated run-ons.

## Leave out

- **Prices and currencies** (they come from Variants). *(checked)*
- **Calls to action** like "Add to cart" or "Shop now": the page has the button. *(checked)*
- **Return or exchange rules**: they're on `/shipping-returns` (30 days, unused). *(checked)*
- **"Colors may vary"**: `/terms-of-sale` says it once, under Product photos. *(checked)*
- **The supplier's name** (SkiD O2): they're credited elsewhere. *(checked)*
- **Trademarks** in names or text, such as Minecraft; use the supplier's own color name instead (Green Military). *(checked for a short list)*

## Photos (KAN-73)

- Every color a shopper can pick has at least one photo of that color, so picking it shows it. Tag each such photo in the Images tab's `option` column with the color exactly as the Variants tab names it (`Bottle Green`, `Grey`), or just the color part for combined options (`Red` for `S / Red`). *(checked: the option must be one the product has)*
- Leave `option` blank for photos that fit every color (a size chart, the inside of the bag).
- Put a color's best photo first among its photos: it becomes the card's thumbnail once the color is picked.
- `alt_text` names the color too (`Matt Pack Bag in Bottle Green, front`).

## Claims

- Keep to general wellness (`/terms-of-sale`: our products are not medical treatment). Say what a practice is traditionally used for, not what it cures. No "heals", "cures", "eliminates toxins", "soothes headaches", "calms anxiety" or "prevents injury". *(checked for common words)*
- No claims we can't back up: "5 times better than any other mat", "eco-friendly" on PVC, "best".
- Certifications only as the maker states them (OEKO-TEX Standard 100).

## Names

- `Name – Style` for bags (`Charcoal Mandala – Basic Style Yoga Bag`), `T-shirt Design – Color (Unisex)` for T-shirts.
- The name matches the product: the print it carries, the material it's made of.
