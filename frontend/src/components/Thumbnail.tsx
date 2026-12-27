import { useEffect, useRef, useState } from 'react'
import { guestThumbnail, loadThumbnail } from '../services/thumbnails'

type Task = () => Promise<void>
const pending = new Set<Task>()
const tasks = new WeakMap<Element, Task>()
let active = 0
function pump() {
  for (const task of pending) {
    if (active >= 4) break
    pending.delete(task)
    active++
    void task().finally(() => {
      active--
      pump()
    })
  }
}

const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const task = tasks.get(entry.target)
      if (!task) continue
      if (entry.isIntersecting) pending.add(task)
      else pending.delete(task)
    }
    pump()
  },
  { rootMargin: '500px 0px' },
)

export function Thumbnail({ id, album, token }: { id: string; album?: string; token?: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const img = ref.current!
    const controller = new AbortController()
    let url: string | undefined
    async function load() {
      observer?.unobserve(img)
      tasks.delete(img)
      let decoded = false
      try {
        const blob = token
          ? await guestThumbnail(token, id, controller.signal)
          : await loadThumbnail(id, controller.signal, album)
        if (!blob || controller.signal.aborted) return
        img.src = url = URL.createObjectURL(blob)
        await img.decode()
        decoded = true
      } catch {
        // Leave the file icon in place on network or decoding errors.
      } finally {
        if (!controller.signal.aborted) setStatus(decoded ? 'ready' : 'unavailable')
      }
    }
    if (observer) {
      tasks.set(img, load)
      observer.observe(img)
    } else {
      pending.add(load)
      pump()
    }
    return () => {
      controller.abort()
      observer?.unobserve(img)
      tasks.delete(img)
      pending.delete(load)
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, album, token])
  return (
    <span className="thumb-preview" data-status={status} aria-hidden="true">
      <span className="thumb-skeleton" />
      <img ref={ref} alt="" decoding="async" draggable={false} />
    </span>
  )
}
