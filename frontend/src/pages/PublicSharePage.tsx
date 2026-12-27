import { RetryPanel } from '../components/RetryPanel'
import { Brand } from '../components/Brand'
import { Button } from '@/components/ui/button'
import { lazy, Suspense, useEffect, useState } from 'react'
import { fetchShare, type PublicShare } from '../api/public'
import { FileImage } from 'lucide-react'
const Thumbnail = lazy(() => import('../components/Thumbnail').then(({ Thumbnail }) => ({ default: Thumbnail })))
const FilePreview = lazy(() => import('../components/FilePreview'))

export default function PublicSharePage() {
  const [data, setData] = useState<PublicShare>()
  const [thumbnails, setThumbnails] = useState(false)
  const [verifiedId, verify] = useState<string>()
  const [failure, setFailure] = useState<'link' | 'connection'>()
  const [attempt, setAttempt] = useState(0)
  const [page, setPage] = useState(1),
    [selected, open] = useState<string>()
  const token = location.pathname.split('/')[2]
  useEffect(() => {
    let controller: AbortController | undefined
    async function refresh() {
      controller?.abort()
      const current = new AbortController()
      controller = current
      try {
        const value = await fetchShare(token, page, current.signal)
        if (current.signal.aborted) return
        if (value) {
          verify(selected)
          setData(value)
          setFailure(undefined)
          return
        }
        setFailure('link')
      } catch {
        if (current.signal.aborted) return
        setFailure('connection')
      }
      open(undefined)
      verify(undefined)
      setData(undefined)
    }
    void refresh()
    const timer = setInterval(refresh, 45000)
    const visible = () => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      clearInterval(timer)
      controller?.abort()
      document.removeEventListener('visibilitychange', visible)
    }
  }, [page, selected, token, attempt])
  if (failure) return (
    <RetryPanel fullPage
      title={failure === 'link' ? 'Chưa mở được liên kết' : 'Chưa thể kết nối với My Cloud'}
      detail={failure === 'link'
        ? 'Liên kết này có thể không còn dùng được. Hãy thử lại hoặc xin chủ thư mục một liên kết mới.'
        : 'Chưa kiểm tra được liên kết. Hãy kiểm tra kết nối Internet hoặc thử lại sau ít phút.'}
      retry={() => {
        setFailure(undefined)
        setAttempt((n) => n + 1)
      }}
    />
  )
  if (!data) return <main className="center"><p role="status">Đang kiểm tra liên kết…</p></main>
  const folder = data.item.mimeType === 'application/vnd.google-apps.folder'
  const items = folder ? data.children : [data.item]
  function changePage(p: number) {
    setData(undefined)
    setPage(p)
    open(undefined)
  }
  return (
    <main className="workspace">
      <header>
        <Brand />
        <small>Chỉ xem</small>
      </header>
      <div className="my-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="min-w-0 max-w-full truncate font-semibold" title={data.item.name}>{data.item.name}</h1>
        {folder && items.length > 0 && (
          <Button aria-pressed={thumbnails} onClick={() => setThumbnails(!thumbnails)}>
            {thumbnails ? 'Ẩn ảnh thu nhỏ' : 'Hiện ảnh thu nhỏ'}
          </Button>
        )}
      </div>
      {folder && !items.length && <p>Chưa có ảnh hoặc video có thể xem trên trang này.</p>}
      {selected && (
        <Suspense fallback={<p role="status">Đang mở trình xem…</p>}>
          <FilePreview
            items={items}
            initialId={selected}
            verifiedId={verifiedId}
            onNavigate={(id) => { verify(undefined); open(id) }}
            close={() => open(undefined)}
          />
        </Suspense>
      )}
      <section className="file-grid">
        {items.map((item) => (
          <article key={item.id}>
            <Button
              className="min-w-0 flex-1 flex-col items-stretch justify-start gap-0 p-1 text-left md:p-2"
              onClick={() => { verify(undefined); open(item.id) }}
            >
              <span className="thumb">
                <FileImage />
                {thumbnails && (
                  <Suspense><Thumbnail token={token} id={item.id} /></Suspense>
                )}
              </span>
              <span className="filename truncate" title={item.name}>{item.name}</span>
            </Button>
          </article>
        ))}
      </section>
      {(page > 1 || data.more) && (
        <footer>
          <Button disabled={page === 1} onClick={() => changePage(page - 1)}>
            Trước
          </Button>
          {page}
          <Button disabled={!data.more} onClick={() => changePage(page + 1)}>
            Sau
          </Button>
        </footer>
      )}
    </main>
  )
}
