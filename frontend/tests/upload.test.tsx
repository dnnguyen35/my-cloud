import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import Drive from '../src/pages/DrivePage'

const store = vi.hoisted(() => new Map<string, unknown>())
vi.mock('idb-keyval', () => ({
  keys: async () => [...store.keys()],
  get: async (key: string) => structuredClone(store.get(key)),
  getMany: async (keys: string[]) => keys.map((key) => structuredClone(store.get(key))),
  set: async (key: string, value: unknown) => store.set(key, structuredClone(value)),
  setMany: async (entries: [string, unknown][]) => {
    for (const [key, value] of entries) store.set(key, structuredClone(value))
  },
  update: async (key: string, update: (value: unknown) => unknown) =>
    store.set(key, update(store.get(key))),
  del: async (key: string) => store.delete(key),
}))

const user = {
  id: 'member', root: 'storage', role: 'member' as const, csrf: 'test',
  email: 'member@example.invalid', sharing: false,
}
const session = {
  target: 'new-file', receipt: 'example', expires: Date.now() + 600000,
  sessionUri: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=example',
}
const file = new File(['abcdef'], 'photo.jpg', { type: 'image/jpeg', lastModified: 123 })
afterEach(() => {
  cleanup()
  store.clear()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mount(upload: (path: string, init: RequestInit) => Promise<Response>, selected?: File) {
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input.startsWith('/api/uploads/') || init.method === 'PUT') return upload(input, init)
    return Response.json({
      items: [], pagination: { total: 0, totalPages: 1 }, more: false, changedCount: 0, usage: '0',
    })
  })
  const view = render(<Drive user={user} />)
  if (selected) fireEvent.change(view.container.querySelector('input[type=file]:not([webkitdirectory])')!, {
    target: { files: [selected] },
  })
  return view
}

it('resumes a paused upload after reload using the byte range confirmed by Drive', async () => {
  const ranges: string[] = []
  const requests: string[] = []
  const respond = async (path: string, init: RequestInit) => {
    if (init.method === 'PUT') {
      expect(init.credentials).toBe('omit')
      ranges.push(new Headers(init.headers).get('Content-Range')!)
      if (ranges.length === 1) return new Promise<Response>((_, reject) =>
        init.signal?.addEventListener('abort', () => reject(new Error('paused'))))
      return Response.json({ id: session.target })
    }
    requests.push(path)
    if (path.endsWith('/init')) return Response.json(session)
    if (path.endsWith('/status')) return Response.json({ offset: 3 })
    return Response.json({ id: session.target })
  }
  const view = mount(respond, file)
  await waitFor(() => expect(ranges).toHaveLength(1))
  fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
  await screen.findByRole('button', { name: 'Tiếp tục' })
  view.unmount()
  mount(respond)
  const input = await screen.findByLabelText(/Chọn lại tệp gốc/)
  fireEvent.change(input, { target: { files: [new File(['bad'], file.name)] } })
  await screen.findByText(/không khớp/)
  fireEvent.change(input, { target: { files: [file] } })
  await screen.findByText(/Đã xử lý 1\/1/)
  expect(ranges).toEqual(['bytes 0-5/6', 'bytes 3-5/6'])
  expect(requests).toEqual(['/api/uploads/init', '/api/uploads/status', '/api/uploads/complete'])
  expect(store.size).toBe(0)
})

it('keeps a completed file when cancellation overlaps the last PUT', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  let cancelling = false
  mount(async (path, init) => {
    if (path.endsWith('/init')) return Response.json(session)
    if (init.method === 'PUT') return new Promise<Response>((_, reject) =>
      init.signal?.addEventListener('abort', () => reject(new Error('cancel'))))
    if (path.endsWith('/status')) return Response.json({ driveFileId: session.target })
    cancelling = JSON.parse(String(init.body)).cancelling
    return Response.json({ id: session.target })
  }, file)
  await screen.findByText(/Đang tải 0%/)
  fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
  await screen.findByText(/Drive đã nhận tệp/)
  expect(cancelling).toBe(true)
  expect(store.size).toBe(0)
})

it('keeps both names and finalizes an empty file without sending any chunks', async () => {
  const choices: string[] = []
  mount(async (path, init) => {
    if (path.endsWith('/init')) {
      const body = JSON.parse(String(init.body))
      if (!body.choice) return Response.json({ conflicts: [{ id: 'old', version: '1', replaceable: false }] })
      choices.push(body.choice)
      return Response.json({ ...session, sessionUri: null })
    }
    expect(path).toBe('/api/uploads/complete')
    expect(JSON.parse(String(init.body)).driveFileId).toBe(session.target)
    return Response.json({ id: session.target })
  }, new File([], 'empty.txt'))
  fireEvent.click(await screen.findByRole('button', { name: 'Giữ cả hai' }))
  await screen.findByText(/Đã xử lý 1\/1/)
  expect(choices).toEqual(['keep'])
  expect(store.size).toBe(0)
})

it('renews an expired session once and recovers a missing final response without another PUT', async () => {
  const calls: string[] = []
  const replacement = { ...session, receipt: 'renewed', sessionUri: session.sessionUri + '2' }
  mount(async (path, init) => {
    if (path.endsWith('/init')) return Response.json(session)
    if (init.method === 'PUT') {
      calls.push('PUT')
      if (path === session.sessionUri) return new Response(null, { status: 410 })
      expect(path).toBe(replacement.sessionUri)
      return new Response(null, { status: 308 })
    }
    const body = JSON.parse(String(init.body))
    if (path.endsWith('/status')) {
      calls.push('status')
      if (body.renew) return Response.json({ session: replacement })
      return Response.json({ driveFileId: session.target })
    }
    calls.push('complete')
    expect(body.receipt).toBe(replacement.receipt)
    return Response.json({ id: session.target })
  }, file)
  await screen.findByText(/Đã xử lý 1\/1/)
  expect(calls).toEqual(['PUT', 'status', 'PUT', 'status', 'complete'])
  expect(store.size).toBe(0)
})

it('validates folder paths before writes and pauses both branches without starting a third upload', async () => {
  const folders: string[] = []
  const parents: string[] = []
  let aborted = 0
  let resume = false
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    if (input === '/api/folders') {
      const { parentId, name } = JSON.parse(String(init.body))
      folders.push(parentId + '/' + name)
      return Response.json({ id: name })
    }
    if (input.endsWith('/init')) {
      const { parentId } = JSON.parse(String(init.body))
      parents.push(parentId)
      return Response.json({ ...session, target: parentId, sessionUri: session.sessionUri + parentId })
    }
    if (input.endsWith('/status')) return Response.json({ offset: 0 })
    if (init.method === 'PUT') {
      if (resume) return Response.json({ id: input.slice(-1) })
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => {
        aborted++
        reject(new Error('stopped'))
      }))
    }
    if (input.endsWith('/complete')) return Response.json({ id: JSON.parse(String(init.body)).driveFileId })
    return Response.json({ items: [], pagination: { total: 0, totalPages: 1 }, changedCount: 0, usage: '0' })
  })
  const view = render(<Drive user={user} />)
  const select = (...branches: string[]) => {
    const files = branches.map((branch) => Object.defineProperty(new File(['a'], 'same.jpg'), 'webkitRelativePath',
      { value: 'album/' + branch + '/same.jpg' }))
    fireEvent.change(view.container.querySelector('input[webkitdirectory]')!, { target: { files } })
  }
  select('A', '..')
  await screen.findByText(/Đường dẫn thư mục không hợp lệ/)
  expect(folders).toEqual([])
  select('A', 'B', 'C')
  await waitFor(() => expect(screen.getAllByText(/Đang tải 0%/)).toHaveLength(2))
  fireEvent.click(screen.getByRole('button', { name: 'Dừng tất cả' }))
  await screen.findByText(/Đã dừng 0\/3/)
  expect(aborted).toBe(2)
  expect(parents).toEqual(['A', 'B'])
  expect(folders).toEqual(['storage/album', 'album/A', 'album/B', 'album/C'])
  resume = true
  fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục tất cả' }))
  await screen.findByText(/Đã xử lý 3\/3/)
  expect(parents).toEqual(['A', 'B', 'C'])
  expect(store.size).toBe(0)
})
