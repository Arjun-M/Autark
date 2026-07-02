import { useState } from 'react';
import { login } from '../api';

export default function Auth({ onAuth }) {
  const [secret, setSecret] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!secret.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await login(secret);
      localStorage.setItem('autark_token', res.token);
      onAuth();
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo-wrap">
          <img src="/autark.svg" alt="Autark" className="auth-logo-svg" />
        </div>
        <h1 className="auth-title">Authentication Required</h1>
        <p className="auth-desc">Enter your AUTARK_SECRET_KEY to access the WebUI</p>
        <form onSubmit={handleSubmit} className="auth-form">
          <div className="auth-input-wrap">
            <input
              type="password"
              className="auth-input"
              placeholder="Enter secret key..."
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              autoFocus
            />
          </div>
          {error && <p className="auth-error">{error}</p>}
          <button type="submit" className="auth-btn" disabled={loading || !secret.trim()}>
            {loading ? 'Authenticating...' : 'Unlock'}
          </button>
        </form>
      </div>
    </div>
  );
}
