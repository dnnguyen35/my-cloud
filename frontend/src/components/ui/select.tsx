import type { ComponentProps } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'

export function Select({ icon: Icon, hidden, ...props }: ComponentProps<'select'> & { icon?: LucideIcon }) {
  return (
    <span className="select-field" hidden={hidden}>
      {Icon && <Icon aria-hidden="true" />}
      <select {...props} />
      <ChevronDown aria-hidden="true" />
    </span>
  )
}
