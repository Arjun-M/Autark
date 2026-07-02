import { useState, useEffect } from 'react';
import { getSessions, getSessionMessages, deleteSession } from '../api';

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

const parseInlineMarkdown = (text) => {
  if (!text) return null;
  const regex = /(\*\*[\s\S]*?\*\*|\*[\s\S]*?\*|`[\s\S]*?`|\[[\s\S]*?\]\([\s\S]*?\))/g;
  const parts = text.split(regex);
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={index} style={{ color: 'var(--ink-bright)' }}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={index} className="chat-inline-code" style={{ background: 'var(--bg-deep)', padding: '2px 5px', borderRadius: '4px', fontSize: '0.9em', border: '1px solid var(--hairline-soft)', color: 'var(--accent)', fontFamily: 'var(--font-mono)' }}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const mid = part.indexOf('](');
      const linkText = part.slice(1, mid);
      const url = part.slice(mid + 2, -1);
      return <a key={index} href={url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)', textDecoration: 'underline' }}>{linkText}</a>;
    }
    return part;
  });
};

const renderMessageContent = (content) => {
  if (!content) return null;
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts.map((part, index) => {
    if (part.startsWith('```')) {
      const lines = part.split('\n');
      const langLine = lines[0].replace('```', '').trim();
      const code = lines.slice(1, -1).join('\n');
      return (
        <div key={index} className="code-block-container">
          <div className="code-block-header">
            <span className="code-block-lang">{langLine || 'code'}</span>
            <button 
              className="code-block-copy" 
              onClick={(e) => {
                navigator.clipboard.writeText(code);
                const btn = e.target;
                btn.textContent = 'Copied!';
                setTimeout(() => { btn.textContent = 'Copy'; }, 2000);
              }}
            >
              Copy
            </button>
          </div>
          <pre className="code-block-body"><code>{code}</code></pre>
        </div>
      );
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
      return <span key={`${index}_tok_${tokIdx}`} className="text-content">{parseInlineMarkdown(token.content)}</span>;
    });
  });
};

function ago(ts) {
  if (!ts) return '';
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export default function Sessions() {
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);

  const loadList = async () => {
    setLoading(true);
    try {
      const data = await getSessions();
      setList(Array.isArray(data) ? data : []);
    } catch { setList([]); }
    setLoading(false);
  };

  useEffect(() => { loadList(); }, []);

  const openSession = async (key) => {
    setSelected(key);
    try {
      const data = await getSessionMessages(key);
      setMessages(data?.messages || []);
    } catch { setMessages([]); }
  };

  const handleDelete = async (key) => {
    await deleteSession(key);
    if (selected === key) { setSelected(null); setMessages([]); }
    loadList();
  };

  return (
    <div className="sessions-page">
      <div className="sessions-page__content">
        {selected ? (
          <section className="panel">
            <div className="sessions-detail-header">
              <button className="sessions-back-btn" onClick={() => { setSelected(null); setMessages([]); }}>← BACK</button>
              <h2 className="panel__title">SESSION <span className="panel__title-sub">{selected}</span></h2>
              <button className="sessions-delete-btn" onClick={() => handleDelete(selected)}>DELETE</button>
            </div>
            <div className="sessions-messages">
              {messages.length === 0 && <div className="sessions-empty">No messages</div>}
              {messages.map((m, i) => (
                <div key={i} className={`sessions-msg sessions-msg--${m.role}`}>
                  <div className="sessions-msg__role">{m.role}</div>
                  <div className="sessions-msg__content">
                    {Array.isArray(m.content) ? (
                      groupMessageParts(m.content).map((part, pIdx) => {
                        if (part.type === 'text') {
                          return renderMessageContent(part.value);
                        }
                        if (part.type === 'tool_card') {
                          return (
                            <ActionCard 
                              key={`part_${i}_${pIdx}`}
                              tagName={part.tagName}
                              attrs={part.attrs}
                              content={part.content}
                              status={part.status}
                              error={part.error}
                            />
                          );
                        }
                        if (part.type === 'action' || part.type === 'tool') {
                          return (
                            <ActionCard 
                              key={`part_${i}_${pIdx}`}
                              tagName={part.tagName || part.value?.tagName || 'subagent'}
                              attrs={part.attrs || part.value?.attrs || {}}
                              content={part.content || part.value?.content || ''}
                            />
                          );
                        }
                        return null;
                      })
                    ) : (
                      renderMessageContent(m.content)
                    )}
                  </div>
                  {m.timestamp && <div className="sessions-msg__time">{new Date(m.timestamp).toLocaleString()}</div>}
                </div>
              ))}
            </div>
          </section>
        ) : (
          <section className="panel">
            <h2 className="panel__title">SESSIONS <span className="panel__title-sub">STORED</span></h2>
            {loading ? (
              <div className="sessions-empty">Loading...</div>
            ) : list.length === 0 ? (
              <div className="sessions-empty">No sessions found</div>
            ) : (
              <div className="sessions-list">
                {list.map(s => (
                  <div key={s.key} className="sessions-item" onClick={() => openSession(s.key)}>
                    <div className="sessions-item__head">
                      <span className="sessions-item__channel">[{s.channel}]</span>
                      <span className="sessions-item__key">{s.key}</span>
                      <span className="sessions-item__time">{ago(s.lastUpdated)}</span>
                    </div>
                    <div className="sessions-item__meta">{s.messageCount} messages</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
