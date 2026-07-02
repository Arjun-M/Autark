import React, { useState, useRef, useEffect, useCallback } from 'react';
import { getSessions, updateSession, deleteSession, getWorkspaceFiles, getWorkspaceFile, getSettings } from '../api';
import VoiceInput from '../components/VoiceInput';
import CustomAlert from '../components/CustomAlert';
import ToolApproval from '../components/ToolApproval';
import { renderMarkdown } from '../utils/markdown';

// ── Lucide SVG Icons ─────────────────────────────────────────
import {
  FolderIcon as AnimFolderIcon,
  FolderOpenIcon as AnimFolderOpenIcon,
  StarIcon as AnimStarIcon,
  TrashIcon as AnimTrashIcon,
  MessageCircleIcon as AnimMessageCircleIcon,
  XIcon as AnimXIcon,
  TerminalIcon as AnimTerminalIcon,
  GlobeIcon as AnimGlobeIcon,
  TriangleAlertIcon as AnimTriangleAlertIcon,
  PlayIcon as AnimPlayIcon,
  PauseIcon as AnimPauseIcon,
  SettingsIcon as AnimSettingsIcon,
  PaperclipIcon as AnimPaperclipIcon,
  SendIcon as AnimSendIcon
} from '@animateicons/react/lucide';

import {
  FileText as LucideFileIcon,
  Cpu as LucideCpuIcon,
  Pin as LucidePinIcon,
  Zap as LucideZapIcon,
  RefreshCw as LucideRefreshIcon,
  Pencil as LucideEditIcon,
  FileEdit as LucideFileEditIcon,
  FileDown as LucideFileReadIcon,
  Search as LucideSearchIcon,
  Wrench as LucideToolFallbackIcon,
  Sidebar as LucideSidebarIcon
} from 'lucide-react';

const FolderIcon = () => <AnimFolderIcon size={14} className="lucide-icon text-accent" style={{ marginRight: 6 }} />;
const FolderOpenIcon = () => <AnimFolderOpenIcon size={14} className="lucide-icon text-accent" style={{ marginRight: 6 }} />;
const FileIcon = () => <LucideFileIcon size={14} className="lucide-icon text-dim" style={{ marginRight: 6 }} />;
const StarIcon = ({ filled }) => <AnimStarIcon size={12} className="lucide-icon" style={{ marginRight: 8, color: filled ? 'var(--accent)' : 'var(--ink-faint)' }} fill={filled ? "var(--accent)" : "none"} />;
const PinIcon = () => <LucidePinIcon size={12} className="lucide-icon" />;
const TrashIcon = () => <AnimTrashIcon size={12} className="lucide-icon" />;
const MessageSquareIcon = () => <AnimMessageCircleIcon size={48} className="lucide-icon text-accent" style={{ marginBottom: 16 }} />;
const AlertIcon = () => <AnimTriangleAlertIcon size={16} className="lucide-icon text-warn" style={{ marginRight: 8 }} />;
const ZapIcon = () => <LucideZapIcon size={10} className="lucide-icon" style={{ marginRight: 4 }} />;
const XIcon = ({ size = 14 }) => <AnimXIcon size={size} className="lucide-icon" />;
const RefreshIcon = () => <LucideRefreshIcon size={12} className="lucide-icon" />;
const EditIcon = () => <LucideEditIcon size={12} className="lucide-icon" />;
const FileEditIcon = () => <LucideFileEditIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const FileReadIcon = () => <LucideFileReadIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const SearchIconAction = () => <LucideSearchIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const TerminalIcon = () => <AnimTerminalIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;
const CpuIcon = () => <LucideCpuIcon size={14} className="lucide-icon" style={{ color: 'var(--accent)' }} />;

const formatStepName = (step) => {
  if (!step) return 'Thinking...';
  const mapping = {
    'user_message_received': 'Received user message',
    'llm_call_initiated': 'Initiating LLM call...',
    'llm_call_completed': 'LLM call completed',
    'tool_call_started': 'Running tool...',
    'tool_call_completed': 'Tool execution finished',
    'execution_finished': 'Execution complete'
  };
  if (mapping[step]) return mapping[step];
  
  return step
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^./, str => str.toUpperCase())
    .trim();
};

const getToolDetails = (t) => {
  const toolName = t.toolName || '';
  const args = t.args || {};
  const status = t.status || 'started';
  
  let label = '';
  let Icon = null;
  
  // Custom Lucide SVG helpers
  const GlobeIcon = () => <AnimGlobeIcon size={14} className="lucide-icon text-accent" />;
  const FileTextIcon = () => <LucideFileIcon size={14} className="lucide-icon text-accent" />;
  const TerminalIcon = () => <AnimTerminalIcon size={14} className="lucide-icon text-accent" />;
  const EditIcon = () => <LucideFileEditIcon size={14} className="lucide-icon text-accent" />;
  const CpuIcon = () => <LucideCpuIcon size={14} className="lucide-icon text-accent" />;
  const ToolFallbackIcon = () => <LucideToolFallbackIcon size={14} className="lucide-icon text-accent" />;

  const isOngoing = status === 'started';

  switch (toolName) {
    case 'search_web':
    case 'web_search': {
      const q = args.query || args.Query || '';
      label = isOngoing ? `Searching web for "${q}"...` : `Searched web for "${q}"`;
      Icon = GlobeIcon;
      break;
    }
    case 'run_command': {
      const cmd = args.CommandLine || '';
      label = isOngoing ? `Executing terminal command \`${cmd}\`...` : `Executed command: \`${cmd}\``;
      Icon = TerminalIcon;
      break;
    }
    case 'read_file':
    case 'view_file': {
      const path = args.AbsolutePath || args.TargetFile || args.path || '';
      label = isOngoing ? `Reading file \`${path}\`...` : `Read file \`${path}\``;
      Icon = FileTextIcon;
      break;
    }
    case 'read_multiple': {
      const paths = args.paths || [];
      const count = paths.length;
      label = isOngoing ? `Reading ${count} files...` : `Read ${count} files`;
      Icon = FileTextIcon;
      break;
    }
    case 'replace_file_content':
    case 'write_to_file':
    case 'multi_replace_file_content': {
      const path = args.TargetFile || args.path || '';
      label = isOngoing ? `Writing/Editing file \`${path}\`...` : `Edited file \`${path}\``;
      Icon = EditIcon;
      break;
    }
    case 'delegate_task':
    case 'invoke_subagent': {
      const agentType = args.TypeName || args.agent_type || '';
      label = isOngoing ? `Spawning subagent: ${agentType}...` : `Delegated to subagent: ${agentType}`;
      Icon = CpuIcon;
      break;
    }
    default: {
      const niceName = toolName.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
      label = isOngoing ? `Running ${niceName}...` : `Finished ${niceName}`;
      Icon = ToolFallbackIcon;
    }
  }

  return { label, Icon };
};

// ── File Tree Node ───────────────────────────────────────────
function FileTreeNode({ node, onFileClick, expandedFolders }) {
  const isExpanded = expandedFolders.has(node.path);
  
  if (node.isDirectory) {
    return (
      <div className="file-tree-dir">
        <div 
          className={`file-tree-item file-tree-item--dir ${isExpanded ? 'expanded' : ''}`}
          onClick={() => onFileClick(node)}
        >
          <span className="file-tree-arrow">{isExpanded ? '▼' : '▶'}</span>
          <span className="file-tree-icon">
            {isExpanded ? <FolderOpenIcon /> : <FolderIcon />}
          </span>
          <span className="file-tree-name">{node.name}</span>
        </div>
        {isExpanded && node.children && (
          <div className="file-tree-children">
            {node.children.map((child, idx) => (
              <FileTreeNode 
                key={idx} 
                node={child} 
                onFileClick={onFileClick} 
                expandedFolders={expandedFolders}
              />
            ))}
          </div>
        )}
      </div>
    );
  } else {
    let sizeStr = '';
    if (node.size != null) {
      if (node.size < 1024) {
        sizeStr = `${node.size}B`;
      } else {
        sizeStr = `${(node.size / 1024).toFixed(1)}k`;
      }
    }
    
    return (
      <div 
        className="file-tree-item file-tree-item--file"
        onClick={() => onFileClick(node)}
      >
        <span className="file-tree-icon">
          <FileIcon />
        </span>
        <span className="file-tree-name">{node.name}</span>
        {sizeStr && <span className="file-tree-size">{sizeStr}</span>}
      </div>
    );
  }
}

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


export default function Chat({ wsConnected, messages, approval, sendMessage, approveTool, history, sending, currentSessionId, setCurrentSessionId, loading, thinking }) {
  const [input, setInput] = useState('');
  const [sessions, setSessions] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showThinkingLog, setShowThinkingLog] = useState(false);
  
  // Custom dialogs state
  const [renameSessionKey, setRenameSessionKey] = useState(null);
  const [renameTitleInput, setRenameTitleInput] = useState('');
  const [deleteSessionKey, setDeleteSessionKey] = useState(null);
  const [customAlert, setCustomAlert] = useState(null);
  
  // Workspace files states
  const [files, setFiles] = useState([]);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [workspacePath, setWorkspacePath] = useState('');
  const [showFiles, setShowFiles] = useState(true);
  const [showChats, setShowChats] = useState(true);
  const [expandedFolders, setExpandedFolders] = useState(new Set());
  const [previewFile, setPreviewFile] = useState(null);

  // Model info
  const [model, setModel] = useState('');

  // Collapse/Expand state for chats, messages, and files
  const [collapsedGroups, setCollapsedGroups] = useState({
    pinned: false,
    today: false,
    thisWeek: false,
    lastWeek: false,
    older: false,
  });
  const toggleGroup = (groupKey) => {
    setCollapsedGroups(prev => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  };

  const getAllFolderPaths = useCallback((nodes) => {
    let paths = [];
    const traverse = (n) => {
      if (n.isDirectory) {
        paths.push(n.path);
        if (n.children) {
          n.children.forEach(traverse);
        }
      }
    };
    nodes.forEach(traverse);
    return paths;
  }, []);

  const expandAllFolders = useCallback(() => {
    const paths = getAllFolderPaths(files);
    setExpandedFolders(new Set(paths));
  }, [files, getAllFolderPaths]);

  const collapseAllFolders = useCallback(() => {
    setExpandedFolders(new Set());
  }, []);

  const bottomRef = useRef(null);

  const loadSessions = useCallback(async () => {
    try {
      const data = await getSessions();
      setSessions(data || []);
    } catch (err) {
      console.error('Failed to load sessions:', err);
    }
  }, []);

  const loadFiles = useCallback(async () => {
    setLoadingFiles(true);
    try {
      const data = await getWorkspaceFiles();
      setFiles(data.files || []);
      setWorkspacePath(data.path || '');
    } catch (err) {
      console.error('Failed to load workspace files:', err);
    } finally {
      setLoadingFiles(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
    loadFiles();

    // Listen for session name updates from the agent
    const onSessionName = (e) => {
      loadSessions();
    };
    window.addEventListener('autark:session_name', onSessionName);

    // Fetch settings for model label
    const fetchSettings = async () => {
      try {
        const data = await getSettings();
        if (data.model) setModel(data.model);
      } catch {}
    };
    fetchSettings();
    return () => window.removeEventListener('autark:session_name', onSessionName);
  }, [loadSessions, loadFiles]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = useCallback(() => {
    if (!input.trim() || sending) return;
    const hist = history.map(h => ({ role: h.role, content: h.content }));
    sendMessage(input.trim(), hist);
    setInput('');
    setTimeout(loadSessions, 1000);
  }, [input, sendMessage, history, sending, loadSessions]);

  const handleVoiceResult = useCallback((transcript) => {
    if (transcript) {
      setInput(prev => prev ? prev + ' ' + transcript : transcript);
    }
  }, []);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleNewConversation = () => {
    const newId = 'w-' + Math.random().toString(36).slice(2, 10);
    setCurrentSessionId(newId);
  };

  const handleTogglePin = async (e, key, currentPin) => {
    e.stopPropagation();
    try {
      await updateSession(key, { pinned: !currentPin });
      loadSessions();
    } catch (err) {
      console.error(err);
    }
  };

  // Click handlers for dialogs
  const handleRenameClick = (e, key, currentTitle) => {
    e.stopPropagation();
    setRenameSessionKey(key);
    setRenameTitleInput(currentTitle);
  };

  const handleRenameConfirm = async () => {
    if (!renameSessionKey || !renameTitleInput.trim()) return;
    try {
      await updateSession(renameSessionKey, { title: renameTitleInput.trim() });
      setRenameSessionKey(null);
      loadSessions();
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteClick = (e, key) => {
    e.stopPropagation();
    setDeleteSessionKey(key);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteSessionKey) return;
    try {
      await deleteSession(deleteSessionKey);
      if (currentSessionId === deleteSessionKey) {
        const next = sessions.find(s => s.key !== deleteSessionKey);
        if (next) {
          setCurrentSessionId(next.key);
        } else {
          handleNewConversation();
        }
      }
      setDeleteSessionKey(null);
      loadSessions();
    } catch (err) {
      console.error(err);
    }
  };

  const toggleFolder = (path) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const handleFileClick = async (node) => {
    if (node.isDirectory) {
      toggleFolder(node.path);
      return;
    }
    try {
      const data = await getWorkspaceFile(node.path);
      setPreviewFile({ path: node.path, name: node.name, content: data.content, isImage: data.isImage });
    } catch (err) {
      setCustomAlert({ message: `Could not load file: ${err.message}`, title: "Error Loading File" });
    }
  };

  // Grouping sessions helper
  const groupSessions = (list) => {
    const pinned = [];
    const today = [];
    const thisWeek = [];
    const lastWeek = [];
    const older = [];
    
    const now = Date.now();
    const oneDay = 24 * 60 * 60 * 1000;
    const oneWeek = 7 * oneDay;
    const twoWeeks = 14 * oneDay;
    
    let filtered = list;
    if (searchQuery) {
      filtered = filtered.filter(s => s.title?.toLowerCase().includes(searchQuery.toLowerCase()) || s.key.toLowerCase().includes(searchQuery.toLowerCase()));
    }

    filtered.forEach(s => {
      if (s.pinned) {
        pinned.push(s);
        return;
      }
      const age = now - s.lastUpdated;
      if (age < oneDay) {
        today.push(s);
      } else if (age < oneWeek) {
        thisWeek.push(s);
      } else if (age < twoWeeks) {
        lastWeek.push(s);
      } else {
        older.push(s);
      }
    });
    
    return { pinned, today, thisWeek, lastWeek, older };
  };

  const grouped = groupSessions(sessions);
  const activeSession = sessions.find(s => s.key === currentSessionId);
  const activeSessionTitle = activeSession ? activeSession.title : 'New Conversation';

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

  const renderSessionItem = (s) => {
    const isActive = s.key === currentSessionId;
    return (
      <div 
        key={s.key} 
        className={`chat-item-row ${isActive ? 'active' : ''}`}
        onClick={() => setCurrentSessionId(s.key)}
      >
        <StarIcon filled={s.pinned} />
        <span className="chat-item-title">{s.title || s.key}</span>
        
        <div className="chat-item-actions">
          <button 
            className="chat-item-action-btn rename-btn" 
            title="Rename conversation"
            onClick={(e) => handleRenameClick(e, s.key, s.title || s.key)}
          >
            <EditIcon />
          </button>
          <button 
            className="chat-item-action-btn pin-btn" 
            title={s.pinned ? "Unpin conversation" : "Pin conversation"}
            onClick={(e) => handleTogglePin(e, s.key, s.pinned)}
          >
            <PinIcon />
          </button>
          <button 
            className="chat-item-action-btn delete-btn" 
            title="Delete conversation"
            onClick={(e) => handleDeleteClick(e, s.key)}
          >
            <TrashIcon />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="chat-layout">
      {/* Column 1: Conversations Sidebar */}
      <aside className={`chat-sidebar ${showChats ? '' : 'collapsed'}`}>
        <div className="chat-sidebar__header">
          <button className="new-chat-btn" onClick={handleNewConversation}>
            <span>+ New conversation</span>
            <kbd className="new-chat-kbd">Cmd+K</kbd>
          </button>
          
          <div className="search-wrapper">
            <input 
              type="text" 
              className="search-input" 
              placeholder="Filter conversations..." 
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="chat-sidebar-controls">
            <span style={{ color: 'var(--ink-faint)' }}>Groups:</span>
            <button 
              className="chat-sidebar-control-btn" 
              onClick={() => setCollapsedGroups({ pinned: false, today: false, thisWeek: false, lastWeek: false, older: false })}
            >
              Expand All
            </button>
            <span style={{ color: 'var(--hairline-soft)' }}>|</span>
            <button 
              className="chat-sidebar-control-btn" 
              onClick={() => setCollapsedGroups({ pinned: true, today: true, thisWeek: true, lastWeek: true, older: true })}
            >
              Collapse All
            </button>
          </div>
        </div>

        <div className="chat-list">
          {grouped.pinned.length > 0 && (
            <div className="chat-group">
              <div className="chat-group-title" onClick={() => toggleGroup('pinned')}>
                <span>★ PINNED</span>
                <span style={{ fontSize: '8px' }}>{collapsedGroups.pinned ? '▶' : '▼'}</span>
              </div>
              {!collapsedGroups.pinned && grouped.pinned.map(s => renderSessionItem(s))}
            </div>
          )}
          {grouped.today.length > 0 && (
            <div className="chat-group">
              <div className="chat-group-title" onClick={() => toggleGroup('today')}>
                <span>TODAY</span>
                <span style={{ fontSize: '8px' }}>{collapsedGroups.today ? '▶' : '▼'}</span>
              </div>
              {!collapsedGroups.today && grouped.today.map(s => renderSessionItem(s))}
            </div>
          )}
          {grouped.thisWeek.length > 0 && (
            <div className="chat-group">
              <div className="chat-group-title" onClick={() => toggleGroup('thisWeek')}>
                <span>THIS WEEK</span>
                <span style={{ fontSize: '8px' }}>{collapsedGroups.thisWeek ? '▶' : '▼'}</span>
              </div>
              {!collapsedGroups.thisWeek && grouped.thisWeek.map(s => renderSessionItem(s))}
            </div>
          )}
          {grouped.lastWeek.length > 0 && (
            <div className="chat-group">
              <div className="chat-group-title" onClick={() => toggleGroup('lastWeek')}>
                <span>LAST WEEK</span>
                <span style={{ fontSize: '8px' }}>{collapsedGroups.lastWeek ? '▶' : '▼'}</span>
              </div>
              {!collapsedGroups.lastWeek && grouped.lastWeek.map(s => renderSessionItem(s))}
            </div>
          )}
          {grouped.older.length > 0 && (
            <div className="chat-group">
              <div className="chat-group-title" onClick={() => toggleGroup('older')}>
                <span>OLDER</span>
                <span style={{ fontSize: '8px' }}>{collapsedGroups.older ? '▶' : '▼'}</span>
              </div>
              {!collapsedGroups.older && grouped.older.map(s => renderSessionItem(s))}
            </div>
          )}
        </div>


      </aside>

      {/* Column 2: Chat Pane */}
      <section className="chat-main">
        <header className="chat-header">
          <div className="chat-header__title-area" style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <button 
              className={`chats-toggle-btn ${showChats ? 'active' : ''}`}
              onClick={() => setShowChats(!showChats)}
              title={showChats ? "Collapse Chats" : "Expand Chats"}
            >
              <LucideSidebarIcon size={12} className="lucide-icon" />
            </button>
            <div>
              <h2 className="chat-header__title" style={{ margin: 0 }}>{activeSessionTitle}</h2>
              <span className="chat-header__subtitle">{messages.length} messages</span>
            </div>
          </div>
          <div className="chat-header-actions">
            <button 
              className={`files-toggle-btn ${showFiles ? 'active' : ''}`}
              onClick={() => setShowFiles(!showFiles)}
            >
              <FolderIcon /> Files
            </button>
          </div>
        </header>

        {/* Messages */}
        <div className="chat-messages-container">
          {loading && (
            <div className="chat-skeleton-container">
              <div className="chat-skeleton-item">
                <div className="skeleton-avatar"></div>
                <div className="skeleton-content">
                  <div className="skeleton-line" style={{ width: '30%' }}></div>
                  <div className="skeleton-line" style={{ width: '80%' }}></div>
                </div>
              </div>
              <div className="chat-skeleton-item reverse">
                <div className="skeleton-avatar"></div>
                <div className="skeleton-content">
                  <div className="skeleton-line" style={{ width: '20%' }}></div>
                  <div className="skeleton-line" style={{ width: '60%' }}></div>
                </div>
              </div>
            </div>
          )}
          {!loading && messages.length === 0 && (
            <div className="chat-empty-state">
              <MessageSquareIcon />
              <h1 className="chat-empty-title">How can I help you today?</h1>
              <p className="chat-empty-subtitle">I can assist with writing code, debugging, analyzing repository files, running build tools, and automating tasks.</p>
            </div>
          )}
          {!loading && messages.map((m, i) => (
            <div key={i} className={`message-row message-row--${(m.role === 'assistant' || m.role === 'intermediate') ? 'ai' : 'user'} ${m.role === 'intermediate' ? 'message-row--intermediate' : ''}`}>
              <div className="message-avatar">
                {(m.role === 'assistant' || m.role === 'intermediate') ? 'A' : 'Y'}
              </div>
              <div className="message-body">
                <header className="message-header" style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
                  <span className="message-author">{(m.role === 'assistant' || m.role === 'intermediate') ? 'Autark' : 'You'}</span>
                  {m.role === 'intermediate' && <span className="thought-badge">THOUGHTS</span>}
                  <span className="message-time" style={{ marginRight: 'auto' }}>
                    {m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '02:05 PM'}
                  </span>
                </header>
                <div className="message-content">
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
                  {m.streaming && <span className="streaming-cursor" />}
                </div>
              </div>
            </div>
          ))}

          {approval && (
            <ToolApproval 
              approval={approval} 
              onApprove={() => approveTool(true)} 
              onDeny={() => approveTool(false)} 
            />
          )}


          {thinking && thinking.length > 0 && (
            <div className={`thinking-log-container ${showThinkingLog ? 'expanded' : 'collapsed'}`}>
              <div 
                className="thinking-log-header" 
                onClick={() => setShowThinkingLog(!showThinkingLog)}
              >
                <CpuIcon />
                <span style={{ flex: 1, marginLeft: 8 }}>AGENT ACTIONS & TOOL STEPS ({thinking.length})</span>
                <span className="toggle-icon">{showThinkingLog ? '▼' : '▶'}</span>
              </div>
              <div className="thinking-log-body">
                <div className="thinking-timeline">
                  {thinking.map((t, idx) => {
                    const { label, Icon } = getToolDetails(t);
                    const isFailed = t.status === 'failed';
                    const isOngoing = t.status === 'started';
                    return (
                      <div key={idx} className={`thinking-timeline-item ${isFailed ? 'failed' : ''}`}>
                        <div className="thinking-timeline-badge">
                          {isOngoing ? (
                            <span className="thinking-timeline-dot ongoing" />
                          ) : isFailed ? (
                            <span className="thinking-timeline-dot failed" />
                          ) : (
                            <span className="thinking-timeline-dot completed" />
                          )}
                        </div>
                        <div className="thinking-timeline-content">
                          <div className="thinking-timeline-header">
                            <span className="thinking-timeline-icon-wrapper">
                              {Icon && <Icon />}
                            </span>
                            <span className="thinking-timeline-name">{label}</span>
                          </div>
                          {t.error && (
                            <div className="thinking-timeline-error">
                              Error: {t.error}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Input */}
        <div className="chat-input-container">
          <div className="chat-input-wrapper">
            <textarea
              className="chat-input-textarea"
              rows="1"
              placeholder={`Message Autark...`}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <div className="chat-input-toolbar">
              <div className="toolbar-left">
                <button className="toolbar-btn" title="Add attachment">
                  <AnimPaperclipIcon size={16} className="lucide-icon" />
                </button>
                
                <VoiceInput onResult={handleVoiceResult} />
                
                <div className="toolbar-indicator" title="Active AI model">
                  <ZapIcon />
                  <span className="indicator-label">{model.length > 20 ? model.slice(0, 17) + '...' : model}</span>
                  <span className="indicator-arrow">▼</span>
                </div>
              </div>
              
              <div className="toolbar-right">
                <span className={`online-dot ${wsConnected ? 'online' : 'offline'}`}></span>
                <button 
                  className="send-arrow-btn" 
                  onClick={handleSend} 
                  disabled={!input.trim() || sending}
                >
                  <AnimSendIcon size={14} className="lucide-icon" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Column 3: Workspace Sidebar */}
      <aside className={`workspace-sidebar ${showFiles ? '' : 'collapsed'}`}>
        <header className="workspace-header">
          <span className="workspace-title">WORKSPACE</span>
          <span className="workspace-branch">MAIN</span>
          
          <div className="workspace-actions">
            <button 
              className="workspace-action-btn" 
              onClick={expandAllFolders} 
              title="Expand all folders"
              style={{ fontSize: '12px', width: 'auto', padding: '0 4px', fontFamily: 'var(--font-mono)' }}
            >
              [+]
            </button>
            <button 
              className="workspace-action-btn" 
              onClick={collapseAllFolders} 
              title="Collapse all folders"
              style={{ fontSize: '12px', width: 'auto', padding: '0 4px', marginRight: '4px', fontFamily: 'var(--font-mono)' }}
            >
              [-]
            </button>
            <button className="workspace-action-btn" onClick={loadFiles} title="Refresh file tree">
              <RefreshIcon />
            </button>
            <button className="workspace-action-btn" onClick={() => setShowFiles(false)} title="Close panel">
              <XIcon size={12} />
            </button>
          </div>
        </header>
        
        <div className="workspace-tree">
          {loadingFiles ? (
            <div className="workspace-empty">Loading files...</div>
          ) : files.length === 0 ? (
            <div className="workspace-empty">No files found in this workspace.</div>
          ) : (
            files.map((node, i) => (
              <FileTreeNode 
                key={i} 
                node={node} 
                onFileClick={handleFileClick} 
                expandedFolders={expandedFolders}
              />
            ))
          )}
        </div>
      </aside>

      {/* File Preview Modal */}
      {previewFile && (
        <div className="file-preview-overlay" onClick={() => setPreviewFile(null)}>
          <div className="file-preview-modal" onClick={e => e.stopPropagation()}>
            <header className="file-preview-header">
              <span className="file-preview-title">
                <FileIcon />
                {previewFile.name} 
                <span className="file-preview-path">({previewFile.path})</span>
              </span>
              <div className="file-preview-actions">
                {!previewFile.isImage && previewFile.content !== '' && (
                  <button 
                    className="file-preview-copy" 
                    onClick={(e) => {
                      navigator.clipboard.writeText(previewFile.content);
                      const btn = e.target;
                      btn.textContent = 'Copied!';
                      setTimeout(() => { btn.textContent = 'Copy Content'; }, 2000);
                    }}
                  >
                    Copy Content
                  </button>
                )}
                <button className="file-preview-close" onClick={() => setPreviewFile(null)}>
                  <XIcon size={16} />
                </button>
              </div>
            </header>
            <div className="file-preview-body">
              {previewFile.isImage ? (
                <div className="image-preview-container">
                  <img src={previewFile.content} alt={previewFile.name} className="file-preview-img" />
                </div>
              ) : previewFile.content === '' ? (
                <div className="file-preview-empty">File is empty</div>
              ) : (
                <pre><code>{previewFile.content}</code></pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom Rename Modal */}
      {renameSessionKey && (
        <div className="custom-modal-overlay" onClick={() => setRenameSessionKey(null)}>
          <div className="custom-modal-card" onClick={e => e.stopPropagation()}>
            <div className="custom-modal-header">
              <h3>Rename Conversation</h3>
              <button className="custom-modal-close-btn" onClick={() => setRenameSessionKey(null)}>
                <XIcon size={16} />
              </button>
            </div>
            <div className="custom-modal-body">
              <input
                type="text"
                className="custom-modal-input"
                value={renameTitleInput}
                onChange={e => setRenameTitleInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleRenameConfirm();
                }}
                autoFocus
              />
            </div>
            <div className="custom-modal-footer">
              <button className="custom-modal-btn cancel" onClick={() => setRenameSessionKey(null)}>Cancel</button>
              <button className="custom-modal-btn confirm" onClick={handleRenameConfirm}>Rename</button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Delete Confirmation Modal */}
      {deleteSessionKey && (
        <div className="custom-modal-overlay" onClick={() => setDeleteSessionKey(null)}>
          <div className="custom-modal-card" onClick={e => e.stopPropagation()}>
            <div className="custom-modal-header">
              <h3>Delete Conversation</h3>
              <button className="custom-modal-close-btn" onClick={() => setDeleteSessionKey(null)}>
                <XIcon size={16} />
              </button>
            </div>
            <div className="custom-modal-body">
              <p>Are you sure you want to permanently delete this conversation?</p>
            </div>
            <div className="custom-modal-footer">
              <button className="custom-modal-btn cancel" onClick={() => setDeleteSessionKey(null)}>Cancel</button>
              <button className="custom-modal-btn delete" onClick={handleDeleteConfirm}>Delete</button>
            </div>
          </div>
        </div>
      )}

      {customAlert && (
        <CustomAlert
          message={customAlert.message}
          title={customAlert.title}
          onClose={() => setCustomAlert(null)}
        />
      )}
    </div>
  );
}
