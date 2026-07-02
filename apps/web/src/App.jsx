import { useState, useCallback, useEffect } from 'react';
import { MessageCircleIcon as AnimMessageCircleIcon, SettingsIcon as AnimSettingsIcon } from '@animateicons/react/lucide';
import { Home as LucideHomeIcon, Calendar as LucideCalendarIcon, Bot as LucideBotIcon } from 'lucide-react';
import StatusBar from './components/StatusBar';
import Dashboard from './pages/Dashboard';
import Chat from './pages/Chat';
import Settings from './pages/Settings';
import Usage from './pages/Usage';
import Agent from './pages/Agent';
import Auth from './pages/Auth';
import FloatingWindow from './components/FloatingWindow';
import CustomAlert from './components/CustomAlert';
import useWebSocket from './hooks/useWebSocket';
import { UNAUTHORIZED_EVENT } from './api';
import './app.css';

let windowIdCounter = 0;

export default function App() {
  const [page, setPage] = useState('dashboard'); // Default to dashboard (Home) first!
  const [authenticated, setAuthenticated] = useState(!!localStorage.getItem('autark_token'));
  const [windows, setWindows] = useState([]);
  const [customAlert, setCustomAlert] = useState(null);
  
  useEffect(() => {
    const originalAlert = window.alert;
    window.alert = (msg) => {
      setCustomAlert({ message: String(msg) });
    };
    return () => {
      window.alert = originalAlert;
    };
  }, []);

  const [currentSessionId, setCurrentSessionId] = useState(() => {
    let sid = localStorage.getItem('autark_session');
    if (!sid) {
      sid = Math.random().toString(36).slice(2, 10);
      localStorage.setItem('autark_session', sid);
    }
    return sid;
  });

  const ws = useWebSocket(currentSessionId);

  // Sync session ID to localStorage
  useEffect(() => {
    localStorage.setItem('autark_session', currentSessionId);
  }, [currentSessionId]);

  const openWindow = useCallback((url, title) => {
    const id = ++windowIdCounter;
    setWindows(prev => [...prev, { id, url, title: title || url }]);
    return id;
  }, []);

  const closeWindow = useCallback((id) => {
    setWindows(prev => prev.filter(w => w.id !== id));
  }, []);

  // Expose globally for script/console access
  useEffect(() => {
    window.openFloatingWindow = (url, title) => openWindow(url, title);
    return () => { delete window.openFloatingWindow; };
  }, [openWindow]);

  useEffect(() => {
    const handler = () => setAuthenticated(false);
    window.addEventListener(UNAUTHORIZED_EVENT, handler);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handler);
  }, []);

  const handleAuth = useCallback(() => {
    setAuthenticated(true);
    window.dispatchEvent(new CustomEvent('autark:authenticated'));
  }, []);

  if (!authenticated) {
    return (
      <div className="terminal">
        <Auth onAuth={handleAuth} />
      </div>
    );
  }

  return (
    <div className="terminal app-root">
      {/* Far-left Vertical Icon Strip */}
      <nav className="nav-sidebar">
        <div className="nav-sidebar__top">
          {/* Home/Dashboard first! */}
          <button className={`nav-icon-btn ${page === 'dashboard' ? 'active' : ''}`} onClick={() => setPage('dashboard')} title="Home / Dashboard">
            <LucideHomeIcon size={20} className="lucide-icon" />
          </button>
          
          {/* Chat second! */}
          <button className={`nav-icon-btn ${page === 'chat' ? 'active' : ''}`} onClick={() => setPage('chat')} title="Chat">
            <AnimMessageCircleIcon size={20} className="lucide-icon" />
          </button>
          
          {/* Usage/Calendar third! */}
          <button className={`nav-icon-btn ${page === 'usage' ? 'active' : ''}`} onClick={() => setPage('usage')} title="Usage / Stats">
            <LucideCalendarIcon size={20} className="lucide-icon" />
          </button>

          {/* Agent Management page! */}
          <button className={`nav-icon-btn ${page === 'agent' ? 'active' : ''}`} onClick={() => setPage('agent')} title="Agent Management">
            <LucideBotIcon size={20} className="lucide-icon" />
          </button>
        </div>
        <div className="nav-sidebar__bottom">
          <button className={`nav-icon-btn ${page === 'settings' ? 'active' : ''}`} onClick={() => setPage('settings')} title="Settings">
            <AnimSettingsIcon size={20} className="lucide-icon" />
          </button>
        </div>
      </nav>

      {/* Main container on the right */}
      <div className="app-main-container">
        <StatusBar connected={ws.connected} page={page} onNavigate={setPage} />
        <main className="layout-content">
          {page === 'chat' && (
            <Chat
              wsConnected={ws.connected}
              messages={ws.messages}
              history={ws.history}
              approval={ws.approval}
              sending={ws.sending}
              sendMessage={ws.sendMessage}
              approveTool={ws.approveTool}
              currentSessionId={currentSessionId}
              setCurrentSessionId={setCurrentSessionId}
              loading={ws.loading}
              thinking={ws.thinking}
            />
          )}
          {page === 'dashboard' && (
            <Dashboard
              wsConnected={ws.connected}
              sendMessage={ws.sendMessage}
              messages={ws.messages}
              approval={ws.approval}
              sending={ws.sending}
              approveTool={ws.approveTool}
              onNavigate={setPage}
            />
          )}
          {page === 'settings' && <Settings />}
          {page === 'usage' && <Usage />}
          {page === 'agent' && <Agent />}
        </main>
      </div>

      {/* Floating windows — rendered above everything */}
      {windows.map(w => (
        <FloatingWindow key={w.id} id={w.id} url={w.url} title={w.title} onClose={closeWindow} />
      ))}
      {customAlert && (
        <CustomAlert 
          message={customAlert.message} 
          onClose={() => setCustomAlert(null)} 
        />
      )}
      <div className="vignette" aria-hidden="true" />
      <div className="scanline" aria-hidden="true" />
    </div>
  );
}
