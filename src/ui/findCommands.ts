// Finding a tool by what someone types: the search box in the title bar.

export interface Findable {
  label: string;
  /** Where the tool lives, shown beside its name. */
  where: string;
  /** Other words people use for it. */
  words?: string;
  /** It takes things away: it comes first only when its whole name is typed. */
  careful?: boolean;
}

const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const wordsOf = (t: string) => plain(t).split(/[^a-z0-9.]+/).filter(Boolean);

/** Every word typed has to begin a word of the tool. Its name counts more than its other words, and those more than its place. */
export function findCommands<T extends Findable>(list: T[], typed: string, limit = 6): T[] {
  const want = wordsOf(typed);
  if (!want.length || want.join('').length < 2) return [];
  const all = want.join(' ');
  const scored = list.flatMap((c, i) => {
    const name = wordsOf(c.label);
    const more = wordsOf(c.words ?? '');
    const place = wordsOf(c.where);
    let score = name.join(' ') === all ? -5 : name.join(' ').startsWith(all) ? -2 : 0;
    if (c.careful && name.join(' ') !== all) score += 5;
    for (const w of want) {
      if (name.includes(w)) continue;
      if (name.some((q) => q.startsWith(w))) score += 1;
      else if (more.some((q) => q.startsWith(w))) score += 3;
      else if (place.some((q) => q.startsWith(w))) score += 6;
      else return [];
    }
    return [{ c, i, score }];
  });
  return scored.sort((a, b) => a.score - b.score || a.i - b.i).slice(0, limit).map((q) => q.c);
}
