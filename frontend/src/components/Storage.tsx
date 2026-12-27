import { useEffect, useState } from 'react'
import { z } from 'zod'
import { HardDrive, Info, X } from 'lucide-react'
import { api, message } from '../api/client'
import type { Quota } from '../hooks/useQuota'
import type { Item } from '../api/files'
import { bytes } from '../utils/format'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'

const numeric = z.string().regex(/^\d+$/)
const details = z.object({ directCount: z.number(), totalBytes: numeric })
const categories = {
  images: 'Ảnh',
  videos: 'Video',
  other: 'Tệp khác',
  folders: 'Thư mục',
  trash: 'Thùng rác',
}
const stats = z.object({
  groups: z.array(z.object({ category: z.string(), count: z.number(), bytes: numeric })),
  links: z.number(),
})
export function QuotaWarning({ level, dismiss, open }: {
  level: number; dismiss: () => void; open: () => void
}) {
  return (
    <div role="alert" className="mb-3 flex items-center gap-2 rounded-xl bg-amber-50 px-3 text-sm text-amber-950">
      <span className="flex-1">Đã dùng ít nhất {level}% dung lượng tài khoản Google.</span>
      <Button onClick={open}>Xem</Button>
      <Button aria-label="Đóng cảnh báo" onClick={dismiss}><X /></Button>
    </div>
  )
}

export function QuotaMeter({ quota }: { quota?: Quota }) {
  const limit = Number(quota?.limit) || 0
  return (
    <span className="flex w-full flex-wrap items-center gap-2 text-left">
      <HardDrive /> Quản lý bộ nhớ
      {quota && limit > 0 && (
        <progress aria-label="Bộ nhớ Google" className="quota-meter h-1.5 w-full appearance-none overflow-hidden rounded-full bg-slate-200"
          value={Number(quota.usage)} max={limit} />
      )}
      {quota && (
        <small className="w-full">
          {bytes(quota.usage)}{limit > 0 ? ' / ' + bytes(limit) : ' đã dùng'}
        </small>
      )}
    </span>
  )
}

function useReport<T>(path: string, schema: z.ZodType<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    if (path) api(path, schema, undefined, 'GET', controller.signal)
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch((e) => { if (!controller.signal.aborted) setError(message(e)) })
    return () => controller.abort()
  }, [path, schema])
  return { data, error }
}

export function StorageReport({ quota, close }: { quota?: Quota; close: () => void }) {
  const { data, error } = useReport('/stats', stats)
  const used = data?.groups.reduce((sum, group) =>
    group.category === 'trash' ? sum : sum + Number(group.bytes), 0)
  return (
    <Dialog icon={HardDrive} title="Quản lý bộ nhớ" close={close}>
      <section className="mb-5 rounded-xl bg-background p-4">
        <h3 className="mb-2 font-medium">Tài khoản Google</h3>
        {quota ? <QuotaMeter quota={quota} /> : 'Chưa có thông tin dung lượng.'}
      </section>
      <h3 className="font-medium">Trong kho ứng dụng</h3>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Đang tính…</p>}
      {data && (
        <dl className="divide-y text-sm">
          {Object.entries(categories).map(([key, label]) => {
            const group = data.groups.find((entry) => entry.category === key)
            return (
              <div key={key} className="flex justify-between gap-2 py-3">
                <dt>{label} ({group?.count ?? 0})</dt>
                <dd>{key === 'folders' ? '' : bytes(group?.bytes ?? '0')}</dd>
              </div>
            )
          })}
          <div className="flex justify-between py-3 font-medium">
            <dt>Tổng ngoài thùng rác</dt><dd>{bytes(used ?? 0)}</dd>
          </div>
          <div className="flex justify-between py-3"><dt>Liên kết đang chia sẻ</dt><dd>{data.links}</dd></div>
        </dl>
      )}
    </Dialog>
  )
}

export function FileDetails({ item, close }: { item: Item; close: () => void }) {
  const { data, error } = useReport(item.isFolder ? '/files/' + item.id + '/details' : '', details)
  return (
    <Dialog icon={Info} title="Chi tiết" close={close}>
      <p className="truncate font-medium" title={item.name}>{item.name}</p>
      <p className="truncate">{item.isFolder ? 'Thư mục' : item.mimeType} · {new Date(item.createdAt).toLocaleDateString('vi')}</p>
      {item.path && <p className="truncate" title={item.path}>{item.path}</p>}
      {!item.isFolder && <p>Dung lượng {bytes(item.size)}</p>}
      {error && <p role="alert">{error}</p>}
      {item.isFolder && !data && !error && <p role="status">Đang tính…</p>}
      {data && (
        <>
          <p>{data.directCount} tệp trực tiếp</p>
          <p>Dung lượng gồm thư mục con {bytes(data.totalBytes)}</p>
        </>
      )}
    </Dialog>
  )
}
