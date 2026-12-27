import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, Download, ExternalLink, Info, Pause, Play, X, ZoomIn, ZoomOut,
} from 'lucide-react'
import { message } from '../api/client'
import { bytes } from '../utils/format'
import { Button } from './ui/button'

type Media = { id: string; name: string; mimeType: string; size?: string; createdAt?: string }
type Links = { webViewLink?: string; webContentLink?: string }
type Props = {
  items: Media[]
  initialId: string
  verifiedId?: string
  onNavigate?: (id: string) => void
  authorize?: (id: string, signal: AbortSignal) => Promise<Links>
  close: () => void
}

function googleLink(value?: string) {
  if (!value) return
  const url = new URL(value)
  if (url.protocol === 'https:' && !url.username && !url.password &&
    ['drive.google.com', 'docs.google.com', 'drive.usercontent.google.com'].includes(url.host))
    return value
}

const photo = (item: Media) => item.mimeType.startsWith('image/')

export default function FilePreview({ items, initialId, verifiedId, onNavigate, authorize, close }: Props) {
  const [id, select] = useState(initialId)
  const [playing, play] = useState(false)
  const [open, setOpen] = useState(true)
  const [loaded, setLoaded] = useState('')
  const [access, setAccess] = useState<{ id: string; links?: Links; error?: string }>()
  const [retry, refresh] = useState(0)
  const [details, showDetails] = useState(false)
  const [zoom, setZoom] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; left: number; top: number } | undefined>(undefined)
  const swipe = useRef<{ x: number; y: number } | undefined>(undefined)
  const opener = useRef(document.activeElement)
  const index = items.findIndex((entry) => entry.id === id)
  const item = items[index]
  const photos = items.filter(photo)
  const nextPhoto = photos.length > 1
    ? photos[(photos.findIndex((entry) => entry.id === id) + 1) % photos.length]
    : undefined
  const current = access?.id === id ? access : undefined
  const ready = authorize ? !!current?.links : verifiedId === id
  const view = googleLink(current?.links?.webViewLink)
  const download = googleLink(current?.links?.webContentLink)

  function move(target: Media | undefined, automatic = false) {
    if (!target || target.id === id) return
    if (!automatic) play(false)
    setZoom(1)
    setLoaded('')
    setAccess(undefined)
    select(target.id)
    onNavigate?.(target.id)
  }

  useEffect(() => {
    if (!open || !authorize) return
    const controller = new AbortController()
    authorize(id, controller.signal).then((links) => {
      if (!controller.signal.aborted) setAccess({ id, links })
    }).catch((error) => {
      if (controller.signal.aborted) return
      play(false)
      setAccess({ id, error: message(error) })
    })
    return () => controller.abort()
  }, [id, authorize, retry, open])

  useEffect(() => {
    const hide = () => { if (document.hidden) play(false) }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])

  useEffect(() => {
    if (!open || !playing || loaded !== id || !nextPhoto || nextPhoto.id === id) return
    const timer = setTimeout(() => move(nextPhoto, true), 5000)
    return () => clearTimeout(timer)
  }, [open, playing, loaded, id, nextPhoto])

  useEffect(() => {
    if (!item) close()
  }, [item, close])

  useEffect(() => {
    const marker = Date.now()
    history.pushState({ viewer: marker }, '')
    const back = () => setOpen(false)
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      if (history.state?.viewer === marker) history.back()
    }
  }, [])

  if (!item) return null
  function scale(next: number) {
    const el = viewport.current
    if (!el) return
    play(false)
    const ratio = next / zoom
    const left = (el.scrollLeft + el.clientWidth / 2) * ratio - el.clientWidth / 2
    const top = (el.scrollTop + el.clientHeight / 2) * ratio - el.clientHeight / 2
    setZoom(next)
    requestAnimationFrame(() => {
      el.scrollLeft = left
      el.scrollTop = top
    })
  }
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-white" />
        <Dialog.Content
          className="media-viewer fixed inset-0 z-50 flex flex-col bg-white"
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            close()
            if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true })
          }}
          onKeyDown={(e) => {
            if (e.altKey || e.metaKey || e.ctrlKey) return
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              move(items[index + (e.key === 'ArrowLeft' ? -1 : 1)])
            }
          }}
        >
          <header className="gap-0 px-2 md:px-4">
            <Dialog.Title className="min-w-0 flex-1 truncate px-2 font-semibold" aria-live="polite" title={item.name}>
              {item.name}
            </Dialog.Title>
            {authorize && (
              <Button aria-label="Thông tin tệp" aria-pressed={details} onClick={() => showDetails(!details)}>
                <Info />
              </Button>
            )}
            {view && (
              <Button asChild><a href={view} target="_blank" rel="noreferrer" aria-label="Mở trong Drive">
                <ExternalLink /><span className="hidden md:inline">Mở trong Drive</span>
              </a></Button>
            )}
            {download && (
              <Button asChild><a href={download} target="_blank" rel="noreferrer" aria-label="Tải xuống">
                <Download /><span className="hidden md:inline">Tải xuống</span>
              </a></Button>
            )}
            <Dialog.Close asChild><Button aria-label="Đóng"><X /></Button></Dialog.Close>
          </header>
          {details && (
            <section className="max-h-[25dvh] overflow-auto border-t px-4 py-2 text-sm">
              <p className="truncate font-medium" title={item.name}>{item.name}</p>
              <p className="truncate">{item.mimeType} · {item.size && bytes(item.size)} · {item.createdAt && new Date(item.createdAt).toLocaleDateString('vi')}</p>
              {view && <p>Nếu không xem được, hãy mở trong Drive bằng đúng tài khoản Google.</p>}
            </section>
          )}
          <div className="relative min-h-0 flex-1 bg-[#202124] text-white">
            {(!ready || loaded !== id) && !current?.error && (
              <p role="status" className="grid h-full place-items-center">Đang mở tệp…</p>
            )}
            {current?.error && (
              <div role="alert" className="grid h-full place-content-center justify-items-center gap-3 p-5">
                {current.error}
                <Button variant="default" onClick={() => { setAccess(undefined); refresh((n) => n + 1) }}>Thử lại</Button>
              </div>
            )}
            {ready && (
              <div key={id} ref={viewport}
                className={'absolute inset-0 overflow-auto overscroll-contain ' + (zoom > 1 ? 'cursor-grab active:cursor-grabbing' : '')}
                onPointerDown={(e) => {
                  if (zoom === 1 || e.pointerType === 'touch' || e.button !== 0) return
                  const el = e.currentTarget
                  el.setPointerCapture(e.pointerId)
                  drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
                }}
                onPointerMove={(e) => {
                  const start = drag.current
                  if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                  e.currentTarget.scrollLeft = start.left + start.x - e.clientX
                  e.currentTarget.scrollTop = start.top + start.y - e.clientY
                }}
                onLostPointerCapture={() => { drag.current = undefined }}
              >
                <div className="overflow-hidden" style={{ width: zoom * 100 + '%', height: zoom * 100 + '%' }}>
                  <iframe
                    title={item.name}
                    src={'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/preview'}
                    allowFullScreen
                    onLoad={() => setLoaded(id)}
                    tabIndex={zoom === 1 ? 0 : -1}
                    className={'origin-top-left bg-background motion-safe:transition-opacity ' + (loaded === id ? 'opacity-100' : 'opacity-0')}
                    style={{
                      height: 100 / zoom + '%', width: 100 / zoom + '%', transform: 'scale(' + zoom + ')',
                      pointerEvents: zoom === 1 ? 'auto' : 'none',
                    }}
                  />
                </div>
              </div>
            )}
          </div>
          <nav aria-label="Điều khiển trình xem"
            className="flex touch-pan-y flex-wrap items-center justify-center gap-x-1 px-1 py-1"
            onTouchStart={(e) => {
              const touch = e.touches[0]
              swipe.current = e.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : undefined
            }}
            onTouchEnd={(e) => {
              const start = swipe.current
              swipe.current = undefined
              if (!start) return
              const touch = e.changedTouches[0]
              const dx = touch.clientX - start.x
              if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(touch.clientY - start.y) * 1.5)
                move(items[index + (dx < 0 ? 1 : -1)])
            }}
          >
            {items.length > 1 && (
              <div className="flex items-center">
                <Button aria-label="Tệp trước" disabled={!index} onClick={() => move(items[index - 1])}><ChevronLeft /></Button>
                <span className="min-w-12 text-center text-sm tabular-nums">
                  {index + 1} / {items.length}
                  <small className="block text-muted-foreground md:hidden">Vuốt</small>
                </span>
                <Button aria-label="Tệp tiếp theo" disabled={index === items.length - 1} onClick={() => move(items[index + 1])}><ChevronRight /></Button>
              </div>
            )}
            {photo(item) && ready && (
              <div className="flex items-center">
                {photos.length > 1 && (
                  <Button aria-label={playing ? 'Tạm dừng trình chiếu' : 'Trình chiếu ảnh'}
                    onClick={() => { setZoom(1); play(!playing) }}>
                    {playing ? <Pause /> : <Play />}
                  </Button>
                )}
                <Button aria-label="Thu nhỏ" disabled={zoom === 1} onClick={() => scale(zoom - 0.5)}><ZoomOut /></Button>
                <Button aria-label="Đặt lại thu phóng" className="px-1 tabular-nums" onClick={() => scale(1)}>{zoom * 100}%</Button>
                <Button aria-label="Phóng to" disabled={zoom === 4} onClick={() => scale(zoom + 0.5)}><ZoomIn /></Button>
              </div>
            )}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
