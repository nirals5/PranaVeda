// KAN-73: which photos show for the choice a shopper picked. A photo in the
// Shop Library's Images tab can name one choice in its option column
// ("Bottle Green"); a blank option fits every choice. The website, the import
// and (in Swift and Kotlin) the apps follow the same rules.

// A photo tagged with this option shows the chosen variant when the tag is
// the whole option ("Bottle Green") or one of its parts ("Red" in "S / Red").
// Case and spacing don't matter.
export function photoMatchesOption(photoOption: string, variantOption: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const tag = norm(photoOption);
  return norm(variantOption) === tag || variantOption.split('/').some((part) => norm(part) === tag);
}

// The photos to show, in order. With nothing picked, or a choice that has no
// photos of its own, every photo shows. Otherwise the choice's own photos
// come first, then the ones that fit every choice; other choices' photos are
// left out.
export function photosFor<T extends { option?: string | null }>(images: T[], variantOption: string | null | undefined): T[] {
  if (!variantOption) return images;
  const own = images.filter((i) => i.option && photoMatchesOption(i.option, variantOption));
  if (!own.length) return images;
  return [...own, ...images.filter((i) => !i.option)];
}

// KAN-81: the videos to show, on the website. Same tags as photos, except
// that a choice with no video of its own never shows another choice's. A
// video's `at` counts all the product's photos before it (`all`); here it's
// counted again among the photos showing (`shown`, from photosFor).
export function videosFor<V extends { at: number; option?: string | null }, P>(
  videos: V[] | undefined,
  all: P[],
  shown: P[],
  variantOption: string | null | undefined
): V[] {
  return (videos ?? [])
    .filter((v) => !variantOption || !v.option || photoMatchesOption(v.option, variantOption))
    .map((v) => ({ ...v, at: all.slice(0, v.at).filter((p) => shown.includes(p)).length }));
}
