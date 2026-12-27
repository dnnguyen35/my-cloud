import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Dialog } from '@/components/ui/dialog'
import { useState } from 'react'
import { LayoutGrid, Image, Film, Folder, FileText, SlidersHorizontal, RotateCcw, Check } from 'lucide-react'
import { dateRange, flags, types, type Filters } from '../utils/search'

const quickTypes = [
  ['', LayoutGrid], ['image', Image], ['video', Film], ['folder', Folder], ['document', FileText],
] as const

export function QuickFilters({ filters, apply }: { filters: Filters; apply: (f: Filters) => void }) {
  return (
    <div role="group" aria-label="Lọc nhanh theo loại" className="mb-3 grid grid-cols-5 gap-1 py-1 sm:flex sm:gap-2">
      {quickTypes.map(([type, Icon]) => (
        <Button
          key={type}
          aria-pressed={(filters.type ?? '') === type}
          className="shrink-0 rounded-full border bg-white text-muted-foreground aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white max-sm:min-w-0 max-sm:flex-col max-sm:gap-1 max-sm:rounded-xl max-sm:px-0 max-sm:text-xs max-[360px]:text-[11px]"
          onClick={() => {
            const next = { ...filters }
            if (type && filters.type !== type) next.type = type
            else delete next.type
            apply(next)
          }}
        >
          <Icon className="size-4" />
          {types[type] ?? 'Tất cả'}
        </Button>
      ))}
    </div>
  )
}

export function Filter({
  current,
  apply,
  close,
}: {
  current: Filters
  apply: (f: Filters, reset?: boolean) => void
  close: () => void
}) {
  const [dates, setDates] = useState({ from: current.from ?? '', to: current.to ?? '' })
  const [invalidDates, setInvalidDates] = useState(false)
  return (
    <Dialog icon={SlidersHorizontal} title="Bộ lọc" close={close}
      className="flex flex-col overflow-hidden p-0 [&>header]:border-b [&>header]:mb-0 [&>header]:shrink-0 [&>header]:px-5 [&>header]:py-2">
      <form
        className="flex min-h-0 flex-auto flex-col"
        onSubmit={(e) => {
          e.preventDefault()
          const values = Object.fromEntries(
            Array.from(new FormData(e.currentTarget)).filter(([, value]) => value),
          ) as Filters
          if (values.from && values.to && values.from > values.to) return setInvalidDates(true)
          if (values.ext) {
            values.ext = values.ext.split(',').map((ext) => ext.trim().replace(/^\./, ''))
              .filter(Boolean).join(',')
            if (!values.ext) delete values.ext
          }
          apply(values)
        }}
      >
        <div className="grid min-h-0 grid-cols-1 overflow-y-auto overscroll-contain px-5 py-5 gap-4 min-[500px]:grid-cols-2 [&>label]:grid [&>label]:min-w-0 [&>label]:gap-1.5 [&>label]:text-sm [&>label]:font-semibold">
          <label>
            Vị trí
            <Select defaultValue={current.scope} name="scope">
              <option value="">Toàn bộ</option>
              <option value="current">Thư mục hiện tại</option>
            </Select>
          </label>
          <label>
            Loại tệp
            <Select defaultValue={current.type} name="type">
              <option value="">Tất cả</option>
              {Object.entries(types).map(([value, name]) => (
                <option key={value} value={value}>{name}</option>
              ))}
            </Select>
          </label>
          <label className="col-span-full">
            Đuôi tệp
            <Input maxLength={255} name="ext" placeholder="jpg, png, heic" defaultValue={current.ext} />
          </label>
          <div className="col-span-full border-t pt-4">
            <h3 className="mb-2 text-sm font-semibold">Ngày tạo</h3>
            <div className="grid grid-cols-2 gap-1.5 min-[500px]:grid-cols-4">
              {Object.entries({ 'Hôm nay': 1, '7 ngày qua': 7, '30 ngày qua': 30, 'Năm nay': 0 })
                .map(([label, days]) => {
                  const range = dateRange(days)
                  return (
                    <Button type="button" key={label}
                      aria-pressed={dates.from === range.from && dates.to === range.to}
                      className="border bg-background px-1 aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary"
                      onClick={() => {
                        setDates(dateRange(days))
                        setInvalidDates(false)
                      }}>{label}</Button>
                  )
                })}
            </div>
          </div>
          {(['from', 'to'] as const).map((name) => (
            <label key={name}>
              {name === 'from' ? 'Từ ngày' : 'Đến ngày'}
              <Input type="date" name={name} max="9999-12-30" value={dates[name]}
                aria-invalid={invalidDates}
                onChange={(e) => {
                  setDates({ ...dates, [name]: e.target.value })
                  setInvalidDates(false)
                }} />
            </label>
          ))}
          {invalidDates && (
            <p className="col-span-full text-destructive" role="alert">Ngày kết thúc phải từ ngày bắt đầu trở đi.</p>
          )}
          <div className="col-span-full grid gap-2 border-t pt-4 min-[500px]:grid-cols-3">
            {Object.entries(flags).map(([key, label]) => (
              <label key={key} className="flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-2 text-sm font-medium hover:bg-background has-checked:border-primary has-checked:bg-accent has-checked:text-primary">
                <input className="size-4 accent-primary" type="checkbox" name={key} value="true"
                  defaultChecked={!!current[key]} />
                {label}
              </label>
            ))}
          </div>
        </div>
        <footer className="mt-0 shrink-0 justify-between border-t bg-white px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <Button type="button" onClick={() => apply({}, true)}>
            <RotateCcw /> Reset
          </Button>
          <Button variant="default" className="px-5"><Check /> Áp dụng</Button>
        </footer>
      </form>
    </Dialog>
  )
}
