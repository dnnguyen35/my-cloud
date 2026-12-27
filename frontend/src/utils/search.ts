export type Filters = Record<string, string>

export function searchParams(filters: Filters) {
  const { from, to, ...params } = filters
  if (from) params.createdFrom = new Date(from + 'T00:00:00').toISOString()
  if (to) {
    const end = new Date(to + 'T00:00:00')
    end.setDate(end.getDate() + 1)
    params.createdBefore = end.toISOString()
  }
  return params
}

export function dateRange(days: number) {
  const today = new Date()
  const start = new Date(today)
  if (days) start.setDate(today.getDate() - days + 1)
  else start.setMonth(0, 1)
  const local = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 10)
  return { from: local(start), to: local(today) }
}

export const flags = {
  starred: 'Đã gắn sao',
  shared: 'Đang chia sẻ',
  duplicates: 'Tệp nghi trùng',
}
export const types: Filters = {
  folder: 'Thư mục',
  image: 'Ảnh',
  video: 'Video',
  document: 'Tài liệu',
}
