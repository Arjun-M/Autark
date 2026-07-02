import React, { useState, useEffect, useCallback, useRef } from 'react';
import Nebula from '../components/Nebula';
import Sparkline from '../components/Sparkline';
import LogPanel from '../components/LogPanel';
import TaskPanel from '../components/TaskPanel';
import { getHeartbeat } from '../api';
import ToolApproval from '../components/ToolApproval';
import { renderMarkdown } from '../utils/markdown';

import { TerminalIcon as AnimTerminalIcon } from '@animateicons/react/lucide';
import {
  FileEdit as LucideFileEditIcon,
  FileDown as LucideFileReadIcon,
  Search as LucideSearchIcon,
  Cpu as LucideCpuIcon
} from 'lucide-react';

const FileEditIcon = () => <LucideFileEditIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const FileReadIcon = () => <LucideFileReadIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const SearchIconAction = () => <LucideSearchIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const TerminalIcon = () => <AnimTerminalIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const CpuIcon = () => <LucideCpuIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;

const parseXMLTagsAndText = (text) => {
  if (!text) return [];
  const tagRegex = /<(file_read|file_edit|search|execute|subagent|thinking)([^>]*)>([\s\S]*?)<\/\1>/g;
  const result = [];
  let lastIndex = 0;
  let match;

  const parseAttrs = (attrStr) => {
    const attrs = {};
    const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
    let m;
    while ((m = attrRegex.exec(attrStr)) !== null) {
      attrs[m[1]] = m[2];
    }
    return attrs;
  };

  while ((match = tagRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push({
        type: 'text',
        content: text.slice(lastIndex, match.index)
      });
    }

    const tagName = match[1];
    const attrs = parseAttrs(match[2]);
    const children = match[3];

    result.push({
      type: 'tag',
      tagName,
      attrs,
      content: children
    });

    lastIndex = tagRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    result.push({
      type: 'text',
      content: text.slice(lastIndex)
    });
  }

  return result;
};

const mapToolToTag = (toolName, args) => {
  let tagName = toolName || '';
  let attrs = {};
  let defaultContent = '';

  switch (toolName) {
    case 'read_file':
    case 'view_file': {
      const p = args.path || args.AbsolutePath || '';
      tagName = 'file_read';
      attrs = { path: p };
      defaultContent = `Reading file \`${p}\`...`;
      break;
    }
    case 'read_multiple': {
      const paths = args.paths || [];
      tagName = 'file_read';
      attrs = { path: paths[0] || '' };
      defaultContent = `Reading files: ${paths.join(', ')}...`;
      break;
    }
    case 'replace_file_content':
    case 'write_to_file':
    case 'multi_replace_file_content': {
      const p = args.path || args.TargetFile || '';
      tagName = 'file_edit';
      attrs = { path: p };
      defaultContent = `Editing file \`${p}\`...`;
      break;
    }
    case 'search_web':
    case 'web_search': {
      const q = args.query || args.Query || '';
      tagName = 'search';
      attrs = { query: q };
      defaultContent = `Searching the web for "${q}"...`;
      break;
    }
    case 'grep_search':
    case 'search_files': {
      const q = args.query || args.Query || args.pattern || '';
      tagName = 'search';
      attrs = { query: q };
      defaultContent = `Searching files for "${q}"...`;
      break;
    }
    case 'run_command':
    case 'terminal': {
      const cmd = args.CommandLine || args.command || '';
      tagName = 'execute';
      attrs = { command: cmd };
      defaultContent = `Executing command \`${cmd}\`...`;
      break;
    }
    case 'delegate_task':
    case 'invoke_subagent': {
      const t = args.agent_type || args.TypeName || '';
      tagName = 'subagent';
      attrs = { type: t };
      defaultContent = `Spawning subagent ${t}...`;
      break;
    }
    default:
      tagName = toolName;
      attrs = args || {};
      defaultContent = `Running tool ${toolName}...`;
  }

  return { tagName, attrs, defaultContent };
};

const groupMessageParts = (contentParts) => {
  if (!Array.isArray(contentParts)) return contentParts;

  const result = [];
  const toolCallsMap = new Map();

  for (const part of contentParts) {
    if (part.type === 'text') {
      result.push(part);
    } else if (part.type === 'thinking') {
      const stepObj = part.value;
      if (!stepObj || typeof stepObj !== 'object') continue;

      const { step, details } = stepObj;
      if (step === 'tool_execution_started') {
        const toolId = details?.id;
        const toolName = details?.name;
        const args = details?.arguments || {};
        
        const { tagName, attrs, defaultContent } = mapToolToTag(toolName, args);
        
        const toolCall = {
          type: 'tool_card',
          id: toolId,
          tagName,
          attrs,
          content: defaultContent,
          status: 'started',
          toolName,
          args,
        };
        
        if (toolId) {
          toolCallsMap.set(toolId, toolCall);
        }
        result.push(toolCall);
      } else if (step === 'tool_execution_completed') {
        const toolId = details?.id;
        const toolCall = toolId ? toolCallsMap.get(toolId) : null;
        if (toolCall) {
          toolCall.status = details?.success ? 'completed' : 'failed';
          if (details?.error) {
            toolCall.error = details.error;
            toolCall.content = `Error: ${details.error}`;
          } else {
            toolCall.content = `Tool executed successfully (result length: ${details?.resultLength || 0})`;
          }
        } else {
          const toolName = details?.name;
          const { tagName, attrs, defaultContent } = mapToolToTag(toolName, {});
          const newToolCall = {
            type: 'tool_card',
            id: toolId,
            tagName,
            attrs,
            content: details?.success ? `Tool executed successfully` : `Error: ${details?.error || 'Failed'}`,
            status: details?.success ? 'completed' : 'failed',
            toolName,
            args: {},
          };
          result.push(newToolCall);
        }
      }
    } else {
      result.push(part);
    }
  }

  return result;
};

function ActionCard({ tagName, attrs, content, status, error }) {
  const [collapsed, setCollapsed] = useState(true);
  let title = '';
  let Icon = null;

  if (tagName === 'thinking') {
    let stepTitle = 'THINKING STEP';
    let isJson = false;
    let parsedContent = content;
    try {
      const parsed = JSON.parse(content);
      stepTitle = `THINKING: ${parsed.step || 'STEP'}`;
      parsedContent = JSON.stringify(parsed, null, 2);
      isJson = true;
    } catch {}

    return (
      <div className="action-card">
        <div 
          className="action-card-header"
          style={{ cursor: 'pointer', userSelect: 'none' }}
          onClick={() => setCollapsed(!collapsed)}
        >
          <span style={{ display: 'inline-flex', marginRight: 6 }}><CpuIcon /></span>
          <span style={{ flex: 1 }}>{stepTitle}</span>
          <span style={{ fontSize: '10px', color: 'var(--ink-faint)', letterSpacing: 'var(--tracking-mid)' }}>
            {collapsed ? '▶ SHOW DETAILS' : '▼ HIDE DETAILS'}
          </span>
        </div>
        {!collapsed && (
          <div className="action-card-body">
            {isJson ? (
              <pre style={{ margin: 0, fontSize: '11px', fontFamily: 'var(--font-mono)' }}>{parsedContent}</pre>
            ) : (
              content
            )}
          </div>
        )}
      </div>
    );
  }

  switch (tagName) {
    case 'file_read':
      title = `READ FILE: ${attrs.path || ''}`;
      Icon = FileReadIcon;
      break;
    case 'file_edit':
      title = `EDIT FILE: ${attrs.path || ''}`;
      Icon = FileEditIcon;
      break;
    case 'search':
      title = `SEARCH: ${attrs.query || ''}`;
      Icon = SearchIconAction;
      break;
    case 'execute':
      title = `SHELL EXECUTE: ${attrs.command || ''}`;
      Icon = TerminalIcon;
      break;
    case 'subagent':
      title = `SUB-AGENT: ${attrs.type || ''}`;
      Icon = CpuIcon;
      break;
    default:
      title = tagName.toUpperCase();
      Icon = CpuIcon;
  }

  const isOngoing = status === 'started';
  const isFailed = status === 'failed';

  const renderCardBody = () => {
    switch (tagName) {
      case 'file_read': {
        const path = attrs.path || '';
        return (
          <div className="action-card-file-read">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, fontSize: '11px', color: 'var(--ink-faint)' }}>
              <span>File: <code>{path}</code></span>
              <button 
                onClick={(e) => {
                  e.stopPropagation();
                  navigator.clipboard.writeText(content);
                }}
                style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '10px', textDecoration: 'underline' }}
              >
                Copy Content
              </button>
            </div>
            <pre style={{ margin: 0, padding: '10px', background: 'var(--bg-deep, #0c0f16)', border: '1px solid var(--hairline-soft)', borderRadius: 6, fontFamily: 'var(--font-mono)', fontSize: '12px', overflowX: 'auto', color: '#e2e8f0', whiteSpace: 'pre-wrap', maxHeight: '300px' }}>
              <code>{content}</code>
            </pre>
          </div>
        );
      }
      case 'file_edit': {
        const path = attrs.path || '';
        return (
          <div className="action-card-file-edit">
            <div style={{ fontSize: '11px', color: 'var(--ink-faint)', marginBottom: 6 }}>
              <span>Modified file: <code>{path}</code></span>
            </div>
            <pre style={{ margin: 0, padding: '10px', background: 'var(--bg-deep, #0c0f16)', border: '1px solid var(--hairline-soft)', borderRadius: 6, fontFamily: 'var(--font-mono)', fontSize: '12px', overflowX: 'auto', color: '#34d399', whiteSpace: 'pre-wrap' }}>
              {content}
            </pre>
          </div>
        );
      }
      case 'execute': {
        return (
          <div className="action-card-execute">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, fontSize: '11px', color: 'var(--ink-faint)' }}>
              <span className="terminal-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#ef4444', display: 'inline-block' }}></span>
              <span className="terminal-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#f59e0b', display: 'inline-block' }}></span>
              <span className="terminal-dot" style={{ width: 8, height: 8, borderRadius: '50%', background: '#10b981', display: 'inline-block' }}></span>
              <span style={{ marginLeft: 4, fontFamily: 'var(--font-mono)' }}>bash output</span>
            </div>
            <pre style={{ margin: 0, padding: '12px', background: '#090d16', border: '1px solid #1e293b', borderRadius: 6, fontFamily: 'var(--font-mono)', fontSize: '12px', overflowX: 'auto', color: '#f1f5f9', whiteSpace: 'pre-wrap', maxHeight: '250px' }}>
              {content}
            </pre>
          </div>
        );
      }
      case 'search': {
        const q = attrs.query || '';
        return (
          <div className="action-card-search">
            <div style={{ fontSize: '11px', color: 'var(--ink-faint)', marginBottom: 6 }}>
              <span>Search Query: <strong style={{ color: 'var(--accent)' }}>"{q}"</strong></span>
            </div>
            <div style={{ padding: '10px', background: 'var(--bg-deep, #0c0f16)', border: '1px solid var(--hairline-soft)', borderRadius: 6, fontSize: '13px', color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
              {content}
            </div>
          </div>
        );
      }
      case 'subagent': {
        const type = attrs.type || '';
        return (
          <div className="action-card-subagent">
            <div style={{ fontSize: '11px', color: 'var(--ink-faint)', marginBottom: 6 }}>
              <span>Subagent type: <strong style={{ color: 'var(--accent)' }}>{type}</strong></span>
            </div>
            <div style={{ padding: '10px', background: 'var(--bg-deep, #0c0f16)', border: '1px solid var(--hairline-soft)', borderRadius: 6, fontSize: '13px', color: 'var(--ink)', whiteSpace: 'pre-wrap' }}>
              {content}
            </div>
          </div>
        );
      }
      default: {
        return (
          <div>
            {attrs && Object.keys(attrs).length > 0 && (
              <div style={{ marginBottom: 8, fontSize: '11px', opacity: 0.8 }}>
                <strong>Arguments:</strong>
                <pre style={{ margin: '4px 0 0 0', padding: 8, background: 'rgba(0,0,0,0.15)', borderRadius: 4, fontFamily: 'var(--font-mono)' }}>
                  {JSON.stringify(attrs, null, 2)}
                </pre>
              </div>
            )}
            <div>
              <strong>Result:</strong>
              <pre style={{ margin: '4px 0 0 0', padding: 8, background: 'rgba(0,0,0,0.15)', borderRadius: 4, fontFamily: 'var(--font-mono)', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                {content}
              </pre>
            </div>
          </div>
        );
      }
    }
  };

  return (
    <div className={`action-card ${isOngoing ? 'action-card--ongoing' : ''} ${isFailed ? 'action-card--failed' : ''}`}>
      <div 
        className="action-card-header" 
        style={{ cursor: 'pointer', userSelect: 'none' }}
        onClick={() => setCollapsed(!collapsed)}
      >
        {Icon && <Icon />}
        <span style={{ flex: 1 }}>{title}</span>
        {status && (
          <span style={{ 
            fontSize: '10px', 
            fontWeight: 'bold', 
            marginRight: '12px',
            color: isOngoing ? 'var(--accent)' : isFailed ? 'var(--warn)' : '#10b981' 
          }}>
            {isOngoing ? 'RUNNING...' : isFailed ? 'FAILED' : 'COMPLETED'}
          </span>
        )}
        <span style={{ fontSize: '10px', color: 'var(--ink-faint)', letterSpacing: 'var(--tracking-mid)' }}>
          {collapsed ? '▶ SHOW DETAILS' : '▼ HIDE DETAILS'}
        </span>
      </div>
      {!collapsed && (
        <div className="action-card-body">
          {renderCardBody()}
        </div>
      )}
    </div>
  );
}

const getMessageText = (content) => {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(p => {
        if (p.type === 'text') return p.value || '';
        if (p.type === 'tool' || p.type === 'action') return p.content || p.value?.content || '';
        return '';
      })
      .join('');
  }
  return '';
};

function bytesToSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

function formatUptime(seconds) {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(' ');
}

export default function Dashboard({ wsConnected, sendMessage, messages, approval, approveTool, sending, onNavigate }) {
  const [status, setStatus] = useState(null);
  const [input, setInput] = useState('');
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    const fetchHeartbeat = async () => {
      try {
        const data = await getHeartbeat();
        setStatus(data);
        setLogs(data.logs || []);
      } catch {}
    };
    fetchHeartbeat();
    const interval = setInterval(fetchHeartbeat, 5000);
    return () => clearInterval(interval);
  }, []);

  const handleSend = useCallback(() => {
    if (!input.trim()) return;
    sendMessage(input.trim());
    setInput('');
    onNavigate('chat');
  }, [input, sendMessage, onNavigate]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Inline markdown & code formatting parser (cloned from Chat.jsx)
  const renderMessageContent = (content) => {
    if (!content) return null;
    
    // Split content by fenced code blocks first
    const parts = String(content).split(/(```[\s\S]*?```)/g);
    return parts.map((part, index) => {
      if (part.startsWith('```')) {
        return <React.Fragment key={index}>{renderMarkdown(part)}</React.Fragment>;
      }
      
      const xmlTokens = parseXMLTagsAndText(part);
      return xmlTokens.map((token, tokIdx) => {
        if (token.type === 'tag') {
          return (
            <ActionCard 
              key={`${index}_tok_${tokIdx}`}
              tagName={token.tagName}
              attrs={token.attrs}
              content={token.content}
            />
          );
        }
        return <React.Fragment key={`${index}_tok_${tokIdx}`}>{renderMarkdown(token.content)}</React.Fragment>;
      });
    });
  };

  const graph = status?.graph || [];
  const cpuTrend = graph.map(s => s.cpu);
  const memTrend = graph.map(s => s.memory);

  const vitals = status ? [
    { label: 'ACTIVE AGENTS', meta: 'RUNNING', delta: status.activeAgents > 0 ? `${status.activeAgents} TASKS` : 'IDLE', value: status.activeAgents > 0 ? `${status.activeAgents > 1 ? `${status.activeAgents} AGENTS` : '1 AGENT'}` : '0', trend: null },
    { label: 'UPTIME', meta: 'SYSTEM', delta: 'ONLINE', value: formatUptime(status.uptime || 0), trend: null },
    { label: 'MEMORY', meta: 'RAM', delta: `${status.memory?.usagePercent || 0}%`, value: bytesToSize(status.memory?.used || 0), trend: memTrend.length > 1 ? memTrend : null },
    { label: 'DISK', meta: 'STORAGE', delta: `${status.disk?.usagePercent || 0}%`, value: bytesToSize(status.disk?.free || 0) + ' FREE', trend: null },
    { label: 'CPU', meta: 'LOAD', delta: `${status.cpu || 0}%`, value: `${status.cpu || 0}%`, trend: cpuTrend.length > 1 ? cpuTrend : null },
    { label: 'SESSIONS', meta: 'ACTIVE', delta: status.sessions || 0, value: String(status.sessions || 0), trend: null },
  ] : [];

  const lastMessages = messages.slice(-5);

  return (
    <div className="dashboard">
      <Nebula />
      <div className="dashboard__content">
        <div className="dashboard__left">
          <section className="panel">
            <h2 className="panel__title">SYSTEM VITALS <span className="panel__title-sub">AUTARK</span></h2>
            <div className="vitals-grid">
              {vitals.map((v, i) => (
                <div className="vital-card" key={i}>
                  <div className="vital-card__head">
                     <span className="vital-card__label">{v.label}</span>
                    <span className="vital-card__meta">{v.meta}</span>
                    <span className="vital-card__delta">{v.delta}</span>
                  </div>
                  <div className="vital-card__value">{v.value}</div>
                  {v.trend && <Sparkline data={v.trend} width={200} height={18} />}
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <h2 className="panel__title">RECENT ACTIVITY <span className="panel__title-sub">LAST 5</span></h2>
            <div className="activity-list" style={{ cursor: 'pointer' }} onClick={() => onNavigate('chat')}>
              {lastMessages.length === 0 && <div className="activity-empty">No activity yet. Start a conversation!</div>}
              {lastMessages.map((m, i) => {
                const text = getMessageText(m.content);
                return (
                  <div key={i} className={`activity-item activity-item--${m.role}`}>
                    <span className="activity-item__role">{m.role === 'assistant' ? 'AUTARK' : 'USER'}</span>
                    <span className="activity-item__content">{text.slice(0, 80)}{text.length > 80 ? '...' : ''}</span>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <div className="dashboard__center">
          <div className="primary-section">
            <div className="primary-section__value">
              AUTARK<span className="primary-section__unit"> v0.2</span>
            </div>
          </div>

          {approval && (
            <ToolApproval 
              approval={approval} 
              onApprove={() => approveTool(true)} 
              onDeny={() => approveTool(false)} 
            />
          )}

          {sending && (
            <div className="thinking-indicator" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <span style={{ fontSize: '11px', color: 'var(--accent-soft)', letterSpacing: '0.05em' }}>THINKING</span>
              <span className="streaming-cursor" />
            </div>
          )}
        </div>

        <div className="dashboard__right">
          <TaskPanel />
          <LogPanel logs={logs} />
        </div>
      </div>

      <div className="input-area-dash">
        <div className="input-area-dash__wrapper">
          <textarea
            className="input-area-dash__field"
            rows="1"
            placeholder="Command Autark..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button className="send-btn-dash" onClick={handleSend} disabled={!input.trim()}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
              <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
            </svg>
          </button>
        </div>
      </div>

      <div className="vignette" aria-hidden="true" />
      <div className="scanline" aria-hidden="true" />
    </div>
  );
}
