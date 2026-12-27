import { CircleHelp } from 'lucide-react'
import { Dialog } from './ui/dialog'

const guides = [
  ['Tải lên và tiếp tục',
    'Nhấn Thêm mới, chọn Tải tệp lên rồi chọn tệp trên thiết bị.',
    'Mở bảng Tải lên để tạm dừng hoặc tiếp tục.',
    'Nếu được hỏi sau khi mở lại trang, hãy chọn lại đúng tệp gốc.'],
  ['Tìm tệp',
    'Nhập tên có dấu hoặc không dấu rồi nhấn Tìm.',
    'Chọn Ảnh, Video, Thư mục hoặc Tài liệu. Nhấn Tất cả để bỏ điều kiện loại tệp.',
    'Nhấn Lọc để chọn thư mục hiện tại, loại tệp, ngày tạo hoặc đuôi tệp.'],
  ['Chọn và di chuyển nhiều mục',
    'Nhấn giữ một mục trên điện thoại hoặc đánh dấu ô chọn trên máy tính. Chạm các mục khác để chọn thêm.',
    'Chọn Di chuyển hoặc Sao chép, mở thư mục đích rồi nhấn Dán vào đây.',
    'Trên máy tính, dùng Ctrl hoặc ⌘ cùng X, C, V để cắt, sao chép, dán. Nhấn Escape để hủy.'],
  ['Chia sẻ và thu hồi',
    'Nếu được bật, mở nút ba chấm, chọn Quản lý chia sẻ rồi bật liên kết chỉ xem.',
    'Chọn Sao chép liên kết. Thư mục sẽ tự chia sẻ ảnh và video thêm trực tiếp sau này.',
    'Chọn Tắt chia sẻ để thu hồi. Đổi liên kết ứng dụng vẫn có thể để lại quyền truy cập qua Drive.'],
  ['Khôi phục từ thùng rác',
    'Mở Thùng rác trong Menu trên điện thoại hoặc thanh bên trên máy tính.',
    'Chọn mục rồi nhấn Khôi phục. Ảnh và video từ thư mục đang tự chia sẻ được đưa về Tệp của tôi để giữ riêng tư.',
    'Sau khi di chuyển hoặc đưa vào thùng rác, bạn có 10 giây để hoàn tác. Xóa vĩnh viễn không thể hoàn tác.'],
]
export default function QuickHelp({ close }: { close: () => void }) {
  return (
    <Dialog icon={CircleHelp} title="Hướng dẫn nhanh" close={close}>
      <div className="divide-y">
        {guides.map(([title, ...steps]) => (
          <details key={title} name="guide">
            <summary className="min-h-11 cursor-pointer py-3 font-medium marker:text-primary">{title}</summary>
            <ol className="mb-4 list-decimal space-y-2 pl-6 text-sm leading-relaxed text-muted-foreground">
              {steps.map((text) => <li key={text}>{text}</li>)}
            </ol>
          </details>
        ))}
      </div>
    </Dialog>
  )
}
