// Google News carries many stories twice: the publisher's link and its own
// redirect, the redirect usually tagged from less text and so missing is_287g
// (#414). One story, one row: a direct link is kept over a redirect, and the
// kept row is tagged if any copy was. Copies of one story by two publishers
// are two rows; that is syndication, not a duplicate link.
export type Story = { title: string; date: string | null; redirect?: true; extra?: true; archived?: true; is_287g: boolean; is_collab: boolean; topics: string[] }

// Google News appends " - Outlet"; publishers sometimes do too.
const storyKey = (s: Story) =>
  `${s.date ?? ''}|${s.title
    .replace(/\s+[-–]\s+[^-–]{2,60}$/, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()}`

export function dedupeStories<T extends Story>(stories: T[]): T[] {
  const groups = new Map<string, T[]>()
  for (const s of stories) groups.set(storyKey(s), [...(groups.get(storyKey(s)) ?? []), s])
  return [...groups.values()].flatMap((copies) => {
    const direct = copies.filter((s) => !s.redirect)
    const kept = direct.length ? direct : [copies[0]]
    const is_287g = copies.some((s) => s.is_287g)
    const is_collab = copies.some((s) => s.is_collab)
    const topics = [...new Set(copies.flatMap((s) => s.topics))]
    const inSelection = copies.some((s) => !s.extra)
    // A story in this pull is current, even when the copy kept is one carried from an earlier pull (#429).
    const archived = copies.every((s) => s.archived)
    return kept.map((s) => {
      const { extra: _extra, archived: _archived, ...rest } = s
      return { ...rest, ...(inSelection ? {} : { extra: true as const }), ...(archived ? { archived: true as const } : {}), is_287g, is_collab, topics } as T
    })
  })
}
