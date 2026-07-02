import React from 'react';

export default function CustomAlert({ message, onClose, title = "System Notification" }) {
  // Close on Escape key press
  React.useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="custom-alert-overlay" onClick={onClose}>
      <div className="custom-alert-box" onClick={e => e.stopPropagation()}>
        <header className="custom-alert-header">
          <span className="custom-alert-title">{title}</span>
          <button className="custom-alert-close" onClick={onClose} aria-label="Close dialog">×</button>
        </header>
        <div className="custom-alert-body">
          {message}
        </div>
        <footer className="custom-alert-footer">
          <button className="custom-alert-btn" onClick={onClose}>
            OK
          </button>
        </footer>
      </div>
    </div>
  );
}
