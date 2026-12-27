import { useState, type DragEvent } from 'react'
import type { Item } from '../api/files'

export function useFileDrop(items: Item[], selected: Item[],
  move: (items: Item[], id: string, shared: boolean) => void,
  upload: (id: string, files: File[], shared: boolean) => void) {
  const [target, setTarget] = useState('')
  const [source, setSource] = useState('')
  const sources = selected.some((f) => f.id === source) ? selected : items.filter((f) => f.id === source)
  function drag(id: string) {
    return {
      draggable: true,
      onDragStart(e: DragEvent) {
        e.dataTransfer.setData('application/x-ics', id)
        e.dataTransfer.effectAllowed = 'move'
        setSource(id)
      },
      onDragEnd() { setTarget(''); setSource('') },
    }
  }
  function drop(id: string, shared = false) {
    const valid = (e: DragEvent) => e.dataTransfer.types.includes('Files') ||
      (source && !sources.some((f) => f.id === id) && e.dataTransfer.types.includes('application/x-ics'))
    return {
      'data-drop': target === id || undefined,
      onDragOver(e: DragEvent) {
        if (!valid(e)) return
        e.preventDefault()
        setTarget(id)
      },
      onDragLeave(e: DragEvent) {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setTarget('')
      },
      onDrop(e: DragEvent) {
        e.preventDefault()
        setTarget('')
        if (!valid(e)) return
        if (e.dataTransfer.types.includes('Files')) {
          const folder = Array.from(e.dataTransfer.items ?? []).some((item) => item.webkitGetAsEntry?.()?.isDirectory)
          upload(id, folder ? [] : Array.from(e.dataTransfer.files), shared)
        } else if (sources.length && e.dataTransfer.getData('application/x-ics') === source)
          move(sources, id, shared)
      },
    }
  }
  return { drag, drop }
}
