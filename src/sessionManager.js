'use strict';

/**
 * Keeps at most `maxSessions` WhatsApp sessions alive (one per visitor / socket id)
 * and removes idle ones so a small server never runs out of RAM.
 */
class SessionManager {
  /**
   * @param {object} opts
   * @param {(id: string) => object} opts.factory  creates a session (must expose destroy(), lastActivity, status)
   * @param {number} [opts.maxSessions]
   * @param {number} [opts.idleMs]      idle limit once connected
   * @param {number} [opts.pairingMs]   limit for scanning the QR code
   */
  constructor({ factory, maxSessions = 2, idleMs = 10 * 60 * 1000, pairingMs = 5 * 60 * 1000 } = {}) {
    this.factory = factory;
    this.maxSessions = maxSessions;
    this.idleMs = idleMs;
    this.pairingMs = pairingMs;
    this.sessions = new Map();
    this.timer = null;
    this.onExpire = null; // (id, reason) => void
  }

  get size() { return this.sessions.size; }
  get(id) { return this.sessions.get(id) || null; }
  hasCapacity() { return this.sessions.size < this.maxSessions; }

  /** Creates the session for `id`, or returns null when the server is full. */
  create(id) {
    if (this.sessions.has(id)) return this.sessions.get(id);
    if (!this.hasCapacity()) return null;
    const session = this.factory(id);
    this.sessions.set(id, session);
    return session;
  }

  async destroy(id, opts) {
    const s = this.sessions.get(id);
    if (!s) return;
    this.sessions.delete(id);
    try { await s.destroy(opts); } catch (_) { /* already gone */ }
  }

  /** Destroys sessions that were idle for too long. Returns the ids that were removed. */
  async sweep(now = Date.now()) {
    const expired = [];
    for (const [id, s] of this.sessions) {
      if (s.busy) continue; // never interrupt a running job
      const limit = s.status === 'READY' ? this.idleMs : this.pairingMs;
      if (now - s.lastActivity > limit) expired.push(id);
    }
    for (const id of expired) {
      await this.destroy(id);
      if (this.onExpire) this.onExpire(id, 'Session closed because of inactivity.');
    }
    return expired;
  }

  startSweeper(everyMs = 30 * 1000) {
    this.stopSweeper();
    this.timer = setInterval(() => { this.sweep().catch(() => {}); }, everyMs);
    if (this.timer.unref) this.timer.unref();
  }

  stopSweeper() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async destroyAll() {
    this.stopSweeper();
    await Promise.all([...this.sessions.keys()].map((id) => this.destroy(id)));
  }
}

module.exports = { SessionManager };
