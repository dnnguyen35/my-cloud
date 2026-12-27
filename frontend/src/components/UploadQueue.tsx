import { ConflictChoices } from './ConflictChoices'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { ChevronDown, ChevronUp, Upload } from 'lucide-react'
import { Button } from './ui/button'
import { message } from '../api/client'
import { cancelUpload, transfer } from '../services/upload'
import { markStopped, matches, type Job } from '../services/uploadStore'
import { bytes } from '../utils/format'

type Props = {
  queue: Job[]
  setQueue: Dispatch<SetStateAction<Job[]>>
  reload: () => void
}

export default function UploadQueue({ queue, setQueue, reload }: Props) {
  const [expanded, expand] = useState(true)
  const [paused, pause] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [progress, report] = useState<Record<string, { text: string; percent: number }>>({})
  const activeJobs = useRef(new Map<string, { job: Job; controller: AbortController }>())
  const done = queue.filter((job) => job.state === 'done').length

  function change(key: string, patch: Partial<Job>) {
    setQueue((jobs) => jobs.map((job) => {
      if (job.key !== key) return job
      if (job.state === 'cancel' && patch.state !== 'done' && patch.state !== 'cancelError') return job
      return { ...job, ...patch }
    }))
  }
  useEffect(() => {
    function network() {
      setOnline(navigator.onLine)
      if (!navigator.onLine) {
        for (const { job, controller } of activeJobs.current.values())
          if (job.state === 'waiting') controller.abort('offline')
      }
    }
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    return () => {
      for (const { controller } of activeJobs.current.values()) controller.abort('unmount')
      activeJobs.current.clear()
      window.removeEventListener('online', network)
      window.removeEventListener('offline', network)
    }
  }, [])

  const transferring = Object.keys(progress).length > 0
  useEffect(() => {
    if (!online || !navigator.onLine) return
    const active = activeJobs.current
    if (active.size >= 2) return
    for (const state of ['cancel', 'waiting']) {
      if (paused && state === 'waiting') return
      for (const job of queue) {
        if (active.size >= 2) return
        if (job.state !== state || active.has(job.key)) continue
        // Serialize identical destination names so the next conflict check sees the first upload.
        if (Array.from(active.values()).some(({ job: other }) =>
          job.parentId === other.parentId && job.name === other.name)) continue
        const controller = new AbortController()
        active.set(job.key, { job, controller })
        start(job, controller)
      }
    }
  }, [queue, paused, online])

  useEffect(() => {
    if (!transferring) return
    let mounted = true
    let lock: WakeLockSentinel | undefined
    async function wake() {
      if (!navigator.wakeLock || document.hidden || (lock && !lock.released)) return
      lock = await navigator.wakeLock.request('screen').catch(() => undefined)
      if (!mounted) void lock?.release()
    }
    void wake()
    document.addEventListener('visibilitychange', wake)
    return () => {
      mounted = false
      document.removeEventListener('visibilitychange', wake)
      void lock?.release()
    }
  }, [transferring])

  function start(job: Job, controller: AbortController) {
    const { signal } = controller
    const current = () => activeJobs.current.get(job.key)?.controller === controller
    function update(text: string, percent?: number) {
      if (current()) report((last) => ({
        ...last, [job.key]: { text, percent: percent ?? last[job.key]?.percent ?? 0 },
      }))
    }
    update(job.state === 'cancel' ? 'Đang kiểm tra trước khi hủy…' : 'Đang chuẩn bị…')
    async function work(): Promise<Partial<Job>> {
      if (job.state === 'cancel') {
        const info = await cancelUpload(job.key)
        return { state: 'done', info, file: undefined }
      }
      return transfer(job, signal, update)
    }
    void work().then((result) => {
      if (!current()) return
      if (signal.aborted && result.state !== 'done') throw signal.reason
      change(job.key, result)
      if (result.state === 'done' && result.info !== 'Đã hủy') reload()
      if (result.state === 'conflict' || (result.info && result.info !== 'Đã tải lên')) expand(true)
    }).catch(async (error) => {
      if (!current()) return
      if (job.state === 'cancel') {
        change(job.key, { state: 'cancelError', info: message(error) })
        return
      }
      const reason = signal.reason
      if (signal.aborted || !navigator.onLine) {
        await markStopped(job.key, reason === 'cancel').catch(() => {})
        if (!current()) return
        change(job.key, { state: reason === 'cancel' ? 'cancel' : reason === 'pause' ? 'paused' : 'waiting' })
      } else {
        change(job.key, { state: 'error', info: message(error), choice: undefined })
        expand(true)
      }
    }).finally(() => {
      if (!current()) return
      activeJobs.current.delete(job.key)
      report((last) => {
        const next = { ...last }
        delete next[job.key]
        return next
      })
    })
  }

  function cancel(target?: Job, skip = false) {
    if (!skip && !confirm(target ? 'Hủy tải tệp này?' : 'Hủy tất cả tệp chưa hoàn tất?')) return
    const selected = (j: Job) => (!target || j.key === target.key) && j.state !== 'done'
    for (const job of queue.filter(selected)) {
      const active = activeJobs.current.get(job.key)
      if (active?.job.state === 'waiting') active.controller.abort('cancel')
      void markStopped(job.key, true).catch(() => {})
    }
    setQueue((jobs) => jobs.map((job) => selected(job) ? { ...job, state: 'cancel' } : job))
  }

  const title = done === queue.length ? 'Đã xử lý' : !online ? 'Mất mạng' : paused ? 'Đã dừng' : 'Tải lên'
  return (
    <section aria-label="Hàng đợi tải lên"
      className="fixed right-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 w-[min(400px,calc(100vw-24px))] overflow-hidden rounded-2xl border bg-white shadow-lg md:bottom-5">
      <header className="bg-background px-2">
        <Button className="flex-1 justify-start" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <Upload /> {title} {done}/{queue.length} tệp
          {expanded ? <ChevronDown /> : <ChevronUp />}
        </Button>
        {done === queue.length ? (
          <Button onClick={() => setQueue([])}>Đóng</Button>
        ) : (
          <Button onClick={() => {
            if (!paused) {
              for (const { controller, job } of activeJobs.current.values())
                if (job.state === 'waiting') controller.abort('all')
            }
            pause(!paused)
          }}>{paused ? 'Tiếp tục tất cả' : 'Dừng tất cả'}</Button>
        )}
      </header>
      {expanded && (
        <div className="max-h-[55dvh] divide-y overflow-auto px-3 text-sm">
          {!online && <p role="status">Đã tạm dừng tải lên. Ứng dụng sẽ thử lại khi có mạng.</p>}
          {queue.map((job) => {
            const active = progress[job.key]
            const cancelling = job.state === 'cancel' || job.state === 'cancelError'
            const retry = job.state === 'error' || job.state === 'cancelError'
            const resume = (patch: Partial<Job> = {}) => change(job.key, {
              state: cancelling ? 'cancel' : 'waiting', info: '', ...patch,
            })
            return (
              <article key={job.key} className="py-2">
                <p className="truncate font-medium" title={job.name}>{job.name}</p>
                <div className="text-muted-foreground">
                  {bytes(job.size)} · {active ? active.text :
                    job.state === 'waiting' ? 'Đang chờ' : job.state === 'cancel' ? 'Chờ xác nhận hủy' :
                    job.state === 'conflict' ? 'Trùng tên' : job.info || 'Đã tạm dừng'}
                </div>
                {active && <progress className="w-full accent-primary" aria-label={job.name}
                  max={100} value={active.percent} />}
                {job.state === 'conflict' && (
                  <ConflictChoices matches={job.conflicts}
                    choose={(choice) => choice ? resume({ choice }) : cancel(job, true)} />
                )}
                {job.state === 'select' && (
                  <label className="block py-2">
                    Chọn lại tệp gốc để tiếp tục từ phần đã tải lên.
                    <input type="file" className="block w-full py-2" onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (!file) return
                      if (matches(job, file)) resume({ file })
                      else change(job.key, { info: 'Tên, dung lượng hoặc thời gian sửa không khớp.' })
                    }} />
                  </label>
                )}
                {job.state !== 'done' && (
                  <div className="flex flex-wrap justify-end">
                    {job.state === 'waiting' && <Button onClick={() => {
                      if (active) activeJobs.current.get(job.key)?.controller.abort('pause')
                      else {
                        void markStopped(job.key, false).catch(() => {})
                        change(job.key, { state: 'paused' })
                      }
                    }}>Tạm dừng</Button>}
                    {job.state === 'paused' && <Button onClick={() => resume()}>Tiếp tục</Button>}
                    {retry && <Button onClick={() => resume()}>{cancelling ? 'Thử hủy lại' : 'Thử lại'}</Button>}
                    {job.state === 'error' && (
                      <Button asChild>
                        <a href={'https://drive.google.com/drive/folders/' + encodeURIComponent(job.parentId)}
                          target="_blank" rel="noopener noreferrer">Mở Drive</a>
                      </Button>
                    )}
                    {!cancelling && <Button variant="destructive" onClick={() => cancel(job)}>Hủy</Button>}
                  </div>
                )}
              </article>
            )
          })}
          {done < queue.length && <Button variant="destructive" onClick={() => cancel()}>Hủy tất cả</Button>}
        </div>
      )}
    </section>
  )
}
