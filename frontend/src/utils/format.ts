export function bytes(value: string | number) {
  const n = Number(value)
  const i = Math.min(4, Math.max(0, Math.floor(Math.log(n || 1) / Math.log(1000))))
  return (
    (n / 1000 ** i).toLocaleString('vi', { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KB', 'MB', 'GB', 'TB'][i]
  )
}
