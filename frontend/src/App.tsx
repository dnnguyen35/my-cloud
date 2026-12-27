import { lazy, Suspense } from 'react'
import { useSession } from './hooks/useSession'
import { RetryPanel } from './components/RetryPanel'
import { LoaderCircle } from 'lucide-react'
import LoginPage from './pages/LoginPage'

const PublicSharePage = lazy(() => import('./pages/PublicSharePage'))
const DrivePage = lazy(() => import('./pages/DrivePage'))

export function App() {
  const guest = location.pathname.startsWith('/s/')
  const { user, error, slow, retry } = useSession(guest)
  if (guest)
    return (
      <Suspense fallback="Đang tải…">
        <PublicSharePage />
      </Suspense>
    )
  if (error) return <RetryPanel fullPage title="Chưa thể kết nối với My Cloud" detail={error} retry={retry} />
  if (user === undefined) return <main className="center"><p role="status" className="flex items-center gap-2">
    <LoaderCircle className="text-primary motion-safe:animate-spin" />
    {slow ? 'Máy chủ phản hồi chậm, đang kết nối…' : 'Đang kết nối…'}
  </p></main>
  if (user)
    return (
      <Suspense fallback={<main className="center">Đang mở kho…</main>}>
        <DrivePage key={user.id + ':' + user.root} user={user} />
      </Suspense>
    )
  return <LoginPage />
}
