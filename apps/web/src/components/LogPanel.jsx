import { useState, useRef, useEffect } from 'react';

export default function LogPanel({ logs = [] }) {
  const [collapsed, setCollapsed] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  if (collapsed) {
    return (
      <div className="log-panel log-panel--collapsed" onClick={() => setCollapsed(false)}>
        <span className="log-panel__toggle">LOG ▶</span>
      </div>
    );
  }

  return (
    <div className="log-panel">
      <div className="log-panel__header">
        <span className="log-panel__title">SYSTEM LOG</span>
        <button className="log-panel__toggle" onClick={() => setCollapsed(true)}>▼</button>
      </div>
      <div className="log-panel__body">
        {logs.map((log, i) => (
          <div key={i} className="log-entry">
            <span className="log-entry__time">{log.timestamp}</span>
            <span className={`log-entry__level log-entry__level--${(log.level || 'info').toLowerCase()}`}>{log.level}</span>
            <span className="log-entry__msg">{log.message}</span>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
