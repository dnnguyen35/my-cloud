import { clearSearchHistory } from '../utils/searchHistory'
import { useEffect, useState } from 'react'
import { me, readError, type Profile } from '../api/client'

export function useSession(guest: boolean) {
  const [user, setUser] = useState<Profile | null>()
  const [slow, setSlow] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (guest) return
    const controller = new AbortController()
    const expire = () => {
      controller.abort()
      setUser(null)
      clearSearchHistory()
      void import('idb-keyval').then((db) => db.clear()).catch(() => {})
    }
    window.addEventListener('expired', expire)
    const timer = setTimeout(() => setSlow(true), 3500)
    me(controller.signal)
      .then((profile) => {
        if (!controller.signal.aborted) setUser(profile)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(readError(e))
      })
      .finally(() => clearTimeout(timer))
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('expired', expire)
    }
  }, [guest, attempt])
  function retry() {
    setError('')
    setSlow(false)
    setAttempt((n) => n + 1)
  }
  return { user, error, slow, retry }
}
