import { useState, useEffect } from 'react';
import { getHeartbeat } from '../api';
import Sparkline from '../components/Sparkline';

function bytes(v) {
  if (!v) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(v) / Math.log(1024));
  return `${(v / Math.pow(1024, i)).toFixed(1)} ${u[i]}`;
}

function uptime(s) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const seg = Math.floor(s % 60);
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`, `${seg}s`].filter(Boolean).join(' ');
}

function MiniBar({ pct, color }) {
  return (
    <div className="mini-bar">
      <div className="mini-bar__fill" style={{ width: `${Math.min(pct, 100)}%`, background: color || 'var(--accent)' }} />
    </div>
  );
}

function StatRow({ label, value, hint }) {
  return (
    <tr className="stat-row">
      <td className="stat-row__label">{label}</td>
      <td className="stat-row__value">{value}</td>
      {hint && <td className="stat-row__hint">{hint}</td>}
    </tr>
  );
}

export default function Usage() {
  const [hb, setHb] = useState(null);

  useEffect(() => {
    const fetch = async () => { try { setHb(await getHeartbeat()); } catch {} };
    fetch();
    const iv = setInterval(fetch, 5000);
    return () => clearInterval(iv);
  }, []);

  const mem = hb?.memory || {};
  const disk = hb?.disk || {};
  const cpu = hb?.cpu || 0;
  const graph = hb?.graph || [];
  const usage = hb?.usage || {};
  const loadAvg = hb?.loadAvg || [];
  const cores = hb?.cores || 1;
  const sessions = hb?.sessions || [];

  const cpuPct = cpu;
  const memPct = mem.usagePercent || 0;
  const diskPct = disk.usagePercent || 0;

  return (
    <div className="usage-page">
      <div className="usage-dashboard">
        
        {/* Row 1: Gauges */}
        <div className="gauge-cards">
          <div className={`gauge-card ${cpuPct > 80 ? 'gauge-card--bad' : cpuPct > 50 ? 'gauge-card--warn' : ''}`}>
            <div className="gauge-card__ring">
              <svg viewBox="0 0 48 48" width="48" height="48">
                <circle cx="24" cy="24" r="20" fill="none" stroke="var(--hairline-soft)" strokeWidth="4" />
                <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="4"
                  strokeDasharray={`${2 * Math.PI * 20}`}
                  strokeDashoffset={`${2 * Math.PI * 20 * (1 - cpuPct / 100)}`}
                  transform="rotate(-90 24 24)" strokeLinecap="round" />
              </svg>
              <span className="gauge-card__pct">{cpuPct}</span>
            </div>
            <div className="gauge-card__info">
              <span className="gauge-card__label">CPU</span>
              <span className="gauge-card__num">{cpuPct}%</span>
            </div>
          </div>

          <div className={`gauge-card ${memPct > 80 ? 'gauge-card--bad' : memPct > 50 ? 'gauge-card--warn' : ''}`}>
            <div className="gauge-card__ring">
              <svg viewBox="0 0 48 48" width="48" height="48">
                <circle cx="24" cy="24" r="20" fill="none" stroke="var(--hairline-soft)" strokeWidth="4" />
                <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="4"
                  strokeDasharray={`${2 * Math.PI * 20}`}
                  strokeDashoffset={`${2 * Math.PI * 20 * (1 - memPct / 100)}`}
                  transform="rotate(-90 24 24)" strokeLinecap="round" />
              </svg>
              <span className="gauge-card__pct">{memPct}</span>
            </div>
            <div className="gauge-card__info">
              <span className="gauge-card__label">MEM</span>
              <span className="gauge-card__num">{bytes(mem.used || 0)}</span>
              <span className="gauge-card__sub">of {bytes(mem.total || 0)}</span>
            </div>
          </div>

          <div className={`gauge-card ${diskPct > 80 ? 'gauge-card--bad' : diskPct > 50 ? 'gauge-card--warn' : ''}`}>
            <div className="gauge-card__ring">
              <svg viewBox="0 0 48 48" width="48" height="48">
                <circle cx="24" cy="24" r="20" fill="none" stroke="var(--hairline-soft)" strokeWidth="4" />
                <circle cx="24" cy="24" r="20" fill="none" stroke="currentColor" strokeWidth="4"
                  strokeDasharray={`${2 * Math.PI * 20}`}
                  strokeDashoffset={`${2 * Math.PI * 20 * (1 - diskPct / 100)}`}
                  transform="rotate(-90 24 24)" strokeLinecap="round" />
              </svg>
              <span className="gauge-card__pct">{diskPct}</span>
            </div>
            <div className="gauge-card__info">
              <span className="gauge-card__label">DISK</span>
              <span className="gauge-card__num">{bytes(disk.used || 0)}</span>
              <span className="gauge-card__sub">of {bytes(disk.total || 0)}</span>
            </div>
          </div>
        </div>

        {/* Row 2: Vitals Trends & Tokens Grid */}
        <div className="usage-grid-two">
          <section className="panel usage-panel-trends">
            <h2 className="panel__title">VITALS TRENDS <span className="panel__title-sub">60-SECOND WINDOW</span></h2>
            <div className="trends">
              <div className="trend">
                <span className="trend__label">CPU</span>
                <Sparkline data={graph.map(g => g.cpu)} width={350} height={20} color="var(--accent)" />
              </div>
              <div className="trend">
                <span className="trend__label">RAM</span>
                <Sparkline data={graph.map(g => g.memory)} width={350} height={20} color="var(--good)" />
              </div>
              <div className="trend">
                <span className="trend__label">DSK</span>
                <Sparkline data={graph.map(g => g.disk)} width={350} height={20} color="var(--warn)" />
              </div>
            </div>
          </section>

          <section className="panel usage-panel-tokens">
            <h2 className="panel__title">TOKEN USAGE <span className="panel__title-sub">ALL TIME</span></h2>
            <div className="token-bars">
              <div className="token-bar">
                <div className="token-bar__head">
                  <span className="token-bar__label">Total Inference Calls</span>
                  <span className="token-bar__value">{usage.totalCalls ?? 0}</span>
                </div>
              </div>
              <div className="token-bar">
                <div className="token-bar__head">
                  <span className="token-bar__label">Prompt Input</span>
                  <span className="token-bar__value">{(usage.totalPrompt ?? 0).toLocaleString()}</span>
                </div>
                <MiniBar pct={Math.min(((usage.totalPrompt ?? 0) / Math.max(usage.totalPrompt ?? 1, usage.totalCompletion ?? 1)) * 100, 100)} color="var(--accent)" />
              </div>
              <div className="token-bar">
                <div className="token-bar__head">
                  <span className="token-bar__label">Completion Output</span>
                  <span className="token-bar__value">{(usage.totalCompletion ?? 0).toLocaleString()}</span>
                </div>
                <MiniBar pct={Math.min(((usage.totalCompletion ?? 0) / Math.max(usage.totalPrompt ?? 1, usage.totalCompletion ?? 1)) * 100, 100)} color="var(--good)" />
              </div>
              <div className="token-bar">
                <div className="token-bar__head">
                  <span className="token-bar__label">Cached Contexts</span>
                  <span className="token-bar__value">{(usage.totalCached ?? 0).toLocaleString()}</span>
                </div>
                <MiniBar pct={Math.min(((usage.totalCached ?? 0) / Math.max(usage.totalPrompt ?? 1, usage.totalCached ?? 1)) * 100, 100)} color="var(--warn)" />
              </div>
            </div>
          </section>
        </div>

        {/* Row 3: System detailed specs & Agent config grid */}
        <div className="usage-grid-two">
          <section className="panel usage-panel-system">
            <h2 className="panel__title">SYSTEM SPECIFICATIONS <span className="panel__title-sub">HOST INFO</span></h2>
            <table className="stat-table">
              <tbody>
                <StatRow label="Platform" value={hb?.platform || 'unknown'} />
                <StatRow label="CPU Architecture" value={hb?.arch || 'N/A'} />
                <StatRow label="CPU Hardware Cores" value={cores} />
                <StatRow label="Load Averages" value={
                  loadAvg.map((n, i) => (
                    <span key={i} className={n > cores ? 'load-high' : ''}>
                      {n.toFixed(1)}{i < 2 ? ' / ' : ''}
                    </span>
                  ))
                } />
                <StatRow label="Total / Free RAM" value={`${bytes(mem.total || 0)} / ${bytes(mem.free || 0)} free`} />
                <StatRow label="Total / Free Disk" value={`${bytes(disk.total || 0)} / ${bytes(disk.free || 0)} free`} />
                <StatRow label="Host Name" value={hb?.hostname || 'N/A'} />
                <StatRow label="Host System Uptime" value={uptime(hb?.uptime || 0)} />
              </tbody>
            </table>
          </section>

          <section className="panel usage-panel-agent">
            <h2 className="panel__title">AGENT CONFIGURATION <span className="panel__title-sub">METRICS</span></h2>
            <table className="stat-table">
              <tbody>
                <StatRow label="LLM Provider" value={hb?.provider || 'N/A'} />
                <StatRow label="Active LLM Model" value={hb?.model || 'Not set'} />
                <StatRow label="Active User Sessions" value={hb?.sessions ?? 0} />
                <StatRow label="Currently Running Agents" value={hb?.activeAgents ?? 0} />
              </tbody>
            </table>

            {Array.isArray(sessions) && sessions.length > 0 ? (
              <div className="active-sessions-sub">
                <div className="active-sessions-title">Background Active Sessions:</div>
                <div className="sessions-list">
                  {sessions.map((s, i) => (
                    <div key={s.id || i} className="session-item">
                      <span className="session-item__channel">[{s.channel}]</span>
                      <span className="session-item__id">{s.id}</span>
                      <span className="session-item__time">{s.startTime || ''}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="no-active-sessions">No active agent execution threads</div>
            )}
          </section>
        </div>

      </div>
    </div>
  );
}
