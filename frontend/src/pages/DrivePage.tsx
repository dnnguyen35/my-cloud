import { RetryPanel } from '../components/RetryPanel'
import { Brand } from '../components/Brand'
import { ConflictChoices } from '../components/ConflictChoices'
import * as Sheet from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import {
  CircleHelp,
  Settings2,
  Folder,
  Clock,
  Star,
  Trash2,
  Users,
  Grid2X2,
  List,
  RefreshCw,
  ArrowDownUp,
  LoaderCircle,
  LogOut,
  Plus,
  Upload,
  ChevronRight,
  ChevronLeft,
  Menu,
  Share2,
  X,
  FolderPlus,
  Pencil,
  Check,
} from 'lucide-react'
import { z } from 'zod'
import { api, message, type Profile } from '../api/client'
import type { Entry, Job } from '../services/uploadStore'
import { prepareJobs, restoreJobs } from '../services/uploadStore'
import type { Item } from '../api/files'
import { Dialog } from '@/components/ui/dialog'
import { useQuota } from '../hooks/useQuota'
import { FileDetails, QuotaMeter, QuotaWarning, StorageReport } from '../components/Storage'
import { QuickFilters } from '../components/Filter'
import { FileSearch } from '../components/FileSearch'
import { clearSearchHistory } from '../utils/searchHistory'
import { FileList } from '../components/FileList'
import { Settings } from '../components/Settings'
import { SelectionBar } from '../components/SelectionBar'
import { useFileActions } from '../hooks/useFileActions'
import { useFileDrop } from '../hooks/useFileDrop'
import { useFiles, fileQuery } from '../hooks/useFiles'
import type { Filters } from '../utils/search'
import { bytes } from '../utils/format'

const FilePreview = lazy(() => import('../components/FilePreview'))
const ShareDialog = lazy(() => import('../components/ShareDialog'))
const AlbumSettings = lazy(() => import('../components/AlbumSettings'))
const QuickHelp = lazy(() => import('../components/QuickHelp'))
const Admin = lazy(() => import('../components/Admin'))
const UploadQueue = lazy(() => import('../components/UploadQueue'))

const views = [
  ['all', 'Tệp của tôi', Folder],
  ['recent', 'Gần đây', Clock],
  ['starred', 'Đã gắn sao', Star],
] as const
const secondaryViews = [
  ['shared', 'Đang chia sẻ', Share2],
  ['trash', 'Thùng rác', Trash2],
] as const
const links = z.object({ webViewLink: z.url().optional(), webContentLink: z.url().optional() })

function authorizePreview(id: string, signal: AbortSignal) {
  return api('/files/' + encodeURIComponent(id) + '/open', links, {}, 'POST', signal)
}

export default function DrivePage({ user }: { user: Profile }) {
  const [view, setView] = useState('all'),
    [path, setPath] = useState([{ id: user.root, name: 'Tệp của tôi', shared: false }])
  const parentId = path[path.length - 1].id
  const [active, setActive] = useState<Item>()
  const [searchReset, resetSearch] = useState(0)
  const [q, setQ] = useState(''),
    [filters, setFilters] = useState<Filters>({}),
    [sort, setSort] = useState('newest')
  const searching = !!q || Object.keys(filters).length > 0
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const owner = user.id + ':' + user.root
  const viewKey = 'ics.list.' + owner
  const [error, setError] = useState(''),
    [list, setList] = useState(() => {
      try { return localStorage.getItem(viewKey) === '1' } catch { return false }
    }),
    [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState(''),
    [selected, select] = useState<Item>(),
    [gallery, setGallery] = useState<Item[]>([])
  const { quota, warning, dismiss, refreshQuota } = useQuota(user.id + ':' + user.root)
  function showStorage() {
    setMenu(false)
    setDialog('storage')
    refreshQuota()
  }
  function changeView(value: boolean) {
    setList(value)
    try {
      localStorage.setItem(viewKey, value ? '1' : '0')
      return true
    } catch {
      return false
    }
  }
  const [queue, setQueue] = useState<Job[]>([])
  useEffect(() => {
    let active = true
    void restoreJobs(owner).then((saved) => {
      if (active && saved.length) setQueue((jobs) => [
        ...jobs, ...saved.filter((job) => !jobs.some((j) => j.key === job.key)),
      ])
    }).catch(() => {})
    return () => { active = false }
  }, [owner])
  async function enqueue(entries: Entry[]) {
    if (!entries.length) return
    if (queue.filter((j) => j.state !== 'done').length + entries.length > 1000) {
      setError('Hàng đợi tối đa 1.000 tệp. Hãy chờ một số tệp hoàn tất.')
      return
    }
    const added = await prepareJobs(owner, entries)
    setQueue((jobs) => {
      const merged = new Map(jobs.filter((job) => job.state !== 'done').map((job) => [job.key, job]))
      for (const job of added) {
        const old = merged.get(job.key)
        if (!old || old.state === 'select') merged.set(job.key, job)
      }
      return [...merged.values()]
    })
  }
  const directory = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const syncing = useRef(false)
  const [shareFailure, setShareFailure] = useState(false)
  const [, title, ViewIcon] = [...views, ...secondaryViews].find(([key]) => key === view) ?? views[0]
  const query = { view, parentId, q, filters, sort, page }
  const { data, loading, reload, error: listError } = useFiles(query)
  const [syncFailed, setSyncFailed] = useState(false)

  async function run(fn: () => Promise<void>) {
    try {
      setError('')
      await fn()
    } catch (e) {
      setError(message(e))
    }
  }
  async function sync(force = false) {
    if (syncing.current) return
    syncing.current = true
    setSyncFailed(false)
    setBusy(true)
    try {
      let more
      let lastRefresh = performance.now()
      do {
        const result = await api(
          '/sync',
          z.object({ more: z.boolean().optional(), changedCount: z.number() }),
          { force },
        )
        more = result.more
        if (result.changedCount && more && !document.hidden && performance.now() - lastRefresh >= 2000) {
          lastRefresh = performance.now()
          reload()
        }
      } while (more && !document.hidden)
      await continueSharing()
    } catch {
      setSyncFailed(true)
    } finally {
      reload()
      syncing.current = false
      setBusy(false)
    }
  }
  useEffect(() => {
    const visible = () => {
      if (!document.hidden) void sync()
    }
    visible()
    document.addEventListener('visibilitychange', visible)
    return () => document.removeEventListener('visibilitychange', visible)
  }, [])
  function navigate(next: string, trail = path.slice(0, 1)) {
    setView(next)
    setPath(trail)
    setPage(1)
    setActive(undefined)
    resetSearch((value) => value + 1)
    setQ('')
    setFilters({})
    setMenu(false)
    setError('')
  }
  function applyFilters(values: Filters) {
    setActive(undefined)
    setFilters(values)
    setPage(1)
  }
  function open(item: Item) {
    if (item.isFolder) {
      if (view !== 'trash') navigate('all', [...path, { id: item.id, name: item.name, shared: !!item.autoShareNew }])
      return
    }
    if (view === 'trash') return
    const media = data?.items.filter((entry) => !entry.isFolder && /^(image|video)\//.test(entry.mimeType)) ?? []
    setGallery(media.some((entry) => entry.id === item.id) ? media : [item])
    select(item)
    setDialog('preview')
  }
  const close = () => setDialog('')
  const items = data?.items ?? []
  const actions = useFileActions(items, fileQuery(query), reload, continueSharing, setError)
  const transfer = useFileDrop(items, actions.selected,
    (files, id, shared) => void actions.paste(id, shared, { files, copy: false }),
    (id, files, shared) => {
      if (!files.length) return setError('Hãy chọn Thêm mới rồi Tải thư mục lên để giữ cấu trúc thư mục.')
      if (shared && !confirm('Ảnh và video sẽ được chia sẻ tự động trong thư mục này. Tiếp tục tải lên?')) return
      void run(() => enqueue(files.map((file) => ({ file, parentId: id }))))
    },
  )
  const paste = () => actions.paste(parentId, !!path.at(-1)?.shared)
  async function patch(item: Item, change: object) {
    close()
    await run(async () => {
      await api('/files/' + item.id, z.null(), change, 'PATCH')
      reload()
    })
  }
  const upload = () => {
    close()
    input.current?.click()
  }
  async function continueSharing() {
    let failed = false
    let result
    do {
      result = await api(
        '/share-jobs/continue',
        z.object({ more: z.boolean().optional(), failed: z.number().optional() }),
        {},
      )
      if (result.failed) failed = true
      if (result.more) await new Promise((r) => setTimeout(r, 1000))
    } while (result.more && !document.hidden)
    setShareFailure(failed)
  }
  const link = ([key, label, Icon]: (typeof views | typeof secondaryViews)[number]) => (
    <Button key={key} aria-current={view === key ? 'page' : undefined} onClick={() => navigate(key)}>
      <Icon />
      {label}
    </Button>
  )
  const navigation = views.map(link)
  const moreLinks = (
    <>
      {secondaryViews.filter(([key]) => key !== 'shared' || user.sharing).map(link)}
      {user.role === 'admin' && (
        <Button onClick={() => { setMenu(false); setDialog('admin') }}>
          <Users /> Quản lý người dùng
        </Button>
      )}
      <Button onClick={() => { setMenu(false); setDialog('settings') }}>
        <Settings2 /> Cài đặt
      </Button>
      <Button onClick={() => { setMenu(false); setDialog('help') }}>
        <CircleHelp /> Trợ giúp
      </Button>
    </>
  )
  const account = (
    <div className="mt-auto grid min-w-0 grid-cols-1 gap-3">
      <Button className="bg-background py-3" aria-label="Quản lý bộ nhớ" onClick={showStorage}>
        <QuotaMeter quota={quota} />
      </Button>
      <div className="flex min-w-0 items-center gap-2 border-t pt-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent font-semibold text-primary">
          {user.email[0].toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 text-xs">
          <div className="truncate font-medium text-foreground" title={user.email}>{user.email}</div>
          {user.role === 'admin' ? 'Quản trị viên' : 'Thành viên'}
        </div>
        <Button
          title="Đăng xuất mọi thiết bị"
          aria-label="Đăng xuất mọi thiết bị"
          onClick={() => { setMenu(false); setDialog('logout') }}
        >
          <LogOut />
        </Button>
      </div>
    </div>
  )
  const rootView = view === 'all'
  return (
    <div
      className="min-h-dvh md:grid md:grid-cols-[200px_1fr] min-[1200px]:grid-cols-[240px_1fr]"
      onKeyDown={(e) => {
        if (
          dialog ||
          menu ||
          (e.target as HTMLElement).closest('input:not([type=checkbox]),select,textarea,[contenteditable],[role="dialog"]')
        )
          return
        if (e.key === 'Escape') {
          actions.clear()
          setActive(undefined)
          return
        }
        if (!e.ctrlKey && !e.metaKey) return
        const key = e.key.toLowerCase()
        if (key === 'a' && items.length) {
          e.preventDefault()
          actions.check(items.map((file) => file.id))
        }
        if (view === 'trash') return
        const targets = actions.selected.length ? actions.selected : active && items.includes(active) ? [active] : []
        if (targets.length && ['c', 'x'].includes(key)) {
          e.preventDefault()
          actions.stage(targets, key === 'c')
        }
        if (actions.clipboard && key === 'v' && rootView) {
          e.preventDefault()
          void paste()
        }
      }}
    >
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto border-r bg-white px-2.5 py-5 text-muted-foreground md:flex min-[1200px]:px-4 min-[1200px]:py-6">
        <div className="px-2"><Brand /></div>
        <Button variant="default" className="shadow-md shadow-primary/15" onClick={() => setDialog('new')}>
          <Plus /> Thêm mới
        </Button>
        <nav aria-label="Điều hướng chính" className="cloud-links">
          {navigation}
          {moreLinks}
        </nav>
        {account}
      </aside>
      <main className="workspace">
        <header>
          <div className="flex min-w-0 flex-1 overflow-auto [&>button]:max-w-full [&>button]:shrink-0 [&>button]:px-1 [&>button]:text-xl [&>button]:font-bold [&>button]:tracking-tight">
            {rootView ? (
              path.map((p, i) => (
                <Button key={p.id} {...transfer.drop(p.id, p.shared)} onClick={() => navigate('all', path.slice(0, i + 1))}>
                  {i > 0 ? <ChevronRight /> : <ViewIcon aria-hidden="true" className="size-5 text-primary" />}
                  <span className="min-w-0 truncate" title={p.name}>{p.name}</span>
                </Button>
              ))
            ) : (
              <h1 className="flex min-w-0 items-center gap-2 text-xl">
                <ViewIcon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                <span className="truncate">{title}</span>
              </h1>
            )}
          </div>
          <Button
            title="Đồng bộ"
            aria-label="Đồng bộ"
            onClick={() => void sync(true)}
            disabled={busy || actions.working}
          >
            <RefreshCw className={busy ? 'motion-safe:animate-spin' : ''} />
          </Button>
          <Button variant="default" className="md:hidden" onClick={() => setDialog('new')}>
            <Plus />
            Thêm mới
          </Button>
        </header>
        {rootView && path.at(-1)?.shared && (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
            Thư mục đang chia sẻ. Ảnh và video thêm trực tiếp vào đây sẽ được chia sẻ tự động.
          </p>
        )}
        {warning > 0 && <QuotaWarning level={warning} dismiss={dismiss} open={showStorage} />}
        <FileSearch
          key={[owner, view, parentId, searchReset].join(':')}
          owner={user.id + ':' + user.root}
          query={query}
          onSearch={(value) => {
            setActive(undefined)
            setPage(1)
            setQ(value)
          }}
          onOpen={open}
          onFilter={applyFilters}
        />
        <QuickFilters filters={filters} apply={applyFilters} />
        {actions.operation && !actions.working && (
          <Button onClick={actions.resume}>Tiếp tục tác vụ</Button>
        )}
        {actions.clipboard && (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-accent px-2 text-sm">
            <span>{actions.clipboard.files.length} mục · {actions.clipboard.copy ? 'Sao chép' : 'Di chuyển'}</span>
            {rootView ? <Button autoFocus onClick={actions.working ? undefined : paste} aria-disabled={actions.working}>Dán vào đây</Button>
              : <Button autoFocus onClick={() => navigate('all')}>Chọn nơi dán</Button>}
            <Button disabled={actions.working} onClick={actions.clear}>Hủy</Button>
          </div>
        )}
        {(actions.working || actions.notice || actions.undo) && (
          <div role="status" className="mb-3 flex min-h-11 items-center gap-2 rounded-xl bg-accent px-3 text-sm">
            {actions.notice || (actions.working ? 'Đang xử lý…' : 'Có thể hoàn tác')}
            {actions.undo && <Button className="ml-auto text-primary" disabled={actions.working}
              onClick={actions.reverse}>Hoàn tác</Button>}
          </div>
        )}
        {view === 'trash' && items.length > 0 && !actions.selected.length && (
          <Button variant="destructive" disabled={actions.working} onClick={actions.empty}>
            Dọn sạch thùng rác
          </Button>
        )}
        <div className={actions.selected.length ? 'hidden' : 'mb-3.5 flex items-center gap-2 max-md:[&>strong]:hidden'}>
          <strong>{searching ? 'Kết quả tìm kiếm' : title}</strong>{' '}
          <small role="status">{data && data.pagination.total + ' mục'}</small>
          <span className="grow" />
          <Select
            icon={ArrowDownUp}
            className="w-34"
            hidden={view === 'recent'}
            aria-label="Sắp xếp"
            value={sort}
            onChange={(e) => {
              setActive(undefined)
              setSort(e.target.value)
              setPage(1)
            }}
          >
            <option value="newest">Mới nhất</option>
            <option value="oldest">Cũ nhất</option>
            <option value="largest">Lớn nhất</option>
          </Select>
          <Button aria-label="Đổi kiểu xem" title="Đổi kiểu xem" onClick={() => changeView(!list)}>
            {list ? <Grid2X2 /> : <List />}
          </Button>
        </div>
        {actions.selected.length > 0 && (
          <SelectionBar key={owner} owner={owner} actions={actions} ids={items.map((item) => item.id)} trash={view === 'trash'} />
        )}
        {shareFailure && (
          <p role="alert">
            Cần kiểm tra quyền trên Drive. Một số liên kết có thể vẫn truy cập được.
            <Button onClick={() => run(async () => { await continueSharing(); reload() })}>
              Thử lại đồng bộ quyền
            </Button>
            <Button asChild>
              <a href={'https://drive.google.com/drive/folders/' + user.root} target="_blank" rel="noreferrer">
                Mở Drive
              </a>
            </Button>
          </p>
        )}
        {syncFailed && data && (
          <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2">
            <p className="text-sm text-amber-950">Chưa đồng bộ được với Drive. Danh sách có thể chưa cập nhật.</p>
            <Button className="text-primary" disabled={actions.working} onClick={() => void sync(true)}>
              <RefreshCw /> Thử đồng bộ lại
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 px-4 py-2 text-sm wrap-anywhere">
            {error}{' '}
            <Button
              onClick={() => {
                setError('')
                reload()
              }}
            >
              Tải lại danh sách
            </Button>
          </p>
        )}
        <div className="file-results" aria-busy={loading}>
          <div className="file-loading" role="status" aria-label="Đang tải" aria-hidden={!loading}>
            {list ? (
              <div className="grid min-h-[36vh] place-items-center">
                <LoaderCircle aria-hidden="true" className="size-9 text-primary motion-safe:animate-spin" />
              </div>
            ) : (
              <div className="file-grid motion-safe:animate-pulse">
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className="rounded-2xl border bg-white p-2">
                    <div className="aspect-square rounded-xl bg-slate-200 md:aspect-[1.32]" />
                    <div className="my-3 h-3 w-2/3 rounded bg-slate-200" />
                  </div>
                ))}
              </div>
            )}
          </div>
          {listError && <RetryPanel title="Chưa tải được danh sách tệp" detail={listError} retry={reload} />}
          {data && (data.items.length === 0 ? (
            <section className="grid min-h-[46vh] place-content-center justify-items-center gap-3 text-center">
              <Folder className="size-15 fill-accent text-[#719de5]" />
              <h2>
                {busy
                  ? 'Đang đồng bộ…'
                  : searching
                    ? 'Không tìm thấy kết quả'
                    : 'Chưa có tệp nào'}
              </h2>
              {rootView && !busy && !searching && (
                <>
                  <p>Tải tệp lên hoặc tạo thư mục để bắt đầu.</p>
                  <Button variant="default" onClick={upload}>
                    <Upload /> Tải tệp lên
                  </Button>
                  <Button onClick={() => setDialog('folder')}><FolderPlus /> Tạo thư mục</Button>
                </>
              )}
            </section>
          ) : (
            <FileList
              items={data.items}
              list={list}
              trash={view === 'trash'}
              onFocus={setActive}
              onOpen={open}
              onActions={(file) => {
                select(file)
                setDialog('actions')
              }}
              transfer={transfer}
              selected={actions.selected}
              toggle={actions.toggle}
            />
          ))}
        </div>
        {data && data.pagination.totalPages > 1 && (
          <footer>
            <Button aria-label="Trang trước" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              <ChevronLeft />
            </Button>
            {page} / {data.pagination.totalPages}
            <Button aria-label="Trang sau" disabled={page >= data.pagination.totalPages} onClick={() => setPage(page + 1)}>
              <ChevronRight />
            </Button>
          </footer>
        )}
        <input
          hidden
          type="file"
          multiple
          ref={directory}
          {...{ webkitdirectory: '' }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = ''
            void run(async () => {
              if (queue.filter((j) => j.state !== 'done').length + files.length > 1000) {
                setError('Hàng đợi tối đa 1.000 tệp. Hãy chọn thư mục nhỏ hơn.')
                return
              }
              const { folderUpload } = await import('../services/folderUpload')
              const entries = await folderUpload(files, rootView ? parentId : user.root, actions.ask)
              await enqueue(entries)
              reload()
            })
          }}
        />
        <input
          hidden
          type="file"
          multiple
          ref={input}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            void run(() => enqueue(files.map((file) => ({ file, parentId: rootView ? parentId : user.root }))))
            e.target.value = ''
          }}
        />
        {queue.length > 0 && (
          <Suspense>
            <UploadQueue
              queue={queue}
              setQueue={setQueue}
              reload={() => {
                refreshQuota()
                reload()
                void run(continueSharing)
              }}
            />
          </Suspense>
        )}
      </main>
      <nav aria-label="Điều hướng di động" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-4 border-t bg-white px-1 pt-1.5 pb-[calc(6px+env(safe-area-inset-bottom))] text-muted-foreground shadow-[0_-4px_20px_#182c4b08] md:hidden [&>button]:flex-col [&>button]:gap-1 [&>button]:px-0 [&>button]:py-1.5 [&>button]:text-xs">
        {navigation}
        <Sheet.Root open={menu} onOpenChange={setMenu}>
          <Sheet.Trigger asChild>
            <Button aria-current={secondaryViews.some(([key]) => key === view) ? 'page' : undefined}>
              <Menu /> Menu
            </Button>
          </Sheet.Trigger>
          <Sheet.Portal>
            <Sheet.Overlay className="menu-overlay fixed inset-0 z-30 bg-[#182c4b]/35" />
            <Sheet.Content
              aria-describedby={undefined}
              className="menu-sheet fixed inset-x-0 bottom-0 z-40 mx-auto grid grid-cols-1 max-h-[90dvh] max-w-md gap-4 overflow-y-auto rounded-t-3xl bg-white px-4 pt-3 pb-[calc(16px+env(safe-area-inset-bottom))] text-muted-foreground shadow-xl outline-none"
            >
              <header>
                <Sheet.Title className="sr-only">Menu</Sheet.Title>
                <Brand />
                <Sheet.Close asChild>
                  <Button aria-label="Đóng menu"><X /></Button>
                </Sheet.Close>
              </header>
              <nav className="cloud-links">{moreLinks}</nav>
              {account}
            </Sheet.Content>
          </Sheet.Portal>
        </Sheet.Root>
      </nav>
      {dialog === 'help' && (
        <Suspense fallback={<p role="status">Đang mở hướng dẫn…</p>}>
          <QuickHelp close={close} />
        </Suspense>
      )}
      {actions.collision && (
        <Dialog title="Trùng tên" close={() => actions.collision?.choose(undefined)}>
          <p className="wrap-anywhere">Đã có “{actions.collision.name}” trong thư mục đích.</p>
          <ConflictChoices matches={actions.collision.matches} choose={actions.collision.choose} />
        </Dialog>
      )}
      {dialog === 'new' && (
        <Dialog icon={Plus} title="Thêm mới" className="[&>button]:mb-1 [&>button]:min-h-13 [&>button]:gap-3 [&>button]:border [&>button_svg]:text-primary" close={close}>
          <Button onClick={upload}>
            <Upload />
            Tải tệp lên
          </Button>{' '}
          {directory.current && 'webkitdirectory' in directory.current && (
            <Button
              onClick={() => {
                close()
                directory.current?.click()
              }}
            >
              <Folder />
              Tải thư mục lên
            </Button>
          )}
          <Button onClick={() => setDialog('folder')}>
            <FolderPlus />
            Tạo thư mục
          </Button>
        </Dialog>
      )}
      {dialog === 'logout' && (
        <Dialog title="Đăng xuất trên mọi thiết bị?" close={close}>
          <Button
            variant="destructive"
            onClick={() =>
              run(async () => {
                await api('/logout', z.null(), {})
                clearSearchHistory()
                await import('idb-keyval').then((db) => db.clear()).catch(() => {})
                location.replace('/')
              })
            }
          >
            Đăng xuất
          </Button>
        </Dialog>
      )}
      {dialog === 'settings' && <Settings list={list} change={changeView} close={close} />}
      {dialog === 'admin' && (
        <Suspense>
          <Admin close={close} />
        </Suspense>
      )}
      {(dialog === 'folder' || dialog === 'rename') && (
        <Dialog icon={dialog === 'folder' ? FolderPlus : Pencil} title={dialog === 'folder' ? 'Tạo thư mục' : 'Đổi tên'} close={close}>
          <form
            className="flex flex-col items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const name = new FormData(e.currentTarget).get('name')
              close()
              if (dialog === 'folder')
                void run(async () => {
                  const { createFolder } = await import('../services/folderUpload')
                  await createFolder(rootView ? parentId : user.root, String(name), actions.ask)
                  reload()
                })
              else if (selected) void patch(selected, { name })
            }}
          >
            <label htmlFor="item-name" className="w-full text-sm font-semibold">
              {dialog === 'folder' ? 'Tên thư mục' : 'Tên mới'}
            </label>
            <Input
              id="item-name"
              placeholder={dialog === 'folder' ? 'Nhập tên thư mục' : 'Nhập tên mới'}
              name="name"
              autoFocus
              required
              maxLength={255}
              onFocus={(e) => {
                const name = e.currentTarget.value
                const dot = name.lastIndexOf('.')
                e.currentTarget.setSelectionRange(0, !selected?.isFolder && dot > 0 ? dot : name.length)
              }}
              defaultValue={dialog === 'rename' ? selected?.name : ''}
            />
            <Button variant="default" className="mt-3 min-w-36"><Check /> Lưu</Button>
          </form>
        </Dialog>
      )}
      {dialog === 'actions' && selected && (
        <Dialog title={selected.name} close={close}>
          <Button onClick={() => { actions.toggle(selected); close() }}>
            {actions.selected.some((file) => file.id === selected.id) ? 'Bỏ chọn' : 'Chọn nhiều'}
          </Button>
          {selected.copies && (
            <p>
              {selected.copies} bản · {bytes(selected.size)}
              <span className="block truncate" title={selected.path}>{selected.path}</span>
            </p>
          )}
          {view === 'trash' ? (
            <>
              <Button onClick={() => { close(); void actions.change('restore', [selected]) }}>Khôi phục</Button>
              <Button variant="destructive" onClick={() => { close(); void actions.change('delete_permanent', [selected]) }}>
                Xóa vĩnh viễn
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => setDialog('details')}>Chi tiết</Button>
              {selected.isFolder && <Button onClick={() => setDialog('album')}>Tùy chỉnh thư mục</Button>}
              {user.sharing && (
                <Button onClick={() => setDialog('share')}>Quản lý chia sẻ</Button>
              )}
              <Button
                onClick={() => {
                  actions.stage([selected], false)
                  close()
                }}
              >
                Di chuyển
              </Button>
              <Button
                onClick={() => {
                  actions.stage([selected], true)
                  close()
                }}
              >
                Sao chép
              </Button>
              <Button onClick={() => setDialog('rename')}>Đổi tên</Button>
              <Button onClick={() => patch(selected, { starred: !selected.starred })}>
                {selected.starred ? 'Bỏ gắn sao' : 'Gắn sao'}
              </Button>
              {!selected.isFolder && <Button onClick={() => open(selected)}>Xem tệp</Button>}
              <Button variant="destructive" onClick={() => { close(); void actions.change('trash', [selected]) }}>
                Chuyển vào thùng rác
              </Button>
            </>
          )}
        </Dialog>
      )}
      {dialog === 'share' && selected && (
        <Suspense fallback={<p role="status">Đang kiểm tra chia sẻ…</p>}>
          <ShareDialog file={selected} close={close} reload={reload} process={continueSharing} />
        </Suspense>
      )}
      {dialog === 'storage' && <StorageReport quota={quota} close={close} />}
      {dialog === 'details' && selected && <FileDetails item={selected} close={close} />}
      {dialog === 'album' && selected && (
        <Suspense fallback={<p role="status">Đang mở thư mục…</p>}>
          <AlbumSettings folder={selected} close={close} saved={reload} />
        </Suspense>
      )}
      {dialog === 'preview' && selected && (
        <Suspense fallback={<p role="status">Đang mở trình xem…</p>}>
          <FilePreview items={gallery} initialId={selected.id} authorize={authorizePreview} close={close} />
        </Suspense>
      )}
    </div>
  )
}
