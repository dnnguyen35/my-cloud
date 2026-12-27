import { z } from 'zod'
import { useEffect, useState } from 'react'
import { Check, Folder, ImageOff } from 'lucide-react'
import { api, message } from '../api/client'
import { listing, type Item, type Listing } from '../api/files'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Thumbnail } from './Thumbnail'

const colors = ['#85b6ff', '#20a38a', '#edab35', '#eb765f', '#b887ee', '#e77fa7', '#8492a6']

type Props = {
  folder: Item
  close: () => void
  saved: () => void
}

export default function AlbumSettings({ folder, close, saved }: Props) {
  const [color, setColor] = useState(folder.color ?? null)
  const [cover, setCover] = useState(folder.coverId ?? null)
  const [page, setPage] = useState(1)
  const [photos, setPhotos] = useState<Listing>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({
      parentId: folder.id, scope: 'current', type: 'image', page: String(page), limit: '12',
    })
    setError('')
    setPhotos(undefined)
    api('/files?' + query, listing, undefined, 'GET', controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPhotos(result)
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e))
      })
    return () => controller.abort()
  }, [folder.id, page])

  const changeColor = color !== (folder.color ?? null)
  const changeCover = cover !== (folder.coverId ?? null)
  async function save() {
    setSaving(true)
    try {
      await api('/files/' + folder.id, z.null(), {
        ...(changeColor && { color }),
        ...(changeCover && { coverId: cover }),
      }, 'PATCH')
      saved()
      close()
    } catch (e) {
      setError(message(e))
      setSaving(false)
    }
  }
  return (
    <Dialog icon={Folder} title="Tùy chỉnh thư mục" close={close}>
      <p className="truncate rounded-xl bg-background px-3 py-2 text-sm" title={folder.name}>{folder.name}</p>
      <h3 className="mb-2 text-sm font-semibold">Màu thư mục</h3>
      <div className="mb-5 flex flex-wrap gap-1">
        {colors.map((value, i) => (
          <Button
            key={value}
            aria-label={['Mặc định', 'Xanh lá', 'Vàng', 'Cam', 'Tím', 'Hồng', 'Xám'][i]}
            aria-pressed={(color || colors[0]) === value}
            className="relative border aria-pressed:border-primary aria-pressed:bg-accent"
            onClick={() => setColor(i ? value : null)}
          >
            <Folder style={{ fill: value, stroke: value }} />
            {(color || colors[0]) === value && <Check className="absolute size-3" />}
          </Button>
        ))}
      </div>
      <h3 className="mb-2 text-sm font-semibold">Ảnh bìa</h3>
      <Button aria-pressed={!cover} className="mb-3 border aria-pressed:border-primary aria-pressed:bg-accent" onClick={() => setCover(null)}>
        <ImageOff /> Dùng biểu tượng thư mục
      </Button>
      {!photos && !error && <p role="status">Đang tải ảnh…</p>}
      {photos?.items.length === 0 && <p>Thư mục chưa có ảnh để chọn làm bìa.</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {photos?.items.map((photo) => (
          <Button key={photo.id} aria-pressed={cover === photo.id} title={photo.name}
            className="flex-col gap-1 p-1 aria-pressed:ring-2 aria-pressed:ring-primary"
            onClick={() => setCover(photo.id)}>
            <span className="thumb aspect-square w-full rounded-lg bg-background">
              <ImageOff className="text-muted-foreground" />
              <Thumbnail id={photo.id} album={folder.id} />
            </span>
            <span className="w-full truncate text-xs">{photo.name}</span>
          </Button>
        ))}
      </div>
      {photos && photos.pagination.totalPages > 1 && (
        <div className="mt-2 flex items-center justify-center gap-2">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>Trước</Button>
          {page} / {photos.pagination.totalPages}
          <Button disabled={page >= photos.pagination.totalPages} onClick={() => setPage(page + 1)}>Sau</Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <footer className="sticky -bottom-5 -mx-5 -mb-5 border-t bg-white p-4 [&>button]:min-w-24">
        <Button onClick={close}>Hủy</Button>
        <Button variant="default" disabled={saving || !(changeColor || changeCover)} onClick={save}>
          {saving ? 'Đang lưu…' : 'Lưu'}
        </Button>
      </footer>
    </Dialog>
  )
}
