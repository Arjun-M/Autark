import { useState, useEffect, useCallback } from 'react';
import { getSettings, updateSettings } from '../api';
import CustomAlert from '../components/CustomAlert';

const TIMEZONES = [
  'UTC', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Moscow',
  'Asia/Dubai', 'Asia/Kolkata', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Seoul',
  'Australia/Sydney', 'Pacific/Auckland',
];

const BASE_URL = '/api';

async function apiReq(path, opts = {}) {
  const token = localStorage.getItem('autark_token') || '';
  const headers = { ...opts.headers };
  if (opts.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, { headers, ...opts });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', 'dark');
  localStorage.setItem('autark_theme', 'dark');
}

function validateCron(schedule) {
  if (!schedule || typeof schedule !== 'string') return false;
  const parts = schedule.trim().split(/\s+/);
  if (parts.length !== 5 && parts.length !== 6) return false;

  const validateField = (field, min, max) => {
    if (field === '*' || field === '?') return true;
    
    const listParts = field.split(',');
    for (const part of listParts) {
      if (!part) return false;
      
      const stepParts = part.split('/');
      if (stepParts.length > 2) return false;
      
      const range = stepParts[0];
      const step = stepParts[1];
      
      if (step !== undefined) {
        if (!/^\d+$/.test(step)) return false;
        const sVal = parseInt(step, 10);
        if (sVal <= 0) return false;
      }
      
      if (range === '*') {
        continue;
      }
      
      const rangeParts = range.split('-');
      if (rangeParts.length > 2) return false;
      
      for (const val of rangeParts) {
        if (!val) return false;
        if (/^\d+$/.test(val)) {
          const v = parseInt(val, 10);
          if (v < min || v > max) return false;
        } else {
          const lower = val.toLowerCase();
          const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
          const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
          if (!months.includes(lower) && !days.includes(lower)) return false;
        }
      }
    }
    return true;
  };

  const offset = parts.length === 6 ? 1 : 0;
  if (parts.length === 6) {
    if (!validateField(parts[0], 0, 59)) return false;
  }
  
  if (!validateField(parts[offset + 0], 0, 59)) return false;
  if (!validateField(parts[offset + 1], 0, 23)) return false;
  if (!validateField(parts[offset + 2], 1, 31)) return false;
  if (!validateField(parts[offset + 3], 1, 12)) return false;
  if (!validateField(parts[offset + 4], 0, 7)) return false;

  return true;
}

export default function Settings() {
  const [activeSubTab, setActiveSubTab] = useState('config');
  const [settings, setSettings] = useState({});
  const [timezone, setTimezone] = useState(() => localStorage.getItem('autark_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  const [gatewayPort, setGatewayPort] = useState(18790);
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(true);
  const [heartbeatInterval, setHeartbeatInterval] = useState(1800);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [customAlert, setCustomAlert] = useState(null);

  // Local state for dynamic settings lists
  const [tasks, setTasks] = useState([]);
  const [newTaskName, setNewTaskName] = useState('');
  const [newTaskSchedule, setNewTaskSchedule] = useState('');
  const [newTaskSystemPrompt, setNewTaskSystemPrompt] = useState('');
  const [logs, setLogs] = useState([]);
  const [editingTask, setEditingTask] = useState(null);
  const [editTaskName, setEditTaskName] = useState('');
  const [editTaskSchedule, setEditTaskSchedule] = useState('');
  const [editTaskSystemPrompt, setEditTaskSystemPrompt] = useState('');
  const [heartbeat, setHeartbeat] = useState(null);
  const [usageEntries, setUsageEntries] = useState([]);
  const [usageFilter, setUsageFilter] = useState('all'); // 'all' | '24h' | '7d' | '30d'
  const [usageGroupBy, setUsageGroupBy] = useState('day'); // 'hour' | 'day' | 'week'
  const [usageModel, setUsageModel] = useState('all');
  const [usageChannel, setUsageChannel] = useState('all');
  const [usagePage, setUsagePage] = useState(0);
  const USAGE_PAGE_SIZE = 20;

  // New configuration states
  const [modelPresets, setModelPresets] = useState({});
  const [modelPreset, setModelPreset] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiBase, setApiBase] = useState('');

  // Add states for new preset creation
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [newPresetId, setNewPresetId] = useState('');
  const [newPresetModel, setNewPresetModel] = useState('');
  const [newPresetProvider, setNewPresetProvider] = useState('openai');
  const [newPresetKey, setNewPresetKey] = useState('');
  const [newPresetBase, setNewPresetBase] = useState('');
  const [newPresetMaxTokens, setNewPresetMaxTokens] = useState(8192);
  const [newPresetTemp, setNewPresetTemp] = useState(0.1);

  // States for editing preset
  const [editingPreset, setEditingPreset] = useState(null); // stores the original preset ID string
  const [editPresetId, setEditPresetId] = useState('');
  const [editPresetModel, setEditPresetModel] = useState('');
  const [editPresetProvider, setEditPresetProvider] = useState('openai');
  const [editPresetKey, setEditPresetKey] = useState('');
  const [editPresetBase, setEditPresetBase] = useState('');
  const [editPresetMaxTokens, setEditPresetMaxTokens] = useState(8192);
  const [editPresetTemp, setEditPresetTemp] = useState(0.1);

  const showAlert = (message, title = "System Notification") => {
    setCustomAlert({ title, message });
  };

  // Load configuration and settings
  const loadConfigData = useCallback(async () => {
    try {
      const [cfg, s] = await Promise.all([
        apiReq('/config').catch(() => ({})),
        getSettings().catch(() => ({})),
      ]);
      setGatewayPort(cfg?.gateway?.port ?? 18790);
      setHeartbeatEnabled(cfg?.gateway?.heartbeat?.enabled ?? true);
      setHeartbeatInterval(cfg?.gateway?.heartbeat?.intervalS ?? 1800);
      setModelPresets(cfg?.modelPresets || {});
      setModelPreset(s?.modelPreset || '');
      setModel(s?.model || '');
      setApiKey(s?.apiKey || '');
      setApiBase(s?.apiBase || '');
      setSettings(s);
    } catch {}
  }, []);

  useEffect(() => {
    loadConfigData();
    applyTheme();
  }, [loadConfigData]);

  // Tasks (CRON) API actions
  const loadTasks = async () => {
    try {
      const data = await apiReq('/tasks');
      setTasks(data || []);
    } catch {}
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    const name = newTaskName.trim();
    const schedule = newTaskSchedule.trim();
    const systemPrompt = newTaskSystemPrompt.trim();

    if (!name) {
      showAlert("Task name is required");
      return;
    }
    if (!schedule) {
      showAlert("Cron schedule is required");
      return;
    }
    if (!validateCron(schedule)) {
      showAlert("Invalid cron schedule expression format. Must be a valid 5 or 6 field expression (e.g. * * * * * or 0 0 * * *).");
      return;
    }
    if (!systemPrompt) {
      showAlert("System prompt is required");
      return;
    }

    try {
      await apiReq('/tasks', {
        method: 'POST',
        body: JSON.stringify({ name, schedule, systemPrompt })
      });
      setNewTaskName('');
      setNewTaskSchedule('');
      setNewTaskSystemPrompt('');
      loadTasks();
    } catch (err) {
      showAlert(`Failed to create task: ${err.message}`);
    }
  };

  const handleDeleteTask = async (id) => {
    try {
      await apiReq(`/tasks/${id}`, { method: 'DELETE' });
      loadTasks();
    } catch (err) {
      showAlert(`Failed to delete task: ${err.message}`);
    }
  };

  const handleUpdateTask = async (e) => {
    e.preventDefault();
    if (!editingTask) return;
    const name = editTaskName.trim();
    const schedule = editTaskSchedule.trim();
    const systemPrompt = editTaskSystemPrompt.trim();

    if (!name) {
      showAlert("Task name is required");
      return;
    }
    if (!schedule) {
      showAlert("Cron schedule is required");
      return;
    }
    if (!validateCron(schedule)) {
      showAlert("Invalid cron schedule expression format. Must be a valid 5 or 6 field expression.");
      return;
    }
    if (!systemPrompt) {
      showAlert("System prompt is required");
      return;
    }

    try {
      await apiReq(`/tasks/${editingTask.id}`, {
        method: 'PUT',
        body: JSON.stringify({ name, schedule, systemPrompt })
      });
      setEditingTask(null);
      loadTasks();
    } catch (err) {
      showAlert(`Failed to update task: ${err.message}`);
    }
  };

  // Logs and heartbeat loader
  const loadHeartbeat = async () => {
    try {
      const data = await apiReq('/heartbeat');
      setHeartbeat(data);
      if (data.logs) {
        setLogs(data.logs);
      }
    } catch {}
  };

  const loadUsageRaw = async () => {
    try {
      const data = await apiReq('/usage/raw');
      setUsageEntries(Array.isArray(data.entries) ? data.entries : []);
    } catch {}
  };

  // Poll tasks, logs or usage when active tab changes
  useEffect(() => {
    if (activeSubTab === 'cron') {
      loadTasks();
    } else if (activeSubTab === 'logs') {
      loadHeartbeat();
      const intv = setInterval(loadHeartbeat, 3000);
      return () => clearInterval(intv);
    } else if (activeSubTab === 'usage') {
      loadUsageRaw();
      loadHeartbeat();
      const intv = setInterval(loadUsageRaw, 10000);
      return () => clearInterval(intv);
    }
  }, [activeSubTab]);

  const handleAddPreset = (e) => {
    e.preventDefault();
    const id = newPresetId.trim();
    const modelName = newPresetModel.trim();
    if (!id || !modelName) {
      showAlert('Preset ID and Model Name are required.');
      return;
    }
    if (modelPresets[id]) {
      showAlert('A preset with this ID already exists.');
      return;
    }
    const updated = {
      ...modelPresets,
      [id]: {
        model: modelName,
        provider: newPresetProvider,
        apiKey: newPresetKey.trim() || null,
        apiBase: newPresetBase.trim() || null,
        maxTokens: parseInt(newPresetMaxTokens) || 8192,
        temperature: parseFloat(newPresetTemp) || 0.1
      }
    };
    setModelPresets(updated);
    // Reset fields
    setNewPresetId('');
    setNewPresetModel('');
    setNewPresetProvider('openai');
    setNewPresetKey('');
    setNewPresetBase('');
    setNewPresetMaxTokens(8192);
    setNewPresetTemp(0.1);
    setShowAddPreset(false);
    showAlert(`Preset "${id}" added locally. Click "Save Config" to apply changes permanently.`);
  };

  const handleUpdatePreset = (e) => {
    e.preventDefault();
    const id = editPresetId.trim();
    const modelName = editPresetModel.trim();
    if (!id || !modelName) {
      showAlert('Preset ID and Model Name are required.');
      return;
    }
    if (id !== editingPreset && modelPresets[id]) {
      showAlert('A preset with this ID already exists.');
      return;
    }

    const updated = { ...modelPresets };
    if (id !== editingPreset) {
      delete updated[editingPreset];
      if (modelPreset === editingPreset) {
        setModelPreset(id);
      }
    }

    updated[id] = {
      model: modelName,
      provider: editPresetProvider,
      apiKey: editPresetKey.trim() || null,
      apiBase: editPresetBase.trim() || null,
      maxTokens: parseInt(editPresetMaxTokens) || 8192,
      temperature: parseFloat(editPresetTemp) || 0.1
    };

    setModelPresets(updated);
    setEditingPreset(null);
    showAlert(`Preset "${id}" updated locally. Click "Save Config" to apply changes permanently.`);
  };

  const handleDeletePreset = (id) => {
    const updated = { ...modelPresets };
    delete updated[id];
    setModelPresets(updated);
    if (modelPreset === id) {
      setModelPreset('');
    }
    showAlert(`Preset "${id}" removed locally. Click "Save Config" to apply changes permanently.`);
  };

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    setError('');

    localStorage.setItem('autark_timezone', timezone);

    try {
      await updateSettings({ 
        timezone, 
        theme: 'dark',
        modelPreset: modelPreset || null,
        model: model || 'gpt-4o',
        apiKey: apiKey || null,
        apiBase: apiBase || null
      });

      // Fetch current config to merge the new port without overwriting other config fields
      const currentConfig = await apiReq('/config').catch(() => ({}));
      const merged = {
        ...currentConfig,
        gateway: {
          ...(currentConfig.gateway || {}),
          port: gatewayPort,
          heartbeat: {
            enabled: heartbeatEnabled,
            intervalS: heartbeatInterval,
          }
        },
        modelPresets: modelPresets
      };

      await apiReq('/config', {
        method: 'PUT',
        body: JSON.stringify(merged),
      });

      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      setError(e.message);
    }
    setSaving(false);
  };

  return (
    <div className="settings-layout-wrapper">
      {/* Sub Sidebar */}
      <aside className="settings-sub-sidebar">
        <div className="settings-sidebar-header">
          AUTARK CONFIG
        </div>
        <div className="settings-sidebar-menu">
          {[
            { id: 'cron', label: 'Cron' },
            { id: 'logs', label: 'Logs' },
            { id: 'config', label: 'Config & Keys' },
            { id: 'usage', label: 'Token Usage' },
          ].map(item => (
            <button
              key={item.id}
              className={`settings-menu-item ${activeSubTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveSubTab(item.id)}
            >
              {item.label.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="settings-sidebar-footer">
          <div className="sys-metric">System: Gateway Status: Active</div>
          <div className="sys-metric">Active Sessions: {settings.sessions ?? 0}</div>
          
          <button className="sidebar-action-btn" onClick={() => showAlert('WebUI Gateway is running.')}>
            RESTART GATEWAY
          </button>
          <button className="sidebar-action-btn" onClick={() => showAlert('Autark is up to date.')}>
            UPDATE AUTARK
          </button>
          
          <div className="sidebar-footer-brand">
            <div>AUTARK</div>
            <div>v0.2.0</div>
          </div>
        </div>
      </aside>

      {/* Main Area */}
      <div className="settings-sub-main">
        {/* LOGS SUBTAB */}
        {activeSubTab === 'logs' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">System Logs</span>
              <button className="settings-action-btn" onClick={loadHeartbeat}>REFRESH LOGS</button>
            </header>
            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Real-Time Gateway Logs</h3>
                  <p className="settings-card-desc">Stdout output streams from the server.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="log-terminal">
                  {logs.length === 0 ? (
                    <div className="log-line">No recent logs recorded.</div>
                  ) : (
                    logs.map((log, idx) => (
                      <div key={idx} className="log-line">
                        <span className="log-ts">[{log.timestamp}]</span>
                        <span className={`log-level log-level-${log.level}`}>{log.level}</span>
                        <span>{log.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* CRON SUBTAB */}
        {activeSubTab === 'cron' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">Scheduled Cron Tasks</span>
            </header>
            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Add New Cron Subscription</h3>
                  <p className="settings-card-desc">Subscribe to background job intervals.</p>
                </div>
              </div>
              <form onSubmit={handleCreateTask} className="settings-card-body">
                <div className="settings-input-group">
                  <span className="settings-input-label">Task Name</span>
                  <input className="settings-input" placeholder="database-cleanup" value={newTaskName} onChange={e => setNewTaskName(e.target.value)} />
                </div>
                <div className="settings-input-group">
                  <span className="settings-input-label">Cron Schedule (e.g. * * * * *)</span>
                  <input className="settings-input" placeholder="0 0 * * *" value={newTaskSchedule} onChange={e => setNewTaskSchedule(e.target.value)} />
                </div>
                <div className="settings-input-group">
                  <span className="settings-input-label">System Prompt</span>
                  <textarea 
                    className="settings-input" 
                    style={{ minHeight: '80px', fontFamily: 'inherit', resize: 'vertical' }}
                    placeholder="Analyze workspace files and list files that require clean up..." 
                    value={newTaskSystemPrompt} 
                    onChange={e => setNewTaskSystemPrompt(e.target.value)} 
                  />
                </div>
                <button type="submit" className="settings-action-btn" style={{ alignSelf: 'flex-start', marginTop: 10 }}>
                  ADD CRON TASK
                </button>
              </form>
            </div>

            <div className="settings-card">
              <h3 className="settings-card-title">Active Cron Tasks ({tasks.length})</h3>
              <div style={{ marginTop: 15 }}>
                {tasks.length === 0 ? (
                  <p className="settings-card-desc">No active scheduled cron tasks.</p>
                ) : (
                  tasks.map(task => (
                    <div key={task.id} className="webhook-row">
                      <div className="webhook-left">
                        <div className="webhook-name-area">
                          <span className="webhook-name">{task.name}</span>
                          <span className="webhook-badge-channel">{task.schedule}</span>
                        </div>
                        <div className="cron-prompt-preview" style={{ fontSize: '0.85em', color: '#8892b0', marginTop: '4px', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
                          <strong>System Prompt:</strong> {task.systemPrompt}
                        </div>
                        <span className="webhook-desc" style={{ marginTop: '4px', display: 'block' }}>
                          ID: {task.id} • Created: {new Date(task.createdAt || Date.now()).toLocaleString()}{task.lastRun ? ` • Last Run: ${new Date(task.lastRun).toLocaleString()}` : ''}
                        </span>
                      </div>
                      <div className="webhook-actions" style={{ display: 'flex', gap: '8px' }}>
                        <button className="webhook-btn-trash" style={{ color: 'var(--accent)' }} onClick={() => {
                          setEditingTask(task);
                          setEditTaskName(task.name);
                          setEditTaskSchedule(task.schedule);
                          setEditTaskSystemPrompt(task.systemPrompt);
                        }} title="Edit Task">
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" />
                          </svg>
                        </button>
                        <button className="webhook-btn-trash" onClick={() => handleDeleteTask(task.id)} title="Delete Task">
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* USAGE SUBTAB */}
        {activeSubTab === 'usage' && (() => {
          // ─── Data helpers ─────────────────────────────────────────────
          const now = Date.now();
          const ranges = { '24h': 86400000, '7d': 604800000, '30d': 2592000000 };
          const filtered = usageEntries.filter(e => {
            if (usageFilter !== 'all' && now - e.timestamp > ranges[usageFilter]) return false;
            if (usageModel !== 'all' && e.model !== usageModel) return false;
            if (usageChannel !== 'all' && e.channel !== usageChannel) return false;
            return true;
          });

          const allModels = [...new Set(usageEntries.map(e => e.model || 'unknown'))];
          const allChannels = [...new Set(usageEntries.map(e => e.channel || 'unknown'))];

          const totals = filtered.reduce((acc, e) => ({
            prompt: acc.prompt + (e.promptTokens || 0),
            completion: acc.completion + (e.completionTokens || 0),
            cached: acc.cached + (e.cachedTokens || 0),
            calls: acc.calls + 1,
          }), { prompt: 0, completion: 0, cached: 0, calls: 0 });

          const totalTok = totals.prompt + totals.completion;

          // Group by day/hour for bar chart
          const bucketKey = (ts) => {
            const d = new Date(ts);
            if (usageGroupBy === 'hour') return `${d.toLocaleDateString()} ${d.getHours()}:00`;
            if (usageGroupBy === 'week') {
              const wStart = new Date(d);
              wStart.setDate(d.getDate() - d.getDay());
              return wStart.toLocaleDateString();
            }
            return d.toLocaleDateString();
          };

          const buckets = {};
          filtered.forEach(e => {
            const k = bucketKey(e.timestamp);
            if (!buckets[k]) buckets[k] = { prompt: 0, completion: 0, cached: 0, calls: 0 };
            buckets[k].prompt += e.promptTokens || 0;
            buckets[k].completion += e.completionTokens || 0;
            buckets[k].cached += e.cachedTokens || 0;
            buckets[k].calls += 1;
          });
          const bucketKeys = Object.keys(buckets).sort();
          const maxBucket = Math.max(...bucketKeys.map(k => buckets[k].prompt + buckets[k].completion), 1);

          // Bar chart SVG
          const BAR_W = 600; const BAR_H = 120; const BAR_PAD = 6;
          const bw = bucketKeys.length > 0 ? Math.max(4, Math.floor((BAR_W - BAR_PAD) / bucketKeys.length) - BAR_PAD) : 20;

          // Donut chart
          const donutData = [
            { label: 'Prompt', val: totals.prompt, color: 'var(--accent)' },
            { label: 'Completion', val: totals.completion, color: 'var(--good)' },
            { label: 'Cached', val: totals.cached, color: 'var(--warn)' },
          ].filter(d => d.val > 0);
          const donutTotal = donutData.reduce((s, d) => s + d.val, 0) || 1;
          let donutAngle = -90;
          const donutSlices = donutData.map(d => {
            const pct = d.val / donutTotal;
            const deg = pct * 360;
            const start = donutAngle;
            donutAngle += deg;
            return { ...d, pct, start, deg };
          });
          const polarToXY = (cx, cy, r, deg) => ({
            x: cx + r * Math.cos((deg * Math.PI) / 180),
            y: cy + r * Math.sin((deg * Math.PI) / 180),
          });
          const makeArc = (cx, cy, r, startDeg, endDeg) => {
            const s = polarToXY(cx, cy, r, startDeg);
            const e = polarToXY(cx, cy, r, endDeg);
            const large = (endDeg - startDeg) > 180 ? 1 : 0;
            return `M ${cx} ${cy} L ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y} Z`;
          };

          // Paginated call log
          const pageEntries = [...filtered].reverse().slice(usagePage * USAGE_PAGE_SIZE, (usagePage + 1) * USAGE_PAGE_SIZE);
          const totalPages = Math.ceil(filtered.length / USAGE_PAGE_SIZE);

          const fmtN = n => (n || 0).toLocaleString();
          const fmtDate = ts => new Date(ts).toLocaleString();
          const pill = (col, txt) => (
            <span style={{ fontSize: '9px', padding: '2px 6px', borderRadius: 2, background: col + '22', color: col, border: `1px solid ${col}44`, letterSpacing: '0.5px', textTransform: 'uppercase' }}>{txt}</span>
          );

          const filterBtn = (val, label) => (
            <button key={val} onClick={() => { setUsageFilter(val); setUsagePage(0); }} style={{ fontSize: '10px', padding: '4px 10px', background: usageFilter === val ? 'var(--accent)' : 'transparent', color: usageFilter === val ? 'var(--bg-deep)' : 'var(--ink-dim)', border: '1px solid', borderColor: usageFilter === val ? 'var(--accent)' : 'var(--hairline)', cursor: 'pointer', fontFamily: 'inherit', letterSpacing: '0.5px' }}>{label}</button>
          );

          return (
            <div>
              <header className="settings-content-header">
                <span className="settings-content-title">Token Usage Analytics</span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="settings-action-btn" style={{ fontSize: '10px' }} onClick={() => { loadUsageRaw(); loadHeartbeat(); }}>REFRESH</button>
                </div>
              </header>

              {/* ── Filters ─────────────────────────────────────────── */}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: 2 }}>
                  {filterBtn('all', 'All Time')}
                  {filterBtn('30d', '30 Days')}
                  {filterBtn('7d', '7 Days')}
                  {filterBtn('24h', '24 Hours')}
                </div>
                <select value={usageGroupBy} onChange={e => setUsageGroupBy(e.target.value)} className="settings-select" style={{ fontSize: '10px', padding: '4px 8px', minWidth: 90 }}>
                  <option value="hour">By Hour</option>
                  <option value="day">By Day</option>
                  <option value="week">By Week</option>
                </select>
                <select value={usageModel} onChange={e => { setUsageModel(e.target.value); setUsagePage(0); }} className="settings-select" style={{ fontSize: '10px', padding: '4px 8px', minWidth: 110 }}>
                  <option value="all">All Models</option>
                  {allModels.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
                <select value={usageChannel} onChange={e => { setUsageChannel(e.target.value); setUsagePage(0); }} className="settings-select" style={{ fontSize: '10px', padding: '4px 8px', minWidth: 110 }}>
                  <option value="all">All Channels</option>
                  {allChannels.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <span style={{ fontSize: '10px', color: 'var(--ink-faint)', marginLeft: 'auto' }}>
                  {filtered.length} calls in view
                </span>
              </div>

              {/* ── KPI Row ─────────────────────────────────────────── */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
                {[
                  { label: 'Total Calls', val: fmtN(totals.calls), color: 'var(--accent)' },
                  { label: 'Prompt Tokens', val: fmtN(totals.prompt), color: 'var(--accent)' },
                  { label: 'Completion Tokens', val: fmtN(totals.completion), color: 'var(--good)' },
                  { label: 'Cached Tokens', val: fmtN(totals.cached), color: 'var(--warn)' },
                ].map(({ label, val, color }) => (
                  <div key={label} style={{ background: 'var(--panel)', border: '1px solid var(--hairline)', padding: '14px 16px' }}>
                    <div style={{ fontSize: '10px', color: 'var(--ink-dim)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>{label}</div>
                    <div style={{ fontSize: '22px', fontWeight: 'bold', color, fontVariantNumeric: 'tabular-nums' }}>{val}</div>
                  </div>
                ))}
              </div>

              {/* ── Bar Chart + Donut ────────────────────────────────── */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 220px', gap: 12, marginBottom: 16 }}>
                {/* Bar chart */}
                <div className="settings-card" style={{ overflow: 'hidden' }}>
                  <div className="settings-card-header">
                    <div>
                      <h3 className="settings-card-title">Token Volume Over Time</h3>
                      <p className="settings-card-desc">Stacked prompt + completion tokens per bucket</p>
                    </div>
                  </div>
                  <div style={{ padding: '12px 16px 16px' }}>
                    {bucketKeys.length === 0 ? (
                      <div style={{ height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-faint)', fontSize: 12 }}>No data in range</div>
                    ) : (
                      <div style={{ overflowX: 'auto' }}>
                        <svg width={Math.max(BAR_W, bucketKeys.length * (bw + BAR_PAD))} height={BAR_H + 30} style={{ display: 'block' }}>
                          {/* Gridlines */}
                          {[0.25, 0.5, 0.75, 1].map(f => (
                            <line key={f} x1={0} y1={BAR_H * (1 - f)} x2={BAR_W} y2={BAR_H * (1 - f)}
                              stroke="var(--hairline)" strokeWidth={0.5} strokeDasharray="3,3" />
                          ))}
                          {bucketKeys.map((k, i) => {
                            const x = i * (bw + BAR_PAD) + BAR_PAD / 2;
                            const b = buckets[k];
                            const promptH = Math.round((b.prompt / maxBucket) * BAR_H);
                            const completionH = Math.round((b.completion / maxBucket) * BAR_H);
                            const cachedH = Math.round((b.cached / maxBucket) * BAR_H);
                            return (
                              <g key={k}>
                                <rect x={x} y={BAR_H - promptH} width={bw} height={promptH} fill="var(--accent)" opacity={0.8} />
                                <rect x={x} y={BAR_H - promptH - completionH} width={bw} height={completionH} fill="var(--good)" opacity={0.8} />
                                <rect x={x} y={BAR_H - promptH - completionH - cachedH} width={bw} height={cachedH} fill="var(--warn)" opacity={0.8} />
                                {bw > 30 && (
                                  <text x={x + bw / 2} y={BAR_H + 14} textAnchor="middle" fontSize={8} fill="var(--ink-faint)"
                                    style={{ fontFamily: 'inherit' }}>
                                    {k.split('/').slice(0,2).join('/')}
                                  </text>
                                )}
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    )}
                    {/* Legend */}
                    <div style={{ display: 'flex', gap: 16, marginTop: 8 }}>
                      {[['var(--accent)', 'Prompt'], ['var(--good)', 'Completion'], ['var(--warn)', 'Cached']].map(([c, l]) => (
                        <span key={l} style={{ fontSize: '10px', color: 'var(--ink-dim)', display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span style={{ width: 8, height: 8, background: c, display: 'inline-block' }} />{l}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Donut chart */}
                <div className="settings-card">
                  <div style={{ padding: '12px 16px 6px' }}>
                    <h3 className="settings-card-title">Token Split</h3>
                    <p className="settings-card-desc">Distribution</p>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '8px 16px 16px', gap: 12 }}>
                    {donutTotal > 0 ? (
                      <svg width={120} height={120} viewBox="0 0 120 120">
                        {donutSlices.map((s, i) => (
                          <path key={i} d={makeArc(60, 60, 50, s.start, s.start + s.deg - 0.5)} fill={s.color} opacity={0.85} />
                        ))}
                        <circle cx={60} cy={60} r={28} fill="var(--bg-deep)" />
                        <text x={60} y={56} textAnchor="middle" fontSize={9} fill="var(--ink-dim)" fontFamily="inherit">Total</text>
                        <text x={60} y={69} textAnchor="middle" fontSize={10} fill="var(--ink-bright)" fontWeight="bold" fontFamily="inherit">
                          {totalTok > 999999 ? (totalTok / 1000000).toFixed(1) + 'M' : totalTok > 999 ? (totalTok / 1000).toFixed(1) + 'K' : totalTok}
                        </text>
                      </svg>
                    ) : (
                      <div style={{ width: 120, height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink-faint)', fontSize: 11 }}>No data</div>
                    )}
                    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {donutSlices.map(s => (
                        <div key={s.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '10px', color: s.color, display: 'flex', alignItems: 'center', gap: 5 }}>
                            <span style={{ width: 7, height: 7, background: s.color, display: 'inline-block' }} />{s.label}
                          </span>
                          <span style={{ fontSize: '10px', color: 'var(--ink-dim)' }}>{Math.round(s.pct * 100)}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Call Volume Sparkline ────────────────────────────── */}
              {bucketKeys.length > 1 && (
                <div className="settings-card" style={{ marginBottom: 16 }}>
                  <div className="settings-card-header">
                    <div>
                      <h3 className="settings-card-title">Inference Call Rate</h3>
                      <p className="settings-card-desc">Number of LLM calls per time bucket</p>
                    </div>
                  </div>
                  <div style={{ padding: '8px 16px 16px', overflowX: 'auto' }}>
                    <svg width={Math.max(BAR_W, bucketKeys.length * 24)} height={60} style={{ display: 'block' }}>
                      {(() => {
                        const maxCalls = Math.max(...bucketKeys.map(k => buckets[k].calls), 1);
                        const pts = bucketKeys.map((k, i) => {
                          const x = (i / (bucketKeys.length - 1)) * (BAR_W - 20) + 10;
                          const y = 55 - Math.round((buckets[k].calls / maxCalls) * 50);
                          return `${x},${y}`;
                        });
                        return (
                          <>
                            <polyline points={pts.join(' ')} fill="none" stroke="var(--accent)" strokeWidth={2} />
                            {pts.map((p, i) => {
                              const [x, y] = p.split(',');
                              return <circle key={i} cx={x} cy={y} r={3} fill="var(--accent)" />;
                            })}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                </div>
              )}

              {/* ── Model/Channel Breakdown ──────────────────────────── */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
                {/* By model */}
                <div className="settings-card">
                  <div style={{ padding: '12px 16px 6px' }}>
                    <h3 className="settings-card-title">By Model</h3>
                  </div>
                  <div style={{ padding: '4px 16px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {allModels.length === 0 ? <p className="settings-card-desc">No data</p> :
                      allModels.map(m => {
                        const entries = filtered.filter(e => (e.model || 'unknown') === m);
                        const tok = entries.reduce((s, e) => s + (e.promptTokens || 0) + (e.completionTokens || 0), 0);
                        const pct = totalTok > 0 ? tok / totalTok : 0;
                        return (
                          <div key={m}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                              <span style={{ fontSize: '11px', color: 'var(--ink-bright)', fontWeight: 'bold' }}>{m}</span>
                              <span style={{ fontSize: '10px', color: 'var(--ink-dim)' }}>{entries.length} calls · {fmtN(tok)} tok</span>
                            </div>
                            <div style={{ height: 5, background: 'var(--bg-deep)', borderRadius: 2, overflow: 'hidden' }}>
                              <div style={{ height: '100%', background: 'var(--accent)', width: `${Math.round(pct * 100)}%`, transition: 'width 0.4s' }} />
                            </div>
                          </div>
                        );
                      })
                    }
                  </div>
                </div>
                {/* By channel */}
                <div className="settings-card">
                  <div style={{ padding: '12px 16px 6px' }}>
                    <h3 className="settings-card-title">By Channel</h3>
                  </div>
                  <div style={{ padding: '4px 16px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {allChannels.length === 0 ? <p className="settings-card-desc">No data</p> :
                      allChannels.map(ch => {
                        const entries = filtered.filter(e => (e.channel || 'unknown') === ch);
                        const tok = entries.reduce((s, e) => s + (e.promptTokens || 0) + (e.completionTokens || 0), 0);
                        const pct = totalTok > 0 ? tok / totalTok : 0;
                        return (
                          <div key={ch}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 3 }}>
                              <span style={{ fontSize: '11px', color: 'var(--ink-bright)', fontWeight: 'bold' }}>{ch}</span>
                              <span style={{ fontSize: '10px', color: 'var(--ink-dim)' }}>{entries.length} calls · {fmtN(tok)} tok</span>
                            </div>
                            <div style={{ height: 5, background: 'var(--bg-deep)', borderRadius: 2, overflow: 'hidden' }}>
                              <div style={{ height: '100%', background: 'var(--good)', width: `${Math.round(pct * 100)}%`, transition: 'width 0.4s' }} />
                            </div>
                          </div>
                        );
                      })
                    }
                  </div>
                </div>
              </div>

              {/* ── Call Log ────────────────────────────────────────── */}
              <div className="settings-card">
                <div className="settings-card-header">
                  <div>
                    <h3 className="settings-card-title">Call Log</h3>
                    <p className="settings-card-desc">Individual inference records — newest first</p>
                  </div>
                  {totalPages > 1 && (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <button className="settings-action-btn" style={{ fontSize: '10px', padding: '3px 8px' }}
                        disabled={usagePage === 0} onClick={() => setUsagePage(p => p - 1)}>←</button>
                      <span style={{ fontSize: '10px', color: 'var(--ink-dim)' }}>{usagePage + 1} / {totalPages}</span>
                      <button className="settings-action-btn" style={{ fontSize: '10px', padding: '3px 8px' }}
                        disabled={usagePage >= totalPages - 1} onClick={() => setUsagePage(p => p + 1)}>→</button>
                    </div>
                  )}
                </div>
                <div style={{ overflowX: 'auto' }}>
                  {pageEntries.length === 0 ? (
                    <div style={{ padding: '20px 16px', color: 'var(--ink-faint)', fontSize: 12 }}>No records match current filters.</div>
                  ) : (
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--hairline)' }}>
                          {['Timestamp', 'Model', 'Channel', 'Prompt', 'Completion', 'Cached', 'Total'].map(h => (
                            <th key={h} style={{ textAlign: 'left', padding: '6px 12px', fontSize: '9px', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--ink-dim)', fontWeight: 'bold', whiteSpace: 'nowrap' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pageEntries.map((e, i) => (
                          <tr key={i} style={{ borderBottom: '1px solid var(--hairline-soft)', transition: 'background 0.15s' }}
                            onMouseEnter={ev => ev.currentTarget.style.background = 'var(--panel)'}
                            onMouseLeave={ev => ev.currentTarget.style.background = ''}>
                            <td style={{ padding: '7px 12px', color: 'var(--ink-dim)', whiteSpace: 'nowrap' }}>{fmtDate(e.timestamp)}</td>
                            <td style={{ padding: '7px 12px' }}>{pill('var(--accent)', e.model || '–')}</td>
                            <td style={{ padding: '7px 12px' }}>{pill('var(--good)', e.channel || '–')}</td>
                            <td style={{ padding: '7px 12px', color: 'var(--accent)', fontVariantNumeric: 'tabular-nums' }}>{fmtN(e.promptTokens)}</td>
                            <td style={{ padding: '7px 12px', color: 'var(--good)', fontVariantNumeric: 'tabular-nums' }}>{fmtN(e.completionTokens)}</td>
                            <td style={{ padding: '7px 12px', color: 'var(--warn)', fontVariantNumeric: 'tabular-nums' }}>{fmtN(e.cachedTokens)}</td>
                            <td style={{ padding: '7px 12px', color: 'var(--ink-bright)', fontWeight: 'bold', fontVariantNumeric: 'tabular-nums' }}>{fmtN((e.promptTokens || 0) + (e.completionTokens || 0))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

        {/* CONFIG SUBTAB */}
        {activeSubTab === 'config' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">Display, General Config & Keys</span>
              <button className="settings-action-btn" onClick={handleSave} disabled={saving}>
                {saving ? 'SAVING...' : saved ? '✓ SAVED' : 'SAVE CONFIG'}
              </button>
            </header>
            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">General Binding</h3>
                  <p className="settings-card-desc">Gateway port configuration and display parameters.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="settings-input-group">
                  <span className="settings-input-label">WebUI Gateway Socket Port</span>
                  <input className="settings-input" type="number" min="1024" max="65535" value={gatewayPort} onChange={e => setGatewayPort(parseInt(e.target.value) || 18790)} />
                </div>
                 <div className="settings-input-group">
                   <span className="settings-input-label">System Timezone</span>
                   <select className="settings-select" value={timezone} onChange={e => setTimezone(e.target.value)}>
                     {TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                   </select>
                 </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 15, padding: '10px 0', borderTop: '1px solid var(--hairline-soft)' }}>
                  <div>
                    <span className="settings-input-label" style={{ display: 'block', fontWeight: 'bold' }}>Gateway Heartbeat Logger</span>
                    <p className="settings-card-desc" style={{ margin: '2px 0 0', fontSize: '11px', color: 'var(--ink-dim)' }}>Log host health metrics (CPU, MEM, DSK) at regular intervals</p>
                  </div>
                  <div className={`toggle-switch ${heartbeatEnabled ? 'toggle-switch--on' : ''}`} onClick={() => setHeartbeatEnabled(!heartbeatEnabled)} style={{ cursor: 'pointer' }}>
                    <div className="toggle-knob" />
                  </div>
                </div>
                {heartbeatEnabled && (
                  <div className="settings-input-group" style={{ marginTop: 15 }}>
                    <span className="settings-input-label">Heartbeat Log Interval (Seconds)</span>
                    <input className="settings-input" type="number" min="10" max="86400" value={heartbeatInterval} onChange={e => setHeartbeatInterval(parseInt(e.target.value) || 1800)} />
                  </div>
                )}
              </div>
            </div>

          </div>
        )}
      </div>

      {editingTask && (
        <div className="custom-alert-overlay" onClick={() => setEditingTask(null)}>
          <div className="custom-alert-box" style={{ width: '450px' }} onClick={e => e.stopPropagation()}>
            <header className="custom-alert-header">
              <span className="custom-alert-title">Edit Cron Task</span>
              <button className="custom-alert-close" onClick={() => setEditingTask(null)} aria-label="Close dialog">×</button>
            </header>
            <form onSubmit={handleUpdateTask} style={{ padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="settings-input-group">
                <span className="settings-input-label">Task Name</span>
                <input className="settings-input" value={editTaskName} onChange={e => setEditTaskName(e.target.value)} />
              </div>
              <div className="settings-input-group">
                <span className="settings-input-label">Cron Schedule</span>
                <input className="settings-input" value={editTaskSchedule} onChange={e => setEditTaskSchedule(e.target.value)} />
              </div>
              <div className="settings-input-group">
                <span className="settings-input-label">System Prompt</span>
                <textarea 
                  className="settings-input" 
                  style={{ minHeight: '120px', fontFamily: 'inherit', resize: 'vertical' }}
                  value={editTaskSystemPrompt} 
                  onChange={e => setEditTaskSystemPrompt(e.target.value)} 
                />
              </div>
              <div className="custom-alert-footer" style={{ padding: '10px 0 0', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button type="button" className="settings-action-btn" style={{ borderColor: 'var(--ink-dim)', color: 'var(--ink-dim)' }} onClick={() => setEditingTask(null)}>
                  CANCEL
                </button>
                <button type="submit" className="settings-action-btn">
                  SAVE CHANGES
                </button>
              </div>
            </form>
          </div>
        </div>
      )}






      {customAlert && (
        <CustomAlert
          title={customAlert.title}
          message={customAlert.message}
          onClose={() => setCustomAlert(null)}
        />
      )}
    </div>
  );
}
