import { conflict, type ResolveConflict, type Job } from '../services/uploadStore'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { api, message } from '../api/client'
import type { Item } from '../api/files'
import { bytes } from '../utils/format'

const undoSchema = z.object({ token: z.string(), shared: z.boolean() })
const resultSchema = z.object({
  succeeded: z.array(z.string()),
  failed: z.array(z.object({ id: z.string(), message: z.string() })),
  undo: undoSchema.optional(),
  keptBoth: z.boolean().optional(),
  restoredToRoot: z.array(z.string()).optional(),
})
const progress = z.object({ operationId: z.string().nullable(), count: z.number().optional(), error: z.string().optional() })
const jobSchema = progress.extend({ operationId: z.string(), more: z.boolean() }).extend(resultSchema.partial().shape)
type Action = 'star' | 'unstar' | 'trash' | 'restore' | 'delete_permanent'
type Clipboard = { files: Item[]; copy: boolean }

export function useFileActions(items: Item[], location: string, refresh: () => void,
  share: () => Promise<void>, report: (error: string) => void) {
  const [collision, setCollision] = useState<{
    name: string; matches: Job['conflicts']; choose: (choice: Job['choice']) => void
  }>()
  const ask: ResolveConflict = (name, matches) => new Promise((resolve) => {
    setCollision({ name, matches, choose: (choice) => { setCollision(undefined); resolve(choice) } })
  })
  const [checked, check] = useState<string[]>([])
  const [clipboard, clip] = useState<Clipboard>()
  const [undo, setUndo] = useState<z.infer<typeof undoSchema>>()
  const [operation, setOperation] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const running = useRef(false)
  const selected = items.filter((item) => checked.includes(item.id))

  function findJob() {
    return api('/operations', progress).then((v) => {
      setOperation(v.operationId)
      if (v.operationId) setNotice([v.error, 'Đã xử lý ' + (v.count ?? 0) + ' mục.'].filter(Boolean).join(' '))
    }).catch(() => {})
  }
  useEffect(() => { void findJob() }, [])
  useEffect(() => { check([]); setNotice('') }, [location])
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => setUndo(undefined), 10000)
    return () => clearTimeout(timer)
  }, [undo])

  function toggle(item: Item) {
    check((ids) => ids.includes(item.id) ? ids.filter((id) => id !== item.id) : [...ids, item.id])
  }

  function stage(files: Item[], copy: boolean) {
    if (!files.length || running.current) return
    clip({ files, copy })
    check([])
    setNotice(copy ? 'Chọn thư mục để dán bản sao.' : 'Chọn thư mục đích rồi nhấn Dán vào đây.')
  }

  async function run(work: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setWorking(true)
    report('')
    setNotice('')
    try {
      await work()
    } catch (error) {
      report(message(error))
      await findJob()
    } finally {
      refresh()
      setWorking(false)
      running.current = false
    }
  }

  function show(result: z.infer<typeof resultSchema>, files: Item[]) {
    const { failed, succeeded } = result
    setUndo(result.undo)
    check((ids) => ids.filter((id) => !succeeded.includes(id)))
    setNotice('Đã xử lý ' + succeeded.length + '/' + (succeeded.length + failed.length) + ' mục.')
    if (result.restoredToRoot?.length) setNotice('Đã khôi phục ' + result.restoredToRoot.length +
      ' mục vào Tệp của tôi để tránh chia sẻ lại qua thư mục.')
    if (result.keptBoth) report('Đã chuyển tệp. Hãy kiểm tra lại bản cũ trong kho.')
    if (failed.length) report(failed.slice(0, 3).map(({ id, message }) => {
      const name = files.find((file) => file.id === id)?.name
      return name ? name + ' — ' + message : message
    }).join(' '))
  }

  async function job(path: string, input: object, files: Item[]) {
    let result = await api(path, jobSchema, input)
    while (result.more) {
      setOperation(result.operationId)
      if (result.count !== undefined) setNotice('Đã xử lý ' + result.count + ' mục…')
      result = await api('/operations/continue', jobSchema, { operationId: result.operationId })
    }
    setOperation(null)
    if (result.succeeded) show(resultSchema.parse(result), files)
    else setNotice('Đã hoàn tất tác vụ.')
    if (result.keptBoth) report('Đã sao chép. Hãy kiểm tra lại bản cũ trong kho.')
  }

  async function remove(files: Item[]) {
    const ids = files.map((file) => file.id)
    const preview = await api('/trash/preview',
      z.object({ count: z.number(), bytes: z.string(), confirmation: z.string() }),
      ids.length ? { ids } : {})
    if (!preview.count || !confirm('Xóa vĩnh viễn ' + preview.count + ' mục (' + bytes(preview.bytes) +
      ')? Không thể hoàn tác.')) return
    setUndo(undefined)
    const { confirmation } = preview
    if (ids.length) await job('/files/batch', { action: 'delete_permanent', ids, confirmation }, files)
    else await job('/trash/empty', { confirmation }, files)
  }

  function change(action: Action, files = selected) {
    if (!files.length) return
    if (action === 'trash' && files.some((f) => f.isFolder || f.shareToken || f.album) &&
      !confirm('Chuyển vào thùng rác và thu hồi các liên kết của những mục này, kể cả bên trong thư mục? Khôi phục sẽ không bật lại liên kết.')) return
    return run(async () => {
      if (action === 'delete_permanent') return remove(files)
      const ids = files.map((file) => file.id)
      show(await api('/files/batch', resultSchema, { action, ids }), files)
    })
  }

  function paste(destination: string, shared: boolean, entry = clipboard) {
    if (!entry) return
    const { files: sources, copy } = entry
    if (sources.some((f) => f.id === destination)) return report('Không thể chọn chính thư mục nguồn.')
    if (shared && !confirm('Ảnh và video trong thư mục đích sẽ được chia sẻ tự động. Tiếp tục?')) return
    return run(async () => {
      const existing = await api('/files/conflicts', z.array(conflict.extend({ name: z.string() })),
        { parentId: destination, names: sources.map((file) => file.name) })
      const files: Item[] = []
      const replacements = new Map<string, { id: string; version: string }>()
      for (const source of sources) {
        const matches = existing.filter((file) => file.name === source.name)
        if (matches.length) {
          const choice = await ask(source.name, matches.filter((file) =>
            !source.isFolder && !sources.some((s) => s.id === file.id)))
          if (!choice) continue
          if (choice !== 'keep') replacements.set(source.id, choice)
        }
        files.push(source)
      }
      if (!files.length) return setNotice('Đã bỏ qua.')
      if (copy) {
        let count = 0
        for (const file of files) {
          setNotice('Đã sao chép ' + count + '/' + files.length + ' mục.')
          await job('/files/' + file.id + '/copy', {
            parentId: destination, allowShared: shared, replace: replacements.get(file.id),
          }, files)
          count++
        }
        setNotice('Đã sao chép ' + files.length + ' mục.')
      } else {
        const result = await api('/files/batch', resultSchema, {
          replacements: Array.from(replacements, ([source, replace]) => ({ source, replace })),
          action: 'move', ids: files.map((f) => f.id), parentId: destination, allowShared: shared,
        })
        show(result, files)
        if (entry === clipboard) {
          const remaining = sources.filter((f) => !result.succeeded.includes(f.id))
          clip(remaining.length ? { files: remaining, copy: false } : undefined)
        }
      }
      void share().catch((error) => report(message(error)))
    })
  }

  function reverse() {
    if (!undo || (undo.shared && !confirm('Hoàn tác sẽ đưa tệp về thư mục tự chia sẻ. Tiếp tục?'))) return
    setUndo(undefined)
    return run(async () => {
      show(await api('/files/batch', resultSchema, {
        action: 'undo', token: undo.token, allowShared: undo.shared,
      }), items)
      void share().catch((error) => report(message(error)))
    })
  }

  return {
    collision, ask, selected, check, toggle, stage, clipboard, paste, change, undo, reverse, notice, working, operation,
    clear: () => { check([]); clip(undefined); setNotice('') },
    empty: () => run(() => remove([])),
    resume: () => run(async () => {
      await job('/operations/continue', { operationId: operation }, items)
      void share().catch((error) => report(message(error)))
    }),
  }
}
