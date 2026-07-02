const BASE = '/api';
const UNAUTHORIZED_EVENT = 'autark:unauthorized';

function getToken() {
  return localStorage.getItem('autark_token') || '';
}

async function req(path, opts = {}) {
  const token = getToken();
  const headers = { ...opts.headers };
  if (opts.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth/')) {
      localStorage.removeItem('autark_token');
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    }
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

export { UNAUTHORIZED_EVENT };

export function getHeartbeat() {
  return req('/heartbeat');
}

export function getSettings() {
  return req('/settings');
}

export function updateSettings(settings) {
  return req('/settings', { method: 'PUT', body: JSON.stringify(settings) });
}

export function getAuthStatus() {
  return req('/auth/status');
}

export function login(secret) {
  return req('/auth/login', { method: 'POST', body: JSON.stringify({ secret }) });
}

export function getSessions() {
  return req('/sessions');
}

export function getSessionMessages(key) {
  return req(`/sessions/${encodeURIComponent(key)}`);
}

export function deleteSession(key) {
  return req(`/sessions/${encodeURIComponent(key)}`, { method: 'DELETE' });
}

export function updateSession(key, data) {
  return req(`/sessions/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(data) });
}

export function getWorkspaceFiles() {
  return req('/workspace/files');
}

export function getWorkspaceFile(path) {
  return req(`/workspace/file?path=${encodeURIComponent(path)}`);
}

export function getTasks() {
  return req('/tasks');
}

export function createTask(name, schedule, systemPrompt) {
  return req('/tasks', { method: 'POST', body: JSON.stringify({ name, schedule, systemPrompt }) });
}

export function updateTask(id, data) {
  return req(`/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) });
}

export function deleteTask(id) {
  return req(`/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
