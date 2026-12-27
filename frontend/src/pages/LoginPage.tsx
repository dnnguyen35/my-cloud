import { Brand } from '../components/Brand'
import { Button } from '@/components/ui/button'
import { Cloud, ShieldCheck, ArrowRight } from 'lucide-react'
import { base } from '../api/base'

export default function LoginPage() {
  return (
    <main className="center bg-[radial-gradient(ellipse_at_50%_25%,#d9eaff,transparent_66%)]">
      <section className="w-full max-w-[438px] rounded-[28px] border border-white bg-white p-[clamp(22px,5vw,44px)] shadow-[0_16px_55px_#25477814] [&_p]:mt-3 [&_p]:mb-6">
        <Brand />
        <div className="art" aria-hidden>
          <i />
          <i />
          <i />
          <Cloud size={68} />
        </div>
        <h1>Kho tệp của bạn</h1>
        <p>Đăng nhập để xem ảnh, video và tài liệu trong kho dùng chung.</p>
        {location.search.includes('login=denied') && (
          <p role="alert">Tài khoản này chưa được cấp quyền. Hãy đổi tài khoản hoặc liên hệ quản trị viên.</p>
        )}
        <Button asChild variant="default" className="min-h-13 w-full">
          <a href={base + '/api/auth/google'}>
            Đăng nhập bằng Google <ArrowRight size={19} />
          </a>
        </Button>
        <small className="mt-5 flex items-center justify-center gap-1.5">
          <ShieldCheck size={16} /> Chỉ dành cho tài khoản được cấp quyền
        </small>
      </section>
    </main>
  )
}
