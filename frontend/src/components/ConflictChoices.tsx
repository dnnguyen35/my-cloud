import type { Job } from '../services/uploadStore'
import { bytes } from '../utils/format'
import { Button } from './ui/button'

export function ConflictChoices({ matches, choose }: {
  matches: Job['conflicts']
  choose: (choice: Job['choice']) => void
}) {
  return (
    <div className="flex flex-wrap gap-1">
      <Button variant="default" onClick={() => choose('keep')}>Giữ cả hai</Button>
      <Button onClick={() => choose(undefined)}>Bỏ qua</Button>
      {matches?.filter((file) => file.replaceable).map((file) => (
        <Button key={file.id} className="w-full justify-start" onClick={() => {
          if (confirm('Đưa bản cũ vào thùng rác sau khi xác minh bản mới? Liên kết riêng sẽ không được chuyển.'))
            choose({ id: file.id, version: file.version })
        }}>
          Thay bản {file.size && bytes(file.size)} {file.modifiedTime && new Date(file.modifiedTime).toLocaleString('vi')} · {file.id.slice(-6)}
        </Button>
      ))}
    </div>
  )
}
