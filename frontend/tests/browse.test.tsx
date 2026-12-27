import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../src/App'
import Drive from '../src/pages/DrivePage'

const originalURL = location.href
afterEach(async () => {
  cleanup()
  if (history.state?.viewer) await waitFor(() => expect(history.state?.viewer).toBeUndefined())
  localStorage.clear()
  vi.restoreAllMocks()
  Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
  vi.unstubAllGlobals()
  history.replaceState(null, '', originalURL)
})

const user = {
  id: '1',
  email: 'member@example.invalid',
  root: 'storage',
  role: 'member' as const,
  sharing: false,
  csrf: 'test',
}
const item = {
  id: 'file-1',
  name: 'Đà Lạt.jpg',
  mimeType: 'image/jpeg',
  isFolder: false,
  size: '2048',
  starred: false,
  createdAt: '2026-12-26',
  shareToken: null,
  permissionState: 'private',
  album: null,
}

it('retries a failed session check and a search without losing the query or repeating sync', async () => {
  let online = false
  let unavailable = true
  let syncs = 0
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, location.origin)
    if (!online) throw new TypeError('Failed to fetch')
    if (url.pathname === '/api/me') return Response.json(user)
    if (url.pathname === '/api/sync') syncs++
    if (url.pathname === '/api/files') {
      const search = url.searchParams.get('q') === 'Đà'
      if (search && unavailable) return new Response('<html>Bad Gateway</html>', { status: 502 })
      return Response.json({ items: search ? [item] : [], pagination: { total: +search, totalPages: 1 } })
    }
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    return Response.json({ usage: '0', changedCount: 0, more: false })
  })
  render(<App />)
  await screen.findByText('Chưa thể kết nối với My Cloud')
  expect(screen.queryByRole('link', { name: 'Đăng nhập bằng Google' })).toBeNull()
  online = true
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  await screen.findByText('Chưa có tệp nào')
  const field = screen.getByRole('combobox', { name: 'Tìm tệp hoặc thư mục' })
  fireEvent.change(field, { target: { value: 'Đà' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tìm' }))
  await screen.findByText('Chưa tải được danh sách tệp')
  expect(screen.queryByText('Không tìm thấy kết quả')).toBeNull()
  unavailable = false
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  await screen.findByTitle(item.name)
  expect(screen.getByDisplayValue('Đà')).toBe(field)
  expect(syncs).toBe(1)
})

it('searches the repository and opens a matching file in Drive Preview', async () => {
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname === '/api/share-jobs/continue') return Response.json({ more: false })
    if (url.pathname === '/api/sync') return Response.json({ changedCount: 0 })
    if (url.pathname === '/api/quota') return Response.json({ usage: '2048' })
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    if (url.pathname === '/api/files/file-1/open')
      return Response.json({ webViewLink: 'https://drive.google.com/file/d/file-1/view' })
    const items = url.searchParams.get('q') === 'da lat' ? [item] : []
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 } })
  })
  render(<Drive user={user} />)
  fireEvent.change(screen.getByRole('combobox', { name: 'Tìm tệp hoặc thư mục' }), { target: { value: 'da lat' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tìm' }))
  fireEvent.click(await screen.findByRole('button', { name: item.name }))
  await waitFor(() => expect(document.querySelector('iframe')?.src).toBe(
    'https://drive.google.com/file/d/file-1/preview',
  ))
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: item.name })).toBeTruthy()
})
it('closes a guest preview when the link is revoked', async () => {
  history.replaceState(null, '', '/s/abcdefghijklmnopqrstuv')
  let active = true
  const read = vi.fn(async () =>
    active
      ? Response.json({ item: { id: 'photo', name: 'Photo', mimeType: 'image/jpeg' }, children: [] })
      : new Response(null, { status: 404 }),
  )
  read.mockResolvedValueOnce(new Response(null, { status: 503 }))
  vi.stubGlobal('fetch', read)
  render(<App />)
  await screen.findByText(/Chưa kiểm tra được liên kết/)
  expect(screen.queryByText(/không còn dùng được/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Photo' }))
  await screen.findByRole('button', { name: 'Đóng' })
  await waitFor(() => expect(document.querySelector('iframe')).toBeTruthy())
  expect(screen.queryByRole('link', { name: 'Tải xuống' })).toBeNull()
  expect(read).toHaveBeenCalledWith(
    expect.stringContaining('/api/public/'),
    expect.objectContaining({ credentials: 'omit' }),
  )
  active = false
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByText(/không còn dùng được/)
  expect(document.querySelector('iframe')).toBeNull()
})

it.each([false, true])('shows a grid thumbnail after link expiry (proxy needed: %s)', async (blocked) => {
  const requests: string[] = []
  let links = 0
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:preview'
    static revokeObjectURL = vi.fn()
  })
  let finishDecode!: () => void
  HTMLImageElement.prototype.decode = () => new Promise<void>((resolve) => {
    finishDecode = resolve
  })
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const { pathname, hostname } = new URL(input, 'https://test.invalid')
    const photo = () => new Response('sample', { headers: { 'Content-Type': 'image/jpeg' } })
    if (pathname === '/api/files')
      return Response.json({ items: [item], pagination: { total: 1, totalPages: 1 } })
    if (pathname.endsWith('/thumb-link')) {
      requests.push('link')
      return Response.json({
        owner: user.id, root: user.root, version: 'v1',
        url: 'https://lh3.googleusercontent.com/' + ++links,
      })
    }
    if (hostname === 'lh3.googleusercontent.com') {
      requests.push(pathname + ' ' + init.credentials)
      if (blocked) throw new TypeError('CORS')
      return pathname === '/1' ? new Response(null, { status: 403 }) : photo()
    }
    if (pathname.endsWith('/thumb')) {
      requests.push('proxy ' + init.credentials)
      return photo()
    }
    return Response.json({ more: false, changedCount: 0, usage: '2048' })
  })
  const { container, unmount } = render(<Drive user={user} />)
  await waitFor(() => expect(finishDecode).toBeDefined())
  const preview = container.querySelector<HTMLElement>('.thumb-preview')
  expect(preview?.dataset.status).toBe('loading')
  expect(preview?.querySelector('.thumb-skeleton')).toBeTruthy()
  finishDecode()
  await waitFor(() => expect(preview?.dataset.status).toBe('ready'))
  expect(requests).toEqual(['link', '/1 omit', 'link', '/2 omit', ...(blocked ? ['proxy include'] : [])])
  unmount()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
})

it('changes the file order in list view and shows progress until results arrive', async () => {
  let finish!: () => void
  const pending = new Promise<void>((resolve) => { finish = resolve })
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, location.origin)
    if (url.pathname !== '/api/files') return Response.json({ more: false, changedCount: 0, usage: '0' })
    const oldest = url.searchParams.get('sort') === 'oldest'
    if (oldest) await pending
    const older = { ...item, id: 'old', name: 'Huế.pdf', mimeType: 'application/pdf' }
    const newer = { ...older, id: 'new', name: 'Hà Nội.pdf' }
    return Response.json({ items: oldest ? [older, newer] : [newer, older], pagination: { total: 2, totalPages: 1 } })
  })
  render(<Drive user={user} />)
  await screen.findByTitle('Hà Nội.pdf')
  fireEvent.click(screen.getByRole('button', { name: 'Đổi kiểu xem' }))
  const sort = screen.getByRole('combobox', { name: 'Sắp xếp' })
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Mới nhất', 'Cũ nhất', 'Lớn nhất'])
  fireEvent.change(sort, { target: { value: 'oldest' } })
  expect(screen.getByRole('status', { name: 'Đang tải' })).toBeTruthy()
  finish()
  await screen.findByTitle('Huế.pdf')
  expect(screen.queryByRole('status', { name: 'Đang tải' })).toBeNull()
  expect(screen.getAllByTitle(/\.pdf$/)[0].title).toBe('Huế.pdf')
})

it('waits for Vietnamese composition and opens a filtered suggestion by keyboard', async () => {
  const suggestions: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname.endsWith('/open')) return Response.json({})
    if (url.pathname === '/api/files') {
      const suggest = url.searchParams.has('limit')
      if (suggest) suggestions.push(url.searchParams)
      return Response.json({ items: suggest ? [item] : [], pagination: { total: +suggest, totalPages: 1 } })
    }
    return Response.json({ more: false, changedCount: 0, usage: '0' })
  })
  render(<Drive user={user} />)
  fireEvent.click(screen.getByRole('button', { name: 'Lọc' }))
  expect(screen.queryByLabelText(/Đơn vị dung lượng|Tối thiểu|Tối đa/)).toBeNull()
  fireEvent.change(screen.getByLabelText('Đuôi tệp'), { target: { value: '.jpg, png' } })
  fireEvent.click(screen.getByRole('button', { name: 'Áp dụng' }))
  const input = screen.getByRole('combobox', { name: 'Tìm tệp hoặc thư mục' })
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'Da' } })
  await new Promise((resolve) => setTimeout(resolve, 380))
  expect(suggestions).toHaveLength(0)
  fireEvent.change(input, { target: { value: 'Đà' } })
  fireEvent.compositionEnd(input)
  await screen.findByRole('option', { name: item.name })
  expect(suggestions).toHaveLength(1)
  expect(Object.fromEntries(suggestions[0])).toMatchObject({
    q: 'Đà', page: '1', limit: '8', ext: 'jpg,png',
  })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(await screen.findByRole('dialog', { name: item.name })).toBeTruthy()
})

it('deduplicates submitted terms and keeps search history private across accounts', async () => {
  vi.stubGlobal('fetch', async () => Response.json({
    more: false, changedCount: 0, usage: '0', items: [], pagination: { total: 0, totalPages: 1 },
  }))
  const { rerender } = render(<Drive user={user} />)
  const field = () => screen.getByRole('combobox', { name: 'Tìm tệp hoặc thư mục' })
  for (const value of ['Đà  Lạt', 'da lat', 'X']) {
    fireEvent.change(field(), { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Tìm' }))
  }
  await screen.findByText('Không tìm thấy kết quả')
  expect(screen.queryByRole('button', { name: 'Xóa tìm kiếm và bộ lọc' })).toBeNull()
  fireEvent.change(field(), { target: { value: '' } })
  expect(screen.getByRole('listbox').textContent).toBe('Xda lat')
  fireEvent.click(screen.getByRole('button', { name: 'Xóa X' }))
  expect(screen.getByRole('listbox').textContent).toBe('da lat')
  rerender(<Drive user={{ ...user, id: '2' }} />)
  fireEvent.focus(field())
  expect(screen.getByRole('listbox').textContent).toBe('')
})

it('customizes an album with a direct photo and inspects its nested usage', async () => {
  const folder = { ...item, id: 'album', name: 'Chuyến đi', mimeType: 'folder', isFolder: true }
  let appearance = {}
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname === '/api/files/album' && init.method === 'PATCH') {
      appearance = JSON.parse(String(init.body))
      return new Response(null, { status: 204 })
    }
    if (url.pathname.endsWith('/details')) return Response.json({ directCount: 2, totalBytes: '3000000' })
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    if (url.pathname === '/api/files') {
      const photos = url.searchParams.get('parentId') === 'album' &&
        url.searchParams.get('scope') === 'current' && url.searchParams.get('type') === 'image'
      return Response.json({
        items: photos ? [item] : [{ ...folder, ...appearance }], pagination: { total: 1, totalPages: 1 },
      })
    }
    return Response.json({ more: false, changedCount: 0, usage: '0' })
  })
  render(<Drive user={user} />)
  const actions = () => screen.findByRole('button', { name: 'Tùy chọn Chuyến đi' })
  fireEvent.click(await actions())
  fireEvent.click(screen.getByRole('button', { name: 'Tùy chỉnh thư mục' }))
  fireEvent.click(await screen.findByRole('button', { name: item.name }))
  fireEvent.click(screen.getByRole('button', { name: 'Xanh lá' }))
  fireEvent.click(screen.getByRole('button', { name: 'Lưu' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(appearance).toEqual({ coverId: item.id, color: '#20a38a' })
  fireEvent.click(await actions())
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết' }))
  await screen.findByText('2 tệp trực tiếp')
  expect(screen.getByText(/gồm thư mục con 3 MB/)).toBeTruthy()
})

it('warns once per quota level and shows repository statistics without assuming a limit', async () => {
  let quota: { usage: string; limit?: string } = { usage: '81000000', limit: '100000000' }
  vi.stubGlobal('fetch', async (input: string) => {
    if (input.endsWith('/quota')) return Response.json(quota)
    if (input.endsWith('/stats'))
      return Response.json({ groups: [{ category: 'images', count: 3, bytes: '2000000' }], links: 1 })
    return Response.json({ items: [], pagination: { total: 0, totalPages: 1 }, more: false, changedCount: 0 })
  })
  render(<Drive user={user} />)
  await screen.findByText(/ít nhất 80%/)
  fireEvent.click(screen.getByRole('button', { name: 'Đóng cảnh báo' }))
  const storage = () => fireEvent.click(screen.getByRole('button', { name: 'Quản lý bộ nhớ' }))
  storage()
  await screen.findByText('Ảnh (3)')
  expect(screen.getAllByText('2 MB')).toHaveLength(2)
  expect(screen.queryByText(/ít nhất 80%/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
  quota = { ...quota, usage: '91000000' }
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByText(/ít nhất 90%/)
  quota = { usage: '91200000' }
  fireEvent(document, new Event('visibilitychange'))
  await screen.findByText(/91,2 MB đã dùng/)
  expect(screen.queryByRole('progressbar')).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('zooms and browses authorized media while preserving the original grid', async () => {
  const video = { ...item, id: 'movie', name: 'Clip.mp4', mimeType: 'video/mp4' }
  const opened: string[] = []
  vi.stubGlobal('fetch', async (input: string) => {
    const { pathname } = new URL(input, 'https://test.invalid')
    if (pathname === '/api/files')
      return Response.json({ items: [item, video], pagination: { total: 2, totalPages: 1 } })
    if (pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    if (pathname.endsWith('/open')) {
      opened.push(pathname)
      return Response.json({ webContentLink: 'https://drive.google.com/uc?id=file-1' })
    }
    return Response.json({ changedCount: 0, more: false, usage: '0' })
  })
  render(<Drive user={user} />)
  const opener = await screen.findByRole('button', { name: item.name })
  opener.focus()
  fireEvent.click(opener)
  fireEvent.click(await screen.findByRole('button', { name: 'Phóng to' }))
  expect(document.querySelector('iframe')?.style.transform).toBe('scale(1.5)')
  fireEvent.click(screen.getByRole('button', { name: 'Thông tin tệp' }))
  expect(screen.getByText(/image\/jpeg ·/)).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Tải xuống' })).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
  await waitFor(() => expect(document.querySelector('iframe')?.src).toContain('/movie/preview'))
  expect(document.querySelectorAll('iframe')).toHaveLength(1)
  expect(screen.queryByRole('button', { name: 'Phóng to' })).toBeNull()
  const bar = screen.getByRole('navigation', { name: 'Điều khiển trình xem' })
  const touches = [{ clientX: 20, clientY: 15 }]
  fireEvent.touchStart(bar, { touches, changedTouches: touches })
  fireEvent.touchEnd(bar, { changedTouches: [{ clientX: 130, clientY: 20 }] })
  await screen.findByRole('button', { name: 'Phóng to' })
  expect(document.querySelector('iframe')?.style.transform).toBe('scale(1)')
  expect(opened).toEqual(['/api/files/file-1/open', '/api/files/movie/open', '/api/files/file-1/open'])
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  await waitFor(() => expect(document.activeElement).toBe(opener))
  expect(document.querySelector('iframe')).toBeNull()
})

it('shows album scope before enabling a link and warns until Drive confirms revocation', async () => {
  const folder = { ...item, id: 'album', name: 'Chuyến đi', mimeType: 'folder', isFolder: true }
  let shareToken: string | null = null
  let failed = 0
  let attempts = 0
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname === '/api/files') return Response.json({
      items: [{ ...folder, shareToken }], pagination: { total: 1, totalPages: 1 },
    })
    if (url.pathname === '/api/files/album/share') {
      if (init.method === 'POST') {
        const { enabled } = JSON.parse(String(init.body))
        shareToken = enabled ? 'abcdefghijklmnopqrstuv' : null
        if (!enabled) failed = ++attempts === 1 ? 1 : 0
      }
      return Response.json({
        shareToken, album: null, status: shareToken ? 'active' : 'private',
        total: 4, pending: failed, failed, succeeded: shareToken ? 4 : 0,
      })
    }
    return Response.json({ more: false, changedCount: 0, usage: '0' })
  })
  render(<Drive user={{ ...user, sharing: true }} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Tùy chọn Chuyến đi' }))
  fireEvent.click(screen.getByRole('button', { name: 'Quản lý chia sẻ' }))
  await screen.findByText(/Có 4 ảnh và video trực tiếp/)
  fireEvent.click(screen.getByRole('button', { name: 'Bật liên kết chỉ xem' }))
  await screen.findByDisplayValue(location.origin + '/s/abcdefghijklmnopqrstuv')
  fireEvent.click(screen.getByRole('button', { name: 'Tắt chia sẻ' }))
  await screen.findByText(/link Drive có thể vẫn truy cập được/)
  expect(screen.queryByLabelText('Liên kết')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(attempts).toBe(2)
})

it('filters by media type, trashes selected photos and undoes only the successful change', async () => {
  const second = { ...item, id: 'second', name: 'Hồ.jpg' }
  const movie = { ...item, id: 'movie', name: 'Biển.mp4', mimeType: 'video/mp4' }
  let trashed = false
  const requests: object[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname === '/api/files/batch') {
      const body = JSON.parse(String(init.body))
      requests.push(body)
      trashed = body.action === 'trash'
      return Response.json(trashed
        ? { succeeded: [item.id], failed: [{ id: second.id, message: 'Đã thay đổi.' }],
          undo: { token: 'receipt', shared: false } }
        : { succeeded: [item.id], failed: [] })
    }
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    const type = url.searchParams.get('type')
    const items = [item, second, movie].filter((file) =>
      !(trashed && file.id === item.id) && (!type || file.mimeType.startsWith(type + '/')))
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 },
      usage: '0', operationId: null, changedCount: 0, more: false })
  })
  render(<Drive user={user} />)
  fireEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
  await waitFor(() => expect(screen.queryByTitle(movie.name)).toBeNull())
  expect(screen.queryByRole('button', { name: 'Đổi vị trí tìm kiếm' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Lọc (1)' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
  await screen.findByTitle(movie.name)
  fireEvent.click(screen.getByRole('button', { name: 'Video' }))
  await screen.findByRole('button', { name: movie.name })
  expect(screen.queryByTitle(item.name)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Video', pressed: true }))
  await screen.findByTitle(item.name)
  expect(screen.getByRole('button', { name: 'Tất cả', pressed: true })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Ảnh' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn ' + item.name }))
  fireEvent.click(screen.getByRole('button', { name: 'Chọn cả trang' }))
  fireEvent.click(screen.getByRole('button', { name: 'Chuyển các mục đã chọn vào thùng rác' }))
  await screen.findByText(/Hồ.jpg — Đã thay đổi/)
  await waitFor(() => expect(screen.queryByTitle(item.name)).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }))
  await screen.findByTitle(item.name)
  expect(requests).toEqual([
    { action: 'trash', ids: [item.id, second.id] },
    { action: 'undo', token: 'receipt', allowShared: false },
  ])
})

it('keeps only failed cuts on the clipboard after resolving a destination conflict', async () => {
  const folder = { ...item, id: 'dest', name: 'Du lịch', mimeType: 'folder', isFolder: true }
  const other = { ...item, id: 'another', name: 'Mưa.jpg' }
  const moves: string[][] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'https://test.invalid')
    if (url.pathname === '/api/files/conflicts') return Response.json(moves.length ? [] : [
      { id: 'old', name: item.name, version: '2', replaceable: true },
    ])
    if (url.pathname === '/api/files/batch') {
      const { ids } = JSON.parse(String(init.body))
      moves.push(ids)
      return Response.json(moves.length === 1
        ? { succeeded: [item.id], failed: [{ id: other.id, message: 'Hãy thử lại.' }] }
        : { succeeded: ids, failed: [] })
    }
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    const items = url.searchParams.get('parentId') === 'dest' ? [] : [folder, item, other]
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 },
      usage: '0', operationId: null, changedCount: 0, more: false })
  })
  render(<Drive user={user} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn ' + item.name }))
  fireEvent.click(screen.getByTitle(other.name))
  fireEvent.click(screen.getByRole('button', { name: 'Di chuyển' }))
  fireEvent.click(screen.getByTitle(folder.name))
  await screen.findByText('Chưa có tệp nào')
  const pasteButton = screen.getByRole('button', { name: 'Dán vào đây' })
  const paste = () => {
    pasteButton.focus()
    fireEvent.click(pasteButton)
  }
  paste()
  fireEvent.click(await screen.findByRole('button', { name: 'Giữ cả hai' }))
  await screen.findByText('1 mục · Di chuyển')
  await waitFor(() => expect(document.activeElement).toBe(pasteButton))
  paste()
  await waitFor(() => expect(moves).toEqual([[item.id, other.id], [other.id]]))
  await waitFor(() => expect(screen.queryByText('Dán vào đây')).toBeNull())
})

it('opens the context menu in list view and continues a folder copy across batches', async () => {
  const folder = { ...item, id: 'album', name: 'Du lịch', isFolder: true, mimeType: 'folder' }
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const { pathname } = new URL(input, location.origin)
    if (pathname.endsWith('/conflicts')) return Response.json([])
    if (pathname.endsWith('/copy') || pathname === '/api/operations/continue') {
      const body = JSON.parse(String(init.body))
      calls.push(body.parentId ?? body.operationId)
      return Response.json({ operationId: 'copy-job', more: calls.length === 1 })
    }
    if (pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    const items = calls.length === 2 ? [folder, { ...folder, id: 'copy', name: 'Du lịch (1)' }] : [folder, item]
    return Response.json({ items, pagination: { total: 2, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<Drive user={user} />)
  fireEvent.click(screen.getByRole('button', { name: 'Cài đặt' }))
  fireEvent.click(screen.getByRole('button', { name: 'Danh sách' }))
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
  const row = await screen.findByTitle(folder.name)
  expect(row.textContent).toContain('Thư mục')
  expect(row.textContent).toContain('2026')
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByRole('button', { name: 'Sao chép' }))
  fireEvent.click(screen.getByRole('button', { name: 'Dán vào đây' }))
  await screen.findByTitle('Du lịch (1)')
  expect(calls).toEqual([user.root, 'copy-job'])
})

it('keeps trash visible after a stale confirmation and requires a new preview before cleanup', async () => {
  const confirmations: string[] = []
  let previews = 0
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, location.origin)
    if (url.pathname.endsWith('/trash/preview'))
      return Response.json({ count: 1, bytes: item.size, confirmation: String(++previews) })
    if (url.pathname.endsWith('/trash/empty')) {
      confirmations.push(JSON.parse(String(init.body)).confirmation)
      if (previews === 1) return Response.json({ message: 'Thùng rác đã thay đổi.' }, { status: 409 })
      return Response.json({ operationId: 'cleanup', more: false })
    }
    const items = url.searchParams.get('view') === 'trash' && confirmations.length < 2 ? [item] : []
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<Drive user={user} />)
  fireEvent.click(screen.getByRole('button', { name: 'Thùng rác' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Dọn sạch thùng rác' }))
  await screen.findByText(/Thùng rác đã thay đổi/)
  expect(screen.getByTitle(item.name)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Dọn sạch thùng rác' }))
  await screen.findByText('Chưa có tệp nào')
  expect(confirmations).toEqual(['1', '2'])
  expect(screen.queryByRole('button', { name: 'Hoàn tác' })).toBeNull()
})

it('lets an admin lock and remove a member while keeping the admin row protected', async () => {
  const member = { ...user, id: '2', status: 'active', driveAccessState: 'granted' }
  const admin = { ...member, id: '1', role: 'admin' as const, email: 'admin@example.invalid' }
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input === '/api/me') return Response.json(admin)
    if (input === '/api/admin/users') return Response.json([admin, member])
    if (input === '/api/admin/users/2') {
      member.status = init.method === 'DELETE' ? 'removed' : JSON.parse(String(init.body)).status
      return Response.json({ message: '' })
    }
    return Response.json({ items: [], pagination: { total: 0, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: 'Quản lý người dùng' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Khóa' }))
  await screen.findByText('Đã khóa')
  fireEvent.click(screen.getByRole('button', { name: 'Gỡ' }))
  await screen.findByText('Đã gỡ')
  expect(screen.queryByRole('button', { name: 'Gỡ' })).toBeNull()
  expect(screen.getByText('Hoạt động')).toBeTruthy()
})

it('ends the signed-in view on session expiry and clears local search history', async () => {
  let expired = false
  vi.stubGlobal('fetch', async (input: string) => {
    if (input === '/api/me') return Response.json(user)
    if (expired) return new Response(null, { status: 401 })
    if (input.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    return Response.json({ items: [item], pagination: { total: 1, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<App />)
  await screen.findByTitle(item.name)
  expect(screen.queryByText('Quản lý người dùng')).toBeNull()
  const input = screen.getByRole('combobox', { name: 'Tìm tệp hoặc thư mục' })
  fireEvent.change(input, { target: { value: 'Đà Lạt' } })
  fireEvent.click(screen.getByRole('button', { name: 'Tìm' }))
  expect(localStorage.getItem('ics.search')).toContain('Đà Lạt')
  expired = true
  fireEvent.click(screen.getByRole('button', { name: 'Đồng bộ' }))
  await screen.findByRole('link', { name: 'Đăng nhập bằng Google' })
  expect(screen.queryByTitle(item.name)).toBeNull()
  expect(localStorage.getItem('ics.search')).toBeNull()
})

it('requires confirmation for internal drops into a shared album and distinguishes external folders', async () => {
  const album = { ...item, id: 'dest', name: 'Hè', isFolder: true, mimeType: 'folder', autoShareNew: true }
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const moves: object[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    if (input.endsWith('/conflicts')) return Response.json([])
    if (input.endsWith('/batch')) {
      moves.push(JSON.parse(String(init.body)))
      return Response.json({ succeeded: [item.id], failed: [] })
    }
    const items = moves.length ? [album] : [album, item]
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<Drive user={{ ...user, sharing: true }} />)
  const target = await screen.findByTitle(album.name)
  fireEvent.drop(target, { dataTransfer: { types: ['Files'], items: [{ webkitGetAsEntry: () => ({ isDirectory: true }) }] } })
  await screen.findByText(/giữ cấu trúc thư mục/)
  const source = screen.getByTitle(item.name)
  const dataTransfer = { types: ['application/x-ics'], setData: vi.fn(), getData: () => item.id }
  function move() {
    fireEvent.dragStart(source, { dataTransfer })
    fireEvent.drop(target, { dataTransfer })
    fireEvent.dragEnd(source)
  }
  move()
  expect(confirm).toHaveBeenCalledOnce()
  expect(moves).toEqual([])
  move()
  await screen.findByText('Đã xử lý 1/1 mục.')
  await waitFor(() => expect(screen.queryByTitle(item.name)).toBeNull())
  expect(moves).toEqual([{ action: 'move', ids: [item.id], parentId: 'dest', allowShared: true, replacements: [] }])
})

it('restores a trashed photo to private storage and finds it again from recent files', async () => {
  let restored = false
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input, location.origin)
    if (url.pathname.endsWith('/thumb-link')) return new Response(null, { status: 204 })
    if (url.pathname.endsWith('/batch')) {
      const { action, ids } = JSON.parse(String(init.body))
      restored = action === 'restore' && ids.length === 1 && ids[0] === item.id
      return Response.json({ succeeded: ids, failed: [], restoredToRoot: ids })
    }
    const view = url.searchParams.get('view')
    const items = view === (restored ? 'recent' : 'trash') ? [item] : []
    return Response.json({ items, pagination: { total: items.length, totalPages: 1 }, usage: '0', operationId: null, changedCount: 0 })
  })
  render(<Drive user={user} />)
  fireEvent.click(screen.getByRole('button', { name: 'Thùng rác' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Tùy chọn ' + item.name }))
  fireEvent.click(screen.getByRole('button', { name: 'Khôi phục' }))
  await screen.findByText(/để tránh chia sẻ lại qua thư mục/)
  await screen.findByText('Chưa có tệp nào')
  fireEvent.click(screen.getAllByRole('button', { name: 'Gần đây' })[0])
  await screen.findByTitle(item.name)
  expect(screen.queryByText('Có link riêng')).toBeNull()
})
