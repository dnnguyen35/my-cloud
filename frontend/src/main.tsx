import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { RetryPanel } from './components/RetryPanel'
import './styles/main.css'

class AppBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <RetryPanel fullPage title="Chưa mở được giao diện"
        detail="Hãy kiểm tra kết nối và thử lại để tải lại trang."
        retry={() => location.reload()} />
    }
    return this.props.children
  }
}

createRoot(document.getElementById('root')!).render(<AppBoundary><App /></AppBoundary>)
