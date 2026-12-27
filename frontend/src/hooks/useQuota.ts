import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { api } from '../api/client'

const numeric = z.string().regex(/^\d+$/)
const quotaSchema = z.object({ usage: numeric, limit: numeric.optional() })
export type Quota = z.infer<typeof quotaSchema>

export function useQuota(owner: string) {
  const shown = useRef({ owner, level: 0 })
  const [quota, setQuota] = useState<Quota>()
  const [warning, setWarning] = useState(0)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    let request = 0
    async function read() {
      if (document.hidden) return
      const current = ++request
      const result = await api('/quota', quotaSchema, undefined, 'GET', controller.signal)
      if (controller.signal.aborted || current !== request) return
      setQuota(result)
      const ratio = Number(result.limit) > 0 ? Number(result.usage) / Number(result.limit) : 0
      const level = [95, 90, 80].find((n) => ratio >= n / 100) ?? 0
      setWarning((old) => level < old ? 0 : old)
      if (!level || (shown.current.owner === owner && shown.current.level >= level)) return
      shown.current = { owner, level }
      const key = 'ics.quota.' + owner
      try {
        if (Number(localStorage.getItem(key)) >= level) return
        localStorage.setItem(key, String(level))
      } catch {
        // The usage meter still works if local storage is blocked.
      }
      setWarning(level)
    }
    const refresh = () => { void read().catch(() => {}) }
    refresh()
    const timer = setInterval(refresh, 300000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [owner, revision])
  return { quota, warning, dismiss: () => setWarning(0), refreshQuota: () => setRevision((n) => n + 1) }
}
