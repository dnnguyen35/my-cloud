import { useRef, type ReactNode } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X, type LucideIcon } from 'lucide-react'
import { cn } from '@/utils/cn'
import { Button } from './button'

type DialogProps = {
  className?: string
  icon?: LucideIcon
  title: string
  children: ReactNode
  close: () => void
}

export function Dialog({ className, title, icon: Icon, children, close }: DialogProps) {
  const opener = useRef<HTMLElement | null>(null)
  return (
    <DialogPrimitive.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[#13294b]/40 backdrop-blur-[3px]" />
        <DialogPrimitive.Content
          data-slot="dialog-content"
          onOpenAutoFocus={() => {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (document.activeElement === document.body) opener.current?.focus()
          }}
          aria-describedby={undefined}
          className={cn("fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[min(92vw,460px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-white p-5 shadow-[0_24px_80px_-16px_#102d5966] outline-none [&>button]:w-full [&>button:not(.bg-primary)]:justify-start [&>p]:mb-4", className)}
        >
          <header className="mb-5">
            <DialogPrimitive.Title className="flex min-w-0 items-center gap-3 text-xl font-bold tracking-tight">
              {Icon && <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-accent text-primary">
                <Icon aria-hidden="true" />
              </span>}
              <span className="min-w-0 truncate" title={title}>{title}</span>
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button aria-label="Đóng" className="shrink-0 rounded-full bg-background text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0">
                <X />
              </Button>
            </DialogPrimitive.Close>
          </header>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
