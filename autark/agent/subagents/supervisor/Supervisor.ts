/**
 * Supervisor
 *
 * Health monitor for all spawned sub-agents.
 * Responsibilities:
 *   - Heartbeat tracking (detect stale agents)
 *   - Auto-restart on failure (with backoff + circuit breaker)
 *   - Resource limit enforcement (token budgets, wall-clock)
 *   - Aggregate metrics reporting
 */

import { EventEmitter } from 'events';
import type { SubAgentInstance, SubAgentMetrics, SubAgentStatus } from '../types.js';

// ─────────────────────────────────────────────────────────────
// Config
// ─────────────────────────────────────────────────────────────
export interface SupervisorConfig {
  /** How often the supervisor checks all agents (ms, default 10s) */
  tickIntervalMs?: number;
  /** How long an agent can be 'running' without progress before it's considered stale (ms, default 2min) */
  staleThresholdMs?: number;
  /** Max consecutive failures before circuit-breaker trips */
  maxConsecutiveFailures?: number;
  /** Circuit-breaker reset window (ms, default 60s) */
  circuitBreakerWindowMs?: number;
}

// ─────────────────────────────────────────────────────────────
// Per-agent circuit breaker state
// ─────────────────────────────────────────────────────────────
interface CircuitBreakerState {
  consecutiveFailures: number;
  trippedAt?: number;
  halfOpenAt?: number;
}

// ─────────────────────────────────────────────────────────────
// Supervisor events
// ─────────────────────────────────────────────────────────────
export interface SupervisorEvents {
  stale: [agentId: string];
  circuit_open: [agentId: string, reason: string];
  circuit_close: [agentId: string];
  recovery_attempt: [agentId: string, attempt: number];
  metrics_update: [snapshot: SupervisorSnapshot];
}

// ─────────────────────────────────────────────────────────────
// Snapshot for external consumers
// ─────────────────────────────────────────────────────────────
export interface AgentHealthReport {
  agentId: string;
  name: string;
  status: SubAgentStatus;
  circuitOpen: boolean;
  consecutiveFailures: number;
  lastActiveMs: number;   // ms since last activity
  metrics: SubAgentMetrics;
}

export interface SupervisorSnapshot {
  timestamp: number;
  totalAgents: number;
  runningAgents: number;
  failedAgents: number;
  circuitOpenCount: number;
  totalTokensConsumed: number;
  agents: AgentHealthReport[];
}

// ─────────────────────────────────────────────────────────────
// Supervisor
// ─────────────────────────────────────────────────────────────
export class Supervisor extends EventEmitter {
  private readonly cfg: Required<SupervisorConfig>;
  private readonly breakers = new Map<string, CircuitBreakerState>();
  private instances: Map<string, SubAgentInstance>;
  private ticker?: ReturnType<typeof setInterval>;

  constructor(
    instances: Map<string, SubAgentInstance>,
    config: SupervisorConfig = {},
  ) {
    super();
    this.instances = instances;
    this.cfg = {
      tickIntervalMs: config.tickIntervalMs ?? 10_000,
      staleThresholdMs: config.staleThresholdMs ?? 2 * 60_000,
      maxConsecutiveFailures: config.maxConsecutiveFailures ?? 3,
      circuitBreakerWindowMs: config.circuitBreakerWindowMs ?? 60_000,
    };
  }

  // ─────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────

  start(): void {
    if (this.ticker) return;
    this.ticker = setInterval(() => this.tick(), this.cfg.tickIntervalMs);
    // Allow process to exit even if supervisor is running
    this.ticker.unref();
  }

  stop(): void {
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
  }

  // ─────────────────────────────────────────────────────────────
  // Agent tracking
  // ─────────────────────────────────────────────────────────────

  watch(agentId: string): void {
    if (!this.breakers.has(agentId)) {
      this.breakers.set(agentId, { consecutiveFailures: 0 });
    }
  }

  unwatch(agentId: string): void {
    this.breakers.delete(agentId);
  }

  // ─────────────────────────────────────────────────────────────
  // Circuit breaker
  // ─────────────────────────────────────────────────────────────

  recordSuccess(agentId: string): void {
    const state = this.getOrCreateBreaker(agentId);
    if (state.consecutiveFailures > 0 || state.trippedAt) {
      state.consecutiveFailures = 0;
      state.trippedAt = undefined;
      state.halfOpenAt = undefined;
      this.emit('circuit_close', agentId);
    }
  }

  recordFailure(agentId: string): void {
    const state = this.getOrCreateBreaker(agentId);
    state.consecutiveFailures++;

    if (state.consecutiveFailures >= this.cfg.maxConsecutiveFailures && !state.trippedAt) {
      state.trippedAt = Date.now();
      state.halfOpenAt = Date.now() + this.cfg.circuitBreakerWindowMs;
      this.emit('circuit_open', agentId, `${state.consecutiveFailures} consecutive failures`);
    }
  }

  isCircuitOpen(agentId: string): boolean {
    const state = this.breakers.get(agentId);
    if (!state?.trippedAt) return false;

    // Auto-reset to half-open after window expires
    if (state.halfOpenAt && Date.now() > state.halfOpenAt) {
      state.trippedAt = undefined;
      state.halfOpenAt = undefined;
      return false;
    }
    return true;
  }

  getCircuitState(agentId: string): CircuitBreakerState {
    return this.getOrCreateBreaker(agentId);
  }

  // ─────────────────────────────────────────────────────────────
  // Snapshot / metrics
  // ─────────────────────────────────────────────────────────────

  snapshot(): SupervisorSnapshot {
    const agents: AgentHealthReport[] = [];
    let running = 0;
    let failed = 0;
    let circuitOpen = 0;
    let totalTokens = 0;

    for (const [id, instance] of this.instances) {
      const breaker = this.breakers.get(id) ?? { consecutiveFailures: 0 };
      const isOpen = this.isCircuitOpen(id);
      const lastActiveMs = instance.lastActiveAt ? Date.now() - instance.lastActiveAt : Infinity;

      if (instance.status === 'running') running++;
      if (instance.status === 'failed') failed++;
      if (isOpen) circuitOpen++;
      totalTokens += instance.metrics.totalTokensUsed;

      agents.push({
        agentId: id,
        name: instance.config.name,
        status: instance.status,
        circuitOpen: isOpen,
        consecutiveFailures: breaker.consecutiveFailures,
        lastActiveMs,
        metrics: { ...instance.metrics },
      });
    }

    return {
      timestamp: Date.now(),
      totalAgents: this.instances.size,
      runningAgents: running,
      failedAgents: failed,
      circuitOpenCount: circuitOpen,
      totalTokensConsumed: totalTokens,
      agents,
    };
  }

  getAgentHealth(agentId: string): AgentHealthReport | undefined {
    const instance = this.instances.get(agentId);
    if (!instance) return undefined;

    const breaker = this.breakers.get(agentId) ?? { consecutiveFailures: 0 };
    return {
      agentId,
      name: instance.config.name,
      status: instance.status,
      circuitOpen: this.isCircuitOpen(agentId),
      consecutiveFailures: breaker.consecutiveFailures,
      lastActiveMs: instance.lastActiveAt ? Date.now() - instance.lastActiveAt : Infinity,
      metrics: { ...instance.metrics },
    };
  }

  // ─────────────────────────────────────────────────────────────
  // Internal tick
  // ─────────────────────────────────────────────────────────────

  private tick(): void {
    const now = Date.now();

    for (const [id, instance] of this.instances) {
      // ── Stale detection ──────────────────────────────────────
      if (instance.status === 'running' && instance.lastActiveAt) {
        const msSinceActivity = now - instance.lastActiveAt;
        if (msSinceActivity > this.cfg.staleThresholdMs) {
          this.emit('stale', id);
        }
      }

      // ── Circuit breaker half-open check ──────────────────────
      const state = this.breakers.get(id);
      if (state?.trippedAt && state.halfOpenAt && now > state.halfOpenAt) {
        // Transition to half-open (next attempt will test the agent)
        state.trippedAt = undefined;
      }
    }

    // Emit rolling metrics snapshot
    this.emit('metrics_update', this.snapshot());
  }

  private getOrCreateBreaker(agentId: string): CircuitBreakerState {
    if (!this.breakers.has(agentId)) {
      this.breakers.set(agentId, { consecutiveFailures: 0 });
    }
    return this.breakers.get(agentId)!;
  }
}
