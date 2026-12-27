import { useEffect, useState } from 'react'
import { api, readError } from '../api/client'
import { listing, type Listing } from '../api/files'
import { searchParams, type Filters } from '../utils/search'

export type FileQuery = {
  view: string
  parentId: string
  q: string
  filters: Filters
  sort: string
  page: number
}

export function fileQuery({ view, parentId, q, filters, sort, page }: FileQuery) {
  return new URLSearchParams({
    view, parentId, q, ...searchParams(filters), sort, page: String(page),
  }).toString()
}

export function useFiles(params: FileQuery) {
  const [result, setResult] = useState<{ query: string; data?: Listing; error?: string }>()
  const [revision, refresh] = useState(0)
  function reload() {
    setResult((prev) => prev?.error ? undefined : prev)
    refresh((x) => x + 1)
  }

  const query = fileQuery(params)

  useEffect(() => {
    const controller = new AbortController()
    api('/files?' + query, listing, undefined, 'GET', controller.signal, 20000)
      .then((data) => {
        if (!controller.signal.aborted) setResult({ query, data })
      })
      .catch((e) => {
        if (!controller.signal.aborted) setResult({ query, error: readError(e) })
      })
    return () => controller.abort()
  }, [query, revision])

  const loading = result?.query !== query
  return { data: loading ? undefined : result?.data, error: loading ? undefined : result?.error, loading, reload }
}
