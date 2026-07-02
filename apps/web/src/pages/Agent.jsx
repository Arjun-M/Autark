import { useState, useEffect, useCallback } from 'react';
import CustomAlert from '../components/CustomAlert';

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

export default function Agent() {
  const [activeSubTab, setActiveSubTab] = useState('core');

  // Core Settings
  const [model, setModel] = useState('gpt-4o');
  const [temperature, setTemperature] = useState(0.1);
  const [maxTokens, setMaxTokens] = useState(8192);
  const [terminalEnabled, setTerminalEnabled] = useState(true);
  const [restrictToWorkspace, setRestrictToWorkspace] = useState(false);

  // Profile presets and custom credentials states
  const [modelPreset, setModelPreset] = useState('');
  const [modelPresets, setModelPresets] = useState({});
  const [apiKey, setApiKey] = useState('');
  const [apiBase, setApiBase] = useState('');

  // models.json states
  const [modelsList, setModelsList] = useState([]);
  const [showAddModel, setShowAddModel] = useState(false);
  const [newModelId, setNewModelId] = useState('');
  const [newModelProvider, setNewModelProvider] = useState('openai');
  const [newModelBase, setNewModelBase] = useState('https://api.openai.com/v1');
  const [newModelKey, setNewModelKey] = useState('');
  const [newModelMaxToken, setNewModelMaxToken] = useState(8192);
  const [newModelTemp, setNewModelTemp] = useState(0.1);

  // Identity Settings
  const [botName, setBotName] = useState('autark');
  const [soulContent, setSoulContent] = useState('');
  const [soulSaving, setSoulSaving] = useState(false);
  const [soulSaved, setSoulSaved] = useState(false);
  const [soulLoadError, setSoulLoadError] = useState('');

  // Memory Settings
  const [maxMessages, setMaxMessages] = useState(120);
  const [consolidationRatio, setConsolidationRatio] = useState(0.5);
  const [sessionTtlMinutes, setSessionTtlMinutes] = useState(0);
  const [unifiedSession, setUnifiedSession] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [customAlert, setCustomAlert] = useState(null);

  const showAlert = (message, title = "Agent") => setCustomAlert({ message, title });

  const loadConfigData = useCallback(async () => {
    try {
      const cfg = await apiReq('/config');
      const d = cfg?.agents?.defaults || {};
      setModel(d.model || 'gpt-4o');
      setTemperature(d.temperature ?? 0.1);
      setMaxTokens(d.maxTokens ?? 8192);
      setBotName(d.botName || 'autark');
      setMaxMessages(d.maxMessages ?? 120);
      setConsolidationRatio(d.consolidationRatio ?? 0.5);
      setSessionTtlMinutes(d.sessionTtlMinutes ?? 0);
      setUnifiedSession(d.unifiedSession === true);

      // Load presets and dynamic credentials
      setModelPresets(cfg?.modelPresets || {});
      setModelPreset(d.modelPreset || '');
      setApiKey(cfg?.providers?.openai?.apiKey || '');
      setApiBase(cfg?.providers?.openai?.apiBase || '');

      const t = cfg?.tools || {};
      setTerminalEnabled(t.terminalEnabled !== false);
      setRestrictToWorkspace(t.restrictToWorkspace === true);

      const modelsData = await apiReq('/models').catch(() => ({ models: [] }));
      setModelsList(Array.isArray(modelsData.models) ? modelsData.models : []);
    } catch {}
  }, []);

  const loadSoul = useCallback(async () => {
    try {
      const data = await apiReq('/soul');
      setSoulContent(data.content || '');
      setSoulLoadError('');
    } catch (e) {
      setSoulLoadError(`Failed to load SOUL.md: ${e.message}`);
    }
  }, []);

  useEffect(() => {
    loadConfigData();
  }, [loadConfigData]);

  useEffect(() => {
    if (activeSubTab === 'identity') {
      loadSoul();
    }
  }, [activeSubTab, loadSoul]);

  const handleSave = async () => {
    setSaving(true);
    setSaved(false);
    setError('');

    try {
      const currentConfig = await apiReq('/config').catch(() => ({}));
      const merged = {
        ...currentConfig,
        agents: {
          defaults: {
            ...(currentConfig.agents?.defaults || {}),
            modelPreset: modelPreset || null,
            model,
            temperature,
            maxTokens,
            botName,
            maxMessages,
            sessionTtlMinutes,
            consolidationRatio,
            unifiedSession,
          }
        },
        providers: {
          ...(currentConfig.providers || {}),
          openai: {
            ...(currentConfig.providers?.openai || {}),
            apiKey: apiKey || null,
            apiBase: apiBase || null,
          }
        },
        tools: {
          ...(currentConfig.tools || {}),
          terminalEnabled,
          restrictToWorkspace,
        }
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

  const handleNewModelProviderChange = (providerVal) => {
    setNewModelProvider(providerVal);
    if (providerVal === 'openai') {
      setNewModelBase('https://api.openai.com/v1');
    } else if (providerVal === 'openrouter') {
      setNewModelBase('https://openrouter.ai/api/v1');
    } else if (providerVal === 'deepseek') {
      setNewModelBase('https://api.deepseek.com/v1');
    } else if (providerVal === 'gemini') {
      setNewModelBase('https://generativelanguage.googleapis.com/v1beta/openai');
    } else if (providerVal === 'huggingface') {
      setNewModelBase('https://api-inference.huggingface.co/v1');
    }
  };

  const handleToggleModel = async (id) => {
    const updated = modelsList.map(m => {
      if (m.id === id) {
        return { ...m, enabled: m.enabled === false ? true : false };
      }
      return m;
    });
    try {
      await apiReq('/models', {
        method: 'PUT',
        body: JSON.stringify({ models: updated }),
      });
      setModelsList(updated);
      showAlert(`Model status updated successfully.`);
    } catch (err) {
      showAlert(`Failed to toggle model: ${err.message}`);
    }
  };

  const handleDeleteModel = async (id) => {
    const updated = modelsList.filter(m => m.id !== id);
    try {
      await apiReq('/models', {
        method: 'PUT',
        body: JSON.stringify({ models: updated }),
      });
      setModelsList(updated);
      showAlert(`Model "${id}" deleted successfully.`);
    } catch (err) {
      showAlert(`Failed to delete model: ${err.message}`);
    }
  };

  const handleAddModelSubmit = async (e) => {
    e.preventDefault();
    const id = newModelId.trim();
    if (!id) {
      showAlert('Model ID is required.');
      return;
    }

    const exists = modelsList.some(m => m.id === id);
    if (exists) {
      showAlert(`Model with ID "${id}" already exists.`);
      return;
    }

    const newModel = {
      id,
      provider: newModelProvider,
      base_url: newModelBase.trim() || 'https://api.openai.com/v1',
      key: newModelKey.trim(),
      max_token: parseInt(newModelMaxToken) || 8192,
      temperature: parseFloat(newModelTemp) || 0.1,
      enabled: true
    };

    const updated = [...modelsList, newModel];
    try {
      await apiReq('/models', {
        method: 'PUT',
        body: JSON.stringify({ models: updated }),
      });
      setModelsList(updated);
      setShowAddModel(false);
      
      // Clear inputs
      setNewModelId('');
      setNewModelProvider('openai');
      setNewModelBase('https://api.openai.com/v1');
      setNewModelKey('');
      setNewModelMaxToken(8192);
      setNewModelTemp(0.1);
      
      showAlert(`Model "${id}" added and saved to models.json successfully.`);
    } catch (err) {
      showAlert(`Failed to save model: ${err.message}`);
    }
  };

  const handleSaveSoul = async () => {
    setSoulSaving(true);
    setSoulSaved(false);
    try {
      await apiReq('/soul', {
        method: 'PUT',
        body: JSON.stringify({ content: soulContent }),
      });
      setSoulSaved(true);
      setTimeout(() => setSoulSaved(false), 2500);
    } catch (e) {
      showAlert(`Failed to save SOUL.md: ${e.message}`, 'Save Error');
    }
    setSoulSaving(false);
  };

  const handleResetSoul = async () => {
    await loadSoul();
  };

  return (
    <div className="settings-layout-wrapper">

      {/* Sub Sidebar */}
      <aside className="settings-sub-sidebar">
        <div className="settings-sidebar-header">
          AGENT KERNEL
        </div>
        <div className="settings-sidebar-menu">
          {[
            { id: 'core', label: 'Core Config' },
            { id: 'identity', label: 'Identity' },
            { id: 'memory', label: 'Memory' },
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
          <div className="sys-metric">Agent: {botName.toUpperCase()}</div>
          <div className="sys-metric">Model: {model}</div>
          <div className="sidebar-footer-brand">
            <div>AUTARK KERNEL</div>
            <div>v0.2.0 • Agent Suite</div>
          </div>
        </div>
      </aside>

      {/* Main Area */}
      <div className="settings-sub-main">
        {/* CORE SUBTAB */}
        {activeSubTab === 'core' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">Agent Core Engine</span>
              <button className="settings-action-btn" onClick={handleSave} disabled={saving}>
                {saving ? 'SAVING...' : saved ? '✓ SAVED' : 'SAVE CORE'}
              </button>
            </header>

            {error && (
              <div style={{ color: 'var(--bad)', marginBottom: 15, fontSize: 12 }}>
                Error: {error}
              </div>
            )}

            <div className="settings-card">
              <div className="settings-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <h3 className="settings-card-title">LLM Execution Model Harness</h3>
                  <p className="settings-card-desc">Configure your models list. All enabled models will run in failover sequence (multi-model harness).</p>
                </div>
                <button 
                  type="button" 
                  onClick={() => setShowAddModel(true)} 
                  className="settings-action-btn"
                  style={{ 
                    display: 'flex', 
                    alignItems: 'center', 
                    gap: '4px',
                    fontSize: '11px',
                    fontWeight: 'bold',
                  }}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  ADD MODEL
                </button>
              </div>
              <div className="settings-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '15px' }}>
                {modelsList.length === 0 ? (
                  <div style={{ color: 'var(--ink-faint)', fontStyle: 'italic', textAlign: 'center', padding: '20px 0' }}>
                    No models registered in models.json. Click "ADD MODEL" to register one.
                  </div>
                ) : (
                  modelsList.map(m => {
                    const providerClass = ['openai', 'openrouter', 'gemini', 'deepseek', 'huggingface'].includes(m.provider) 
                      ? m.provider 
                      : 'openai';
                    return (
                      <div key={m.id} className={`model-card ${m.enabled ? 'enabled' : ''}`}>
                        <div className="model-card__info">
                          <div className="model-card__title-row">
                            <span className="model-card__name">{m.id}</span>
                            <span className={`provider-badge ${providerClass}`}>{m.provider}</span>
                          </div>
                          <div className="model-card__meta">
                            <div className="model-card__meta-item">
                              <span className="model-card__meta-label">Base URL:</span>
                              <span className="model-card__meta-val">{m.base_url}</span>
                            </div>
                            <div className="model-card__meta-item">
                              <span className="model-card__meta-label">Max Tokens:</span>
                              <span className="model-card__meta-val">{m.max_token}</span>
                            </div>
                            <div className="model-card__meta-item">
                              <span className="model-card__meta-label">Temp:</span>
                              <span className="model-card__meta-val">{m.temperature}</span>
                            </div>
                          </div>
                        </div>
                        <div className="model-card__actions">
                          <div className="model-card__toggle-container">
                            <span className={`model-card__status-text ${m.enabled ? 'active' : 'inactive'}`}>
                              {m.enabled ? 'ENABLED' : 'DISABLED'}
                            </span>
                            <div 
                              className={`toggle-switch ${m.enabled ? 'on' : ''}`} 
                              onClick={() => handleToggleModel(m.id)}
                            >
                              <div className="toggle-knob" />
                            </div>
                          </div>
                          <button 
                            type="button"
                            className="model-card__delete-btn" 
                            onClick={() => handleDeleteModel(m.id)} 
                            title="Delete Model"
                          >
                            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}

                <div style={{ marginTop: '15px', borderTop: '1px solid var(--hairline-soft)', paddingTop: '15px' }}>
                  <div className="settings-input-group">
                    <span className="settings-input-label">Harness LLM Temperature Default ({temperature})</span>
                    <input className="settings-input" type="range" min="0" max="2" step="0.05" value={temperature} onChange={e => setTemperature(parseFloat(e.target.value) || 0)} />
                  </div>
                  <div className="settings-input-group" style={{ marginTop: '12px' }}>
                    <span className="settings-input-label">Harness Max Output Tokens Default</span>
                    <input className="settings-input" type="number" min="256" max="128000" step="256" value={maxTokens} onChange={e => setMaxTokens(parseInt(e.target.value) || 8192)} />
                  </div>
                </div>
              </div>
            </div>

            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Capability & Tool Configuration</h3>
                  <p className="settings-card-desc">Enable or disable core agent tools and workspace paths.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="settings-toggle-field">
                  <div>
                    <span className="settings-input-label" style={{ display: 'block', fontWeight: 'bold' }}>Sandbox Code Execution</span>
                    <span className="settings-card-desc">Allow agent to execute shell commands and write workspace files</span>
                  </div>
                  <div className={`toggle-switch ${terminalEnabled ? 'on' : ''}`} onClick={() => setTerminalEnabled(!terminalEnabled)}>
                    <div className="toggle-knob" />
                  </div>
                </div>

                <div className="settings-toggle-field" style={{ marginTop: 15 }}>
                  <div>
                    <span className="settings-input-label" style={{ display: 'block', fontWeight: 'bold' }}>Restrict to Sandbox Workspace</span>
                    <span className="settings-card-desc">Limit all code operations strictly within workspace directory boundaries</span>
                  </div>
                  <div className={`toggle-switch ${restrictToWorkspace ? 'on' : ''}`} onClick={() => setRestrictToWorkspace(!restrictToWorkspace)}>
                    <div className="toggle-knob" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* IDENTITY SUBTAB */}
        {activeSubTab === 'identity' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">Agent Profile & Identity</span>
              <button className="settings-action-btn" onClick={handleSave} disabled={saving}>
                {saving ? 'SAVING...' : saved ? '✓ SAVED' : 'SAVE IDENTITY'}
              </button>
            </header>

            {error && (
              <div style={{ color: 'var(--bad)', marginBottom: 15, fontSize: 12 }}>
                Error: {error}
              </div>
            )}

            {/* Bot Name */}
            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Identity Parameters</h3>
                  <p className="settings-card-desc">Configure parameters defining the agent's handle and display name.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="settings-input-group">
                  <span className="settings-input-label">Bot Handle / Name</span>
                  <input className="settings-input" placeholder="autark" value={botName} onChange={e => setBotName(e.target.value)} />
                </div>
              </div>
            </div>

            {/* SOUL.md Editor */}
            <div className="settings-card" style={{ marginTop: 20 }}>
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">SOUL.md — Agent Persona</h3>
                  <p className="settings-card-desc">
                    The agent's core identity, personality, tone, values, and communication style.
                    Written in Markdown. Injected at the top of every system prompt — changes take effect on the next message.
                    Stored at <code style={{ color: 'var(--accent)', fontSize: '11px' }}>.autark/SOUL.md</code>
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <button
                    className="settings-action-btn"
                    style={{ borderColor: 'var(--ink-dim)', color: 'var(--ink-dim)', fontSize: '10px' }}
                    onClick={handleResetSoul}
                    title="Reload from disk"
                  >
                    RELOAD
                  </button>
                  <button
                    className="settings-action-btn"
                    onClick={handleSaveSoul}
                    disabled={soulSaving}
                  >
                    {soulSaving ? 'SAVING...' : soulSaved ? '✓ SAVED' : 'SAVE SOUL'}
                  </button>
                </div>
              </div>

              {soulLoadError && (
                <div style={{ padding: '8px 16px', color: 'var(--bad)', fontSize: 12 }}>
                  {soulLoadError}
                </div>
              )}

              <div className="settings-card-body" style={{ padding: 0 }}>
                {/* Toolbar */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 14px',
                  borderBottom: '1px solid var(--hairline)',
                  background: 'var(--panel)',
                }}>
                  <span style={{ fontSize: '10px', color: 'var(--ink-dim)', textTransform: 'uppercase', letterSpacing: '0.5px', flex: 1 }}>
                    SOUL.md Editor
                  </span>
                  <span style={{ fontSize: '10px', color: 'var(--ink-faint)' }}>
                    {soulContent.length.toLocaleString()} chars · {soulContent.split('\n').length} lines
                  </span>
                  <span style={{
                    fontSize: '9px',
                    padding: '2px 6px',
                    border: '1px solid var(--accent)',
                    color: 'var(--accent)',
                    borderRadius: 2,
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                  }}>
                    MARKDOWN
                  </span>
                </div>

                <textarea
                  value={soulContent}
                  onChange={e => setSoulContent(e.target.value)}
                  spellCheck={false}
                  placeholder={`# SOUL — Agent Identity & Persona\n\n## Name & Role\nYou are Autark...\n\n## Core Personality\n- Direct\n- Thorough\n...`}
                  style={{
                    width: '100%',
                    minHeight: '420px',
                    background: 'var(--bg-deep)',
                    color: 'var(--ink-bright)',
                    border: 'none',
                    outline: 'none',
                    resize: 'vertical',
                    fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", monospace',
                    fontSize: '13px',
                    lineHeight: '1.7',
                    padding: '16px',
                    boxSizing: 'border-box',
                    caretColor: 'var(--accent)',
                    tabSize: 2,
                  }}
                  onKeyDown={e => {
                    // Tab inserts 2 spaces instead of focus-switching
                    if (e.key === 'Tab') {
                      e.preventDefault();
                      const start = e.target.selectionStart;
                      const end = e.target.selectionEnd;
                      const newVal = soulContent.substring(0, start) + '  ' + soulContent.substring(end);
                      setSoulContent(newVal);
                      requestAnimationFrame(() => {
                        e.target.selectionStart = e.target.selectionEnd = start + 2;
                      });
                    }
                  }}
                />

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 14px',
                  borderTop: '1px solid var(--hairline)',
                  background: 'var(--panel)',
                }}>
                  <span style={{ fontSize: '10px', color: 'var(--ink-faint)' }}>
                    ⌨ Tab = 2 spaces · Changes apply on next agent message
                  </span>
                  {soulSaved && (
                    <span style={{ fontSize: '10px', color: 'var(--good)', fontWeight: 'bold' }}>
                      ✓ Saved to .autark/SOUL.md
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* MEMORY SUBTAB */}
        {activeSubTab === 'memory' && (
          <div>
            <header className="settings-content-header">
              <span className="settings-content-title">Context & Memory Allocations</span>
              <button className="settings-action-btn" onClick={handleSave} disabled={saving}>
                {saving ? 'SAVING...' : saved ? '✓ SAVED' : 'SAVE MEMORY'}
              </button>
            </header>

            {error && (
              <div style={{ color: 'var(--bad)', marginBottom: 15, fontSize: 12 }}>
                Error: {error}
              </div>
            )}

            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Memory Consolidation</h3>
                  <p className="settings-card-desc">Manage limits for history truncation and session summarization.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="settings-input-group">
                  <span className="settings-input-label">Max Active Message Limit ({maxMessages})</span>
                  <input className="settings-input" type="number" min="10" max="1000" step="10" value={maxMessages} onChange={e => setMaxMessages(parseInt(e.target.value) || 120)} />
                </div>
                <div className="settings-input-group">
                  <span className="settings-input-label">Consolidation Ratio ({consolidationRatio})</span>
                  <input className="settings-input" type="range" min="0.1" max="0.95" step="0.05" value={consolidationRatio} onChange={e => setConsolidationRatio(parseFloat(e.target.value) || 0.5)} />
                </div>
                <div className="settings-input-group">
                  <span className="settings-input-label">Session TTL (Minutes, 0 to disable)</span>
                  <input className="settings-input" type="number" min="0" max="1440" value={sessionTtlMinutes} onChange={e => setSessionTtlMinutes(parseInt(e.target.value) || 0)} />
                </div>
              </div>
            </div>

            <div className="settings-card">
              <div className="settings-card-header">
                <div>
                  <h3 className="settings-card-title">Session Persistence</h3>
                  <p className="settings-card-desc">Configure session context binding parameters.</p>
                </div>
              </div>
              <div className="settings-card-body">
                <div className="settings-toggle-field">
                  <div>
                    <span className="settings-input-label" style={{ display: 'block', fontWeight: 'bold' }}>Unified Context Session</span>
                    <span className="settings-card-desc">Share memory contexts across chats and environments</span>
                  </div>
                  <div className={`toggle-switch ${unifiedSession ? 'on' : ''}`} onClick={() => setUnifiedSession(!unifiedSession)}>
                    <div className="toggle-knob" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {showAddModel && (
        <div className="custom-alert-overlay" onClick={() => setShowAddModel(false)}>
          <div className="custom-alert-box" style={{ width: '450px' }} onClick={e => e.stopPropagation()}>
            <header className="custom-alert-header">
              <span className="custom-alert-title">Add Model to models.json</span>
              <button className="custom-alert-close" onClick={() => setShowAddModel(false)} aria-label="Close dialog">×</button>
            </header>
            <form onSubmit={handleAddModelSubmit} style={{ padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div className="settings-input-group">
                <span className="settings-input-label">Model ID / Name</span>
                <input className="settings-input" placeholder="meta-llama/llama-3-70b-instruct" value={newModelId} onChange={e => setNewModelId(e.target.value)} required />
              </div>
              <div className="settings-input-group">
                <span className="settings-input-label">Provider</span>
                <select className="settings-select" value={newModelProvider} onChange={e => handleNewModelProviderChange(e.target.value)}>
                  <option value="openai">openai</option>
                  <option value="openrouter">openrouter</option>
                  <option value="deepseek">deepseek</option>
                  <option value="gemini">gemini</option>
                  <option value="huggingface">huggingface</option>
                </select>
              </div>
              <div className="settings-input-group">
                <span className="settings-input-label">API Base URL</span>
                <input className="settings-input" placeholder="https://api.openai.com/v1" value={newModelBase} onChange={e => setNewModelBase(e.target.value)} />
              </div>
              <div className="settings-input-group">
                <span className="settings-input-label">API Key</span>
                <input className="settings-input" type="password" placeholder="sk-..." value={newModelKey} onChange={e => setNewModelKey(e.target.value)} />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div className="settings-input-group">
                  <span className="settings-input-label">Max Tokens</span>
                  <input className="settings-input" type="number" value={newModelMaxToken} onChange={e => setNewModelMaxToken(parseInt(e.target.value) || 8192)} />
                </div>
                <div className="settings-input-group">
                  <span className="settings-input-label">Temperature</span>
                  <input className="settings-input" type="number" step="0.05" min="0" max="2" value={newModelTemp} onChange={e => setNewModelTemp(parseFloat(e.target.value) || 0.1)} />
                </div>
              </div>
              <div className="custom-alert-footer" style={{ padding: '10px 0 0', display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <button type="button" className="settings-action-btn" style={{ borderColor: 'var(--ink-dim)', color: 'var(--ink-dim)' }} onClick={() => setShowAddModel(false)}>
                  CANCEL
                </button>
                <button type="submit" className="settings-action-btn">
                  ADD MODEL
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
