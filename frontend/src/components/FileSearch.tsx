import { useEffect, useRef, useState } from 'react'
import { Clock, FileText, Folder, Search, SlidersHorizontal, X } from 'lucide-react'
import { api } from '../api/client'
import { listing, type Item } from '../api/files'
import { fileQuery, type FileQuery } from '../hooks/useFiles'
import { normalizeTerm, readHistory, saveHistory } from '../utils/searchHistory'
import { Filter } from './Filter'
import { Button } from './ui/button'
import { Input } from './ui/input'

type Props = {
  owner: string
  query: FileQuery
  onSearch: (term: string) => void
  onOpen: (item: Item) => void
  onFilter: (filters: FileQuery['filters']) => void
}

function useSuggestions(query: string) {
  const [result, setResult] = useState<{ query: string; items: Item[] }>()
  useEffect(() => {
    setResult(undefined)
    if (!query) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { items } = await api('/files?' + query + '&limit=8', listing, undefined, 'GET', controller.signal)
        if (!controller.signal.aborted) setResult({ query, items })
      } catch {
        // A failed suggestion must not prevent an explicit search.
      }
    }, 350)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])
  return query && result?.query === query ? result.items : []
}

export function FileSearch({ owner, query, onSearch, onOpen, onFilter }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(query.q)
  const [filterOpen, setFilterOpen] = useState(false)
  const [focused, setFocused] = useState(false)
  const [composing, setComposing] = useState(false)
  const [index, setIndex] = useState(-1)
  const [history, setHistory] = useState(() => readHistory(owner))
  const term = text.trim()
  const suggest = focused && !composing && Array.from(term).length >= 2 && term !== query.q
  const items = useSuggestions(suggest ? fileQuery({ ...query, q: term, page: 1 }) : '')
  const options = term ? items : history.terms
  const expanded = focused && !composing && (!term || items.length > 0)
  const filters = Object.keys(query.filters).length

  function update(terms: string[], enabled = history.enabled) {
    setIndex(-1)
    setHistory({ terms, enabled })
    saveHistory(owner, enabled, terms)
  }
  function close() {
    setFocused(false)
    setIndex(-1)
  }
  function submit(value: string) {
    close()
    setText(value)
    if (value && history.enabled) {
      const key = normalizeTerm(value)
      update([value, ...history.terms.filter((t) => normalizeTerm(t) !== key)].slice(0, 10))
    }
    onSearch(value)
  }
  function choose(option: Item | string) {
    if (typeof option === 'string') return submit(option)
    if (query.view === 'trash') return submit(option.name)
    close()
    onOpen(option)
  }

  return (
    <>
      <form
        className="relative my-3 flex items-center rounded-2xl border bg-white p-1 text-muted-foreground shadow-xs md:my-6 md:gap-2 md:py-1.5 md:pr-2 md:pl-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (!composing) submit(term)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) close()
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && focused && !composing) {
            e.stopPropagation()
            input.current?.focus()
            close()
          }
        }}
      >
        <Search className="hidden md:block" />
        <Input
          ref={input}
          className="flex-1 border-0 px-2"
          role="combobox"
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? 'file-options' : undefined}
          aria-activedescendant={expanded && options[index] ? 'match-' + index : undefined}
          aria-label="Tìm tệp hoặc thư mục"
          placeholder="Tìm tệp hoặc thư mục"
          maxLength={255}
          value={text}
          onFocus={() => setFocused(true)}
          onClick={() => setFocused(true)}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onChange={(e) => {
            setText(e.target.value)
            setIndex(-1)
            setFocused(true)
            if (!e.target.value && query.q) onSearch('')
          }}
          onKeyDown={(e) => {
            if (composing || e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              setFocused(true)
              if (!options.length) return
              e.preventDefault()
              const next = e.key === 'ArrowDown' ? (index + 1) % options.length
                : index <= 0 ? options.length - 1 : index - 1
              setIndex(next)
              document.getElementById('match-' + next)?.scrollIntoView?.({ block: 'nearest' })
            } else if (e.key === 'Enter' && expanded && options[index]) {
              e.preventDefault()
              choose(options[index])
            }
          }}
        />
        {text && (
          <Button type="button" aria-label="Xóa từ khóa" onClick={() => {
            submit('')
            input.current?.focus()
          }}><X size={16} /></Button>
        )}
        <Button type="submit">Tìm</Button>
        <Button type="button" onClick={() => {
          close()
          setFilterOpen(true)
        }}>
          <SlidersHorizontal />
          Lọc{filters ? ' (' + filters + ')' : ''}
        </Button>
        {expanded && (
          <div
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-[45dvh] overflow-auto rounded-2xl border bg-white p-1 text-foreground shadow-lg"
            onMouseDown={(e) => e.preventDefault()}
          >
            <div role="listbox" id="file-options" aria-label={term ? 'Gợi ý' : 'Tìm kiếm gần đây'}>
              {options.map((option, i) => {
                const recent = typeof option === 'string'
                const label = recent ? option : option.name
                const Icon = recent ? Clock : option.isFolder ? Folder : FileText
                return (
                  <div key={recent ? option : option.id} className="flex">
                    <Button
                      type="button" role="option" id={'match-' + i} tabIndex={-1}
                      aria-selected={index === i}
                      className="min-w-0 flex-1 justify-start aria-selected:bg-accent"
                      onClick={() => choose(option)}
                    >
                      <Icon size={17} />
                      <span className="min-w-0 truncate text-left" title={label}>
                        {label}
                        {!recent && option.path && (
                          <small className="block truncate text-muted-foreground" title={option.path}>{option.path}</small>
                        )}
                      </span>
                    </Button>
                    {recent && (
                      <Button type="button" aria-label={'Xóa ' + label}
                        onClick={() => update(history.terms.filter((t) => t !== label))}>
                        <X size={16} />
                      </Button>
                    )}
                  </div>
                )
              })}
            </div>
            {!term && (
              <div className="flex flex-wrap items-center justify-between px-2 text-sm">
                <label className="flex min-h-11 items-center gap-2">
                  <input type="checkbox" checked={history.enabled} onChange={(e) => update([], e.target.checked)} />
                  Lưu lịch sử tìm kiếm
                </label>
                {!!history.terms.length && <Button type="button" onClick={() => update([])}>Xóa hết</Button>}
              </div>
            )}
          </div>
        )}
      </form>
      {filterOpen && (
        <Filter
          current={query.filters}
          close={() => setFilterOpen(false)}
          apply={(values, reset) => {
            if (!reset && term !== query.q) submit(term)
            if (reset) setText(query.q)
            onFilter(values)
            setFilterOpen(false)
          }}
        />
      )}
    </>
  )
}
