import { LockKeyhole, LockKeyholeOpen, ShieldCheck, UserPlus, UserMinus, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { api, message } from '../api/client'
import { Dialog } from '@/components/ui/dialog'
const people = z.array(
  z.object({
    id: z.string(),
    email: z.string(),
    role: z.string(),
    status: z.string(),
    driveAccessState: z.string(),
  }),
)
export default function Admin({ close }: { close: () => void }) {
  const [users, setUsers] = useState<z.infer<typeof people>>(),
    [notice, setNotice] = useState(''),
    [saving, setSaving] = useState(false)
  const read = () =>
    api('/admin/users', people)
      .then(setUsers)
      .catch((e) => setNotice(message(e)))
  useEffect(() => {
    void read()
  }, [])
  async function change(body: object, id?: string, remove = false) {
    setSaving(true)
    try {
      const result = await api(
        '/admin/users' + (id ? '/' + id : ''),
        z.object({ message: z.string() }),
        body,
        id ? (remove ? 'DELETE' : 'PATCH') : 'POST',
      )
      setNotice(result.message || (remove ? 'Đã gỡ thành viên.' : id ? 'Đã cập nhật quyền.' : 'Đã thêm thành viên.'))
    } catch (e) {
      setNotice(message(e))
    } finally {
      await read()
      setSaving(false)
    }
  }
  return (
    <Dialog icon={UserPlus} title="Quản lý người dùng" close={close} className="w-[min(94vw,760px)] p-4 sm:p-6">
      <div className="mb-5 flex gap-2.5 rounded-xl bg-blue-50 p-3 text-sm leading-relaxed text-blue-950">
        <Info className="mt-0.5 text-primary" />
        <span>Thành viên được quản lý toàn bộ kho, gồm chia sẻ công khai và xóa vĩnh viễn.
          Chỉ thêm người đáng tin cậy. Họ có thể truy cập trực tiếp, xem cộng tác viên và có thể chia sẻ lại trên Drive.</span>
      </div>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault()
          void change({ email: new FormData(e.currentTarget).get('email') })
        }}
      >
        <label className="grid min-w-0 flex-1 gap-2 text-sm font-semibold">
          Email Google
          <Input type="email" placeholder="Nhập email của thành viên" name="email" required />
        </label>
        <Button variant="default" className="shrink-0" disabled={saving}>
          <UserPlus /> Thêm
        </Button>
      </form>
      {notice && <div className="mt-3 text-sm text-muted-foreground" role="status">{notice}</div>}
      <div className="mt-6 mb-2 flex items-center gap-2 text-sm font-semibold">
        Tài khoản
        <span className="rounded-full bg-accent px-2 text-primary">{users?.length}</span>
      </div>
      {!users && !notice && <p role="status">Đang tải danh sách…</p>}
      <ul className="divide-y overflow-hidden rounded-2xl border" aria-busy={saving}>
        {users?.map((u) => {
          const admin = u.role === 'admin'
          const removed = u.status === 'removed'
          const active = u.status === 'active'
          return (
            <li key={u.id} className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-accent font-semibold text-primary">
                  {admin ? <ShieldCheck /> : u.email[0]?.toUpperCase()}
                </span>
                <div className="min-w-0 text-sm">
                  <div className="truncate font-semibold" title={u.email}>{u.email}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {admin ? 'Quản trị viên' : 'Thành viên'}
                    <span className={removed ? 'user-state bg-slate-100 text-slate-600'
                      : active ? 'user-state bg-emerald-50 text-emerald-800'
                      : 'user-state bg-amber-50 text-amber-900'}>
                      {removed ? 'Đã gỡ' : active ? 'Hoạt động' : 'Đã khóa'}
                    </span>
                  </div>
                  {u.driveAccessState === 'review' && <p className="mt-1" role="alert">Cần kiểm tra quyền trên Drive.</p>}
                </div>
              </div>
              {u.role === 'member' && removed && u.driveAccessState === 'review' && (
                <Button disabled={saving} onClick={() => {
                  if (confirm('Kiểm tra và thử thu hồi lại quyền do ứng dụng đã cấp?')) void change({}, u.id, true)
                }}>Thử thu hồi lại</Button>
              )}
              {u.role === 'member' && !removed && (
                <div role="group" aria-label={u.email} className="flex shrink-0 gap-2 max-sm:[&>button]:flex-1">
                  <Button
                    className="border sm:min-w-29"
                    disabled={saving}
                    onClick={() => change({ status: active ? 'blocked' : 'active' }, u.id)}
                  >
                    {active ? <LockKeyhole /> : <LockKeyholeOpen />}
                    {active ? 'Khóa' : 'Mở khóa'}
                  </Button>
                  <Button
                    disabled={saving}
                    variant="destructive"
                    onClick={() => {
                      if (confirm('Gỡ ' + u.email + ' khỏi kho?')) void change({}, u.id, true)
                    }}
                  >
                    <UserMinus /> Gỡ
                  </Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
