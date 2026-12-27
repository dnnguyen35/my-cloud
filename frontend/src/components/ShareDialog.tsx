import { Share2, Copy, RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { api, message } from '../api/client'
import type { Item } from '../api/files'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Dialog } from './ui/dialog'

const summary = z.object({
  shareToken: z.string().nullable(),
  album: z.string().nullable(),
  status: z.string(),
  total: z.number(),
  succeeded: z.number(),
  pending: z.number(),
  failed: z.number(),
})

type Props = { file: Item; close: () => void; reload: () => void; process: () => Promise<void> }

export default function ShareDialog({ file, close, reload, process }: Props) {
  const path = '/files/' + file.id + '/share'
  const [data, show] = useState<z.infer<typeof summary>>()
  const [busy, setBusy] = useState(false)
  const [notice, notify] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    api(path, summary, undefined, 'GET', controller.signal)
      .then(show)
      .catch((error) => { if (!controller.signal.aborted) notify(message(error)) })
    return () => controller.abort()
  }, [path])

  async function change(enabled: boolean, regenerate = false) {
    if (regenerate && !confirm('Đổi liên kết ứng dụng? Địa chỉ Google Drive cũ có thể vẫn dùng được.')) return
    setBusy(true)
    notify('')
    let disabled = false
    try {
      const result = await api(path, summary, { enabled, regenerate })
      show(result)
      disabled = !result.shareToken
      reload()
      if (!regenerate) {
        await process()
        show(await api(path, summary))
        reload()
      }
    } catch (error) {
      notify(disabled ? 'Đã tắt link ứng dụng, link Drive có thể vẫn truy cập được.' : message(error))
    } finally {
      setBusy(false)
    }
  }

  const link = data?.shareToken && location.origin + '/s/' + data.shareToken
  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      notify('Đã sao chép liên kết.')
    } catch {
      notify('Hãy chọn và sao chép liên kết trong ô bên trên.')
    }
  }
  const drivePath = file.isFolder ? 'drive/folders/' : 'file/d/'
  return (
    <Dialog icon={Share2} title="Quản lý chia sẻ" close={close}>
      <p className="rounded-xl bg-background px-3 py-2 text-sm font-medium truncate" title={file.name}>{file.name}</p>
      {!data && !notice && <p role="status">Đang kiểm tra…</p>}
      {data && (
        <>
          <p>Ai có liên kết cũng có thể xem và chuyển tiếp liên kết.</p>
          {file.isFolder && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
              Có {data.total} ảnh và video trực tiếp trong thư mục. Bật liên kết sẽ tự chia sẻ cả ảnh và video thêm sau.
              Tệp trong thư mục con không được chia sẻ qua liên kết này.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Hạn chế tải xuống, sao chép và in áp dụng cho cả người xem và người nhận xét trên Drive.
            Người xem có thể ghi màn hình. Đổi liên kết ứng dụng không thu hồi đường dẫn Drive đã sao chép.
          </p>
          {data.album && <p>Tệp còn được chia sẻ qua thư mục. Tắt link riêng vẫn giữ nguồn này.</p>}
          {link && data.status === 'active' && (
            <>
              <Input readOnly aria-label="Liên kết" value={link} onFocus={(e) => e.target.select()} />
              <div className="my-3 grid gap-2 sm:grid-cols-2">
                <Button variant="default" onClick={copy}><Copy /> Sao chép liên kết</Button>
                <Button className="border" disabled={busy} onClick={() => change(true, true)}>
                  <RefreshCw /> Đổi liên kết
                </Button>
              </div>
            </>
          )}
          {link ? (
            <Button variant="destructive" className="justify-center border border-red-100 bg-red-50" disabled={busy} onClick={() => change(false)}>Tắt chia sẻ</Button>
          ) : (
            <Button variant="default" disabled={busy} onClick={() => change(true)}>Bật liên kết chỉ xem</Button>
          )}
          {busy && <p role="status">Đang đối chiếu quyền với Drive…</p>}
          {file.isFolder && link && (
            <p className="mt-3 text-sm">{data.succeeded} đang chia sẻ · {data.pending} đang xử lý · {data.failed} cần kiểm tra</p>
          )}
          {!busy && (data.failed > 0 || data.pending > 0 || data.status === 'review') && (
            <>
              <p role="alert" className="text-sm text-destructive">
                {link || data.album ? 'Một số quyền chưa được xác minh. Hãy kiểm tra trên Drive.'
                  : 'Đã tắt link ứng dụng, link Drive có thể vẫn truy cập được.'}
              </p>
              <Button onClick={() => change(!!link)}>Thử lại</Button>
              <Button asChild>
                <a href={'https://drive.google.com/' + drivePath + encodeURIComponent(file.id)}
                  target="_blank" rel="noreferrer">Kiểm tra trên Drive</a>
              </Button>
            </>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </Dialog>
  )
}
