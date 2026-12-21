import { useEffect } from 'react'
import { Loader2 } from 'lucide-react'
import { useAppStore } from './stores/appStore'
import { useProviders, useSettings } from './hooks'
import { Sidebar } from './components/layout/Sidebar'
import { ProjectDialog } from './components/projects/ProjectDialog'
import { ChatArea } from './components/chat/ChatArea'
import { Composer } from './components/chat/Composer'
import { CodeProjectBar } from './components/chat/CodeWelcome'
import { Onboarding } from './pages/Onboarding'
import { SettingsPage } from './pages/Settings'
import { ConnectorsPage } from './pages/Connectors'
import { SkillsPage } from './pages/Skills'
import { ToastContainer } from './components/ui/Toast'
import { PrintView } from './components/chat/PrintView'
import { UpdateBanner } from './components/UpdateBanner'
import { QuickAsk, currentWindowLabel } from './components/QuickAsk'
import { useShortcuts } from './hooks/useShortcuts'

const IS_QUICK = currentWindowLabel() === 'quick'

function App() {
  return IS_QUICK ? <QuickAsk /> : <MainApp />
}

function MainApp() {
  const { currentView, setCurrentView } = useAppStore()
  useShortcuts()
  // Carga proveedores y ajustes desde el backend al arrancar.
  const { providers, isLoading } = useProviders()
  useSettings()

  // Sin proveedores guardados, mostrar el asistente de configuración.
  useEffect(() => {
    if (!isLoading && providers.length === 0 && (currentView === 'chat' || currentView === 'code')) {
      setCurrentView('onboarding')
    }
  }, [isLoading, providers.length, currentView, setCurrentView])

  const renderContent = () => {
    if (isLoading) {
      return (
        <div className="flex h-full items-center justify-center text-text-muted">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      )
    }
    switch (currentView) {
      case 'onboarding':
        return <Onboarding />
      case 'settings':
        return <SettingsPage />
      default:
        return (
          <div className="flex h-full">
            <Sidebar />
            <ProjectDialog />
            <main className="flex-1 flex flex-col overflow-hidden" style={{ marginLeft: 'var(--sidebar-width, 280px)' }}>
              {currentView === 'connectors' ? (
                <ConnectorsPage />
              ) : currentView === 'skills' ? (
                <SkillsPage />
              ) : (
                <>
                  {currentView === 'code' && <CodeProjectBar />}
                  <ChatArea />
                  <Composer />
                </>
              )}
            </main>
          </div>
        )
    }
  }

  return (
    <>
      <ToastContainer />
      {renderContent()}
      <PrintView />
      <UpdateBanner />
    </>
  )
}

export default App
