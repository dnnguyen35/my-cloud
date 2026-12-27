import { CloudOff, RefreshCw, WifiOff } from 'lucide-react'
import { Brand } from './Brand'
import { Button } from './ui/button'

type Props = {
  title: string
  detail: string
  retry: () => void
  fullPage?: boolean
}

export function RetryPanel({ title, detail, retry, fullPage }: Props) {
  const offline = !navigator.onLine
  const Icon = offline ? WifiOff : CloudOff
  const panel = (
    <section className="mx-auto grid w-full max-w-md justify-items-center gap-4 rounded-3xl border bg-white px-5 py-8 text-center shadow-sm sm:px-9">
      {fullPage && <Brand />}
      <span className="mt-1 grid size-16 place-items-center rounded-full bg-accent text-primary">
        <Icon className="size-8" aria-hidden="true" />
      </span>
      <div role="alert">
        <h2 className="text-xl font-bold text-foreground">{offline ? 'Bạn đang ngoại tuyến' : title}</h2>
        <p className="mt-2 text-sm leading-6 wrap-anywhere">
          {offline ? 'Hãy kết nối lại Wi-Fi hoặc dữ liệu di động rồi thử lại.' : detail}
        </p>
      </div>
      <Button variant="default" className="mt-1 min-w-40" onClick={retry}>
        <RefreshCw aria-hidden="true" /> Thử lại
      </Button>
    </section>
  )
  return fullPage
    ? <main className="center bg-[radial-gradient(ellipse_at_50%_25%,#d9eaff,transparent_66%)]">{panel}</main>
    : panel
}
