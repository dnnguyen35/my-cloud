import { z } from 'zod'

const key = 'ics.search'
const saved = z.object({
  owner: z.string(),
  terms: z.array(z.string().max(255)).max(10),
})

export function clearSearchHistory() {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage can be disabled in private browsing.
  }
}

export function readHistory(owner: string) {
  try {
    const stored = saved.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null'))
    if (stored.success && stored.data.owner !== owner) clearSearchHistory()
    const enabled = localStorage.getItem(key + '.disabled.' + owner) !== '1'
    const terms = enabled && stored.success && stored.data.owner === owner ? stored.data.terms : []
    return { enabled, terms }
  } catch {
    return { enabled: false, terms: [] }
  }
}

export function saveHistory(owner: string, enabled: boolean, terms: string[]) {
  try {
    const preference = key + '.disabled.' + owner
    if (!enabled || !terms.length) clearSearchHistory()
    if (!enabled) localStorage.setItem(preference, '1')
    else {
      localStorage.removeItem(preference)
      if (terms.length) localStorage.setItem(key, JSON.stringify({ owner, terms }))
    }
  } catch {
    // Search still works without persistent storage.
  }
}

export function normalizeTerm(term: string) {
  return term.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
    .trim().replace(/\s+/g, ' ')
}
