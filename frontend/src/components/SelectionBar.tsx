import { useState } from 'react'
import { Copy, FolderInput, RotateCcw, Star, Trash2, X } from 'lucide-react'
import type { useFileActions } from '../hooks/useFileActions'
import { Button } from './ui/button'

export function SelectionBar({ actions, trash, ids, owner }: {
  owner: string
  actions: ReturnType<typeof useFileActions>
  trash: boolean
  ids: string[]
}) {
  const { selected, check, change, stage, working } = actions
  const hintKey = 'ics.selection.' + owner
  const [hint, setHint] = useState(() => {
    try { return !localStorage.getItem(hintKey) } catch { return false }
  })
  const starred = selected.every((f) => f.starred)
  return (
    <fieldset disabled={working} className="sticky top-1 z-10 mb-3 flex min-w-0 flex-wrap items-center gap-1 rounded-2xl border bg-white p-1.5 shadow-md">
      <Button aria-label="Bỏ chọn" onClick={() => check([])}><X /></Button>
      <strong className="text-sm" role="status">{selected.length} đã chọn</strong>
      <Button className="ml-auto text-primary min-[1100px]:ml-2" onClick={() => check(ids.length === selected.length ? [] : ids)}>
        {ids.length === selected.length ? 'Bỏ chọn hết' : 'Chọn cả trang'}
      </Button>
      <div className="flex w-full gap-1 border-t pt-1 min-[1100px]:ml-auto min-[1100px]:w-auto min-[1100px]:border-0 min-[1100px]:pt-0 max-sm:[&>button]:flex-1 max-sm:[&>button]:flex-col max-sm:[&>button]:gap-1 max-sm:[&>button]:px-0 max-sm:[&>button]:text-xs max-[360px]:[&>button]:text-[11px]">
        {trash ? (
          <>
            <Button onClick={() => change('restore')}><RotateCcw /> Khôi phục</Button>
            <Button variant="destructive" onClick={() => change('delete_permanent')}><Trash2 /> Xóa vĩnh viễn</Button>
          </>
        ) : (
          <>
            <Button onClick={() => stage(selected, false)}><FolderInput /> Di chuyển</Button>
            <Button onClick={() => stage(selected, true)}><Copy /> Sao chép</Button>
            <Button onClick={() => change(starred ? 'unstar' : 'star')}>
              <Star /> {starred ? 'Bỏ gắn sao' : 'Gắn sao'}
            </Button>
            <Button aria-label="Chuyển các mục đã chọn vào thùng rác" variant="destructive" onClick={() => change('trash')}><Trash2 /> Thùng rác</Button>
          </>
        )}
      </div>
      {hint && (
        <div className="flex w-full items-center text-xs text-muted-foreground">
          <span className="md:hidden">Nhấn giữ một mục rồi chạm các mục khác để chọn thêm.</span>
          <span className="hidden md:block">Đánh dấu ô cạnh tên tệp để chọn nhiều mục.</span>
          <Button className="ml-auto shrink-0 text-primary" onClick={() => {
            setHint(false)
            try { localStorage.setItem(hintKey, '1') } catch { /* Storage is optional. */ }
          }}>Đã hiểu</Button>
        </div>
      )}
    </fieldset>
  )
}
