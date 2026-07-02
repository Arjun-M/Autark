import React, { useState, useEffect } from 'react';

// ── Robust Inline SVG Icons (Zero Dependency, 100% Fail-safe) ──
const TerminalIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" y1="19" x2="20" y2="19" />
  </svg>
);

const FileIcon = ({ size = 14, className }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
  </svg>
);

const FilesIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
  </svg>
);

const SearchIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="8" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);

const CheckIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const XIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

const ShieldAlertIcon = ({ size = 14, className }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    <line x1="12" y1="8" x2="12" y2="12" />
    <line x1="12" y1="16" x2="12.01" y2="16" />
  </svg>
);

const InfoIcon = ({ size = 14 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);

const ChevronRight = ({ size = 12 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

const ChevronDown = ({ size = 12 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

const CopyIcon = ({ size = 12 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export default function ToolApproval({ approval, onApprove, onDeny }) {
  const [copied, setCopied] = useState(false);
  const [argsCollapsed, setArgsCollapsed] = useState(true);

  // Setup Keyboard Shortcuts (y to approve, n to deny)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (
        document.activeElement.tagName === 'INPUT' || 
        document.activeElement.tagName === 'TEXTAREA' || 
        document.activeElement.isContentEditable
      ) {
        return;
      }
      
      if (e.key === 'y' || e.key === 'Y') {
        e.preventDefault();
        onApprove();
      } else if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        onDeny();
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onApprove, onDeny]);

  if (!approval) return null;

  const toolName = approval.toolName || 'unknown_tool';
  
  // Heavily guard & parse args object
  let args = {};
  try {
    if (approval.args) {
      if (typeof approval.args === 'string') {
        args = JSON.parse(approval.args);
      } else if (typeof approval.args === 'object') {
        args = approval.args;
      }
    }
  } catch (e) {
    args = { parseError: true, raw: String(approval.args) };
  }

  // Double check that args is a valid object
  if (!args || typeof args !== 'object') {
    args = {};
  }

  // Determine risk profile
  const getRiskProfile = (name) => {
    const dangerousTools = ['terminal', 'write_file', 'edit_file', 'create_files'];
    if (dangerousTools.includes(name)) {
      return {
        level: 'high',
        label: 'REQUIRES AUTHORIZATION',
        color: 'var(--bad)',
        bgColor: 'rgba(240, 122, 122, 0.08)',
        icon: ShieldAlertIcon
      };
    }
    return {
      level: 'low',
      label: 'READ-ONLY TOOL',
      color: 'var(--accent)',
      bgColor: 'rgba(144, 137, 255, 0.08)',
      icon: InfoIcon
    };
  };

  const risk = getRiskProfile(toolName);
  const RiskIcon = risk.icon;

  const handleCopy = (text) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Helper to split text into lines with index keys
  const renderCodeWithLines = (code) => {
    if (!code) return null;
    const lines = String(code).split('\n');
    return (
      <div className="tool-code-viewer">
        <div className="tool-code-lines">
          {lines.map((_, i) => (
            <span key={i} className="line-number">{i + 1}</span>
          ))}
        </div>
        <pre className="tool-code-content">
          <code>{code}</code>
        </pre>
      </div>
    );
  };

  // Render visualizers based on tool name
  const renderVisualizer = () => {
    switch (toolName) {
      case 'terminal':
        return (
          <div className="tool-viz-terminal">
            <div className="terminal-header">
              <div className="terminal-dots">
                <span className="dot red"></span>
                <span className="dot yellow"></span>
                <span className="dot green"></span>
              </div>
              <span className="terminal-title">bash &mdash; execute command</span>
              <button 
                type="button"
                className="terminal-copy-btn" 
                onClick={() => handleCopy(args.command || args.raw)}
                title="Copy Command"
              >
                {copied ? 'Copied!' : <CopyIcon size={12} />}
              </button>
            </div>
            <div className="terminal-body">
              <span className="terminal-prompt">autark-workspace $</span>
              <span className="terminal-command">{args.command || args.raw || ''}</span>
            </div>
            {args.reason && (
              <div className="tool-reason-callout">
                <strong>Reason:</strong> {args.reason}
              </div>
            )}
          </div>
        );

      case 'write_file':
        return (
          <div className="tool-viz-file">
            <div className="file-header">
              <FileIcon size={14} className="file-header-icon" />
              <span className="file-path">{args.path || ''}</span>
              <span className="file-action-badge create">Create/Overwrite</span>
            </div>
            <div className="file-content-wrapper">
              {renderCodeWithLines(args.content || '')}
            </div>
            {args.reason && (
              <div className="tool-reason-callout">
                <strong>Reason:</strong> {args.reason}
              </div>
            )}
          </div>
        );

      case 'edit_file':
        return (
          <div className="tool-viz-diff">
            <div className="file-header">
              <FileIcon size={14} className="file-header-icon" />
              <span className="file-path">{args.path || ''}</span>
              <span className="file-action-badge edit">Modify File</span>
            </div>
            
            <div className="diff-container">
              <div className="diff-section removed">
                <div className="diff-header">REPLACE (OLD)</div>
                <div className="diff-content">
                  <pre><code>{args.old || ''}</code></pre>
                </div>
              </div>
              <div className="diff-section added">
                <div className="diff-header">WITH (NEW)</div>
                <div className="diff-content">
                  <pre><code>{args.new || ''}</code></pre>
                </div>
              </div>
            </div>

            {args.reason && (
              <div className="tool-reason-callout">
                <strong>Reason:</strong> {args.reason}
              </div>
            )}
          </div>
        );

      case 'create_files':
        return (
          <div className="tool-viz-multi-file">
            <div className="multi-file-header">
              <FilesIcon size={14} />
              <span>Creating {args.files?.length || 0} Files</span>
            </div>
            <div className="multi-files-list">
              {Array.isArray(args.files) && args.files.map((f, i) => (
                <div key={i} className="multi-file-item">
                  <div className="file-item-header">
                    <FileIcon size={12} />
                    <span className="file-item-path">{f?.path || `file_${i}`}</span>
                  </div>
                  <div className="file-item-body">
                    {renderCodeWithLines(f?.content || '')}
                  </div>
                </div>
              ))}
            </div>
            {args.reason && (
              <div className="tool-reason-callout">
                <strong>Reason:</strong> {args.reason}
              </div>
            )}
          </div>
        );

      case 'read_file':
      case 'read_multiple':
      case 'search_files':
        return (
          <div className="tool-viz-read">
            <div className="read-header">
              <SearchIcon size={14} />
              <span>Read Operation</span>
            </div>
            <div className="read-grid">
              {Object.entries(args).map(([key, val]) => (
                <div key={key} className="read-grid-row">
                  <span className="row-key">{key}:</span>
                  <span className="row-val">
                    {Array.isArray(val) ? val.join(', ') : String(val)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );

      default:
        // Generic JSON Viewer
        return (
          <div className="tool-viz-generic">
            <div className="generic-header">
              <TerminalIcon size={14} />
              <span>Parameters</span>
            </div>
            <pre className="generic-args-pre">
              <code>{JSON.stringify(args, null, 2)}</code>
            </pre>
          </div>
        );
    }
  };

  return (
    <div className="neo-approval-card animate-slide-up" style={{ borderLeftColor: risk.color }}>
      {/* Header Banner */}
      <div className="neo-approval-card__banner" style={{ backgroundColor: risk.bgColor, color: risk.color }}>
        <div className="banner-left">
          <RiskIcon size={14} className="banner-icon animate-pulse" />
          <span className="banner-title">{risk.label}</span>
        </div>
        <div className="banner-right">
          <span className="tool-pill" style={{ borderColor: risk.color, color: risk.color }}>
            {toolName}
          </span>
        </div>
      </div>

      {/* Body content */}
      <div className="neo-approval-card__body">
        {renderVisualizer()}
        
        {/* Collapsible raw arguments JSON */}
        <div className="raw-args-accordion">
          <button 
            type="button"
            className="raw-args-toggle" 
            onClick={() => setArgsCollapsed(!argsCollapsed)}
          >
            <span>Raw Arguments JSON</span>
            {argsCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          </button>
          {!argsCollapsed && (
            <pre className="raw-args-json animate-fade-in">
              <code>{JSON.stringify(args, null, 2)}</code>
            </pre>
          )}
        </div>
      </div>

      {/* Actions Footer */}
      <div className="neo-approval-card__footer">
        <div className="shortcuts-tip">
          <span>Shortcuts:</span>
          <kbd>Y</kbd> approve &bull; <kbd>N</kbd> deny
        </div>
        <div className="footer-actions">
          <button 
            type="button"
            className="neo-btn deny-btn" 
            onClick={onDeny}
            title="Deny execution (Shortcut: N)"
          >
            <XIcon size={14} />
            <span>DENY</span>
          </button>
          <button 
            type="button"
            className="neo-btn approve-btn" 
            onClick={onApprove}
            title="Approve execution (Shortcut: Y)"
          >
            <CheckIcon size={14} />
            <span>APPROVE</span>
          </button>
        </div>
      </div>
    </div>
  );
}
