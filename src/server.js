'use strict';

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { WhatsAppSession } = require('./whatsappClient');
const { SessionManager } = require('./sessionManager');
const { parseNumbers } = require('./utils/numberParser');

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const CONFIG = {
  port: num(process.env.PORT, 3001),
  host: process.env.HOST || '127.0.0.1', // the Dockerfile sets 0.0.0.0
  defaultCountry: process.env.DEFAULT_COUNTRY_CODE || '20',
  maxParticipants: num(process.env.MAX_PARTICIPANTS, 256),
  batchSize: num(process.env.BATCH_SIZE, 5),
  maxSessions: num(process.env.MAX_SESSIONS, 2),
  idleMs: num(process.env.IDLE_MINUTES, 10) * 60 * 1000,
  pairingMs: num(process.env.QR_MINUTES, 5) * 60 * 1000,
  accessCode: process.env.ACCESS_CODE || '', // optional: protects a public link from strangers
  chromePath: process.env.PUPPETEER_EXECUTABLE_PATH || process.env.CHROME_PATH || undefined,
};

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch (_) { return false; }
}

function codeMatches(given) {
  if (!CONFIG.accessCode) return true;
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(CONFIG.accessCode).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Tiny in-memory limiter: max N session starts per IP per window. */
function makeStartLimiter(max = 10, windowMs = 10 * 60 * 1000) {
  const hits = new Map();
  return (ip) => {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) { hits.set(ip, list); return false; }
    list.push(now);
    hits.set(ip, list);
    return true;
  };
}

function createApp(manager) {
  const app = express();
  app.set('trust proxy', 1); // Render / Railway sit behind one proxy
  app.use(express.json({ limit: '1mb' }));

  app.get('/healthz', (req, res) => res.json({ ok: true, sessions: manager.size, max: manager.maxSessions }));

  app.use('/api', (req, res, next) => {
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    next();
  });

  // Stateless preview used by the live counter.
  app.post('/api/parse', (req, res) => {
    const r = parseNumbers(String((req.body && req.body.numbers) || ''), { defaultCountry: CONFIG.defaultCountry });
    res.json({ summary: r.summary, skipped: r.skipped.slice(0, 300), numbers: r.valid.map((v) => v.number) });
  });

  app.use(express.static(path.join(__dirname, '..', 'public')));
  return app;
}

// One visitor's closed browser must never take the whole server (and every other session) down.
const BROWSER_GONE = /Target closed|Session closed|Protocol error|Execution context was destroyed|Navigating frame was detached|Connection closed/i;
function installCrashGuards() {
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason && reason.message ? reason.message : String(reason));
  });
  process.on('uncaughtException', (err) => {
    if (err && BROWSER_GONE.test(String(err.message))) {
      console.error('[ignored browser error]', err.message);
      return;
    }
    console.error('[fatal]', err);
    process.exit(1);
  });
}

function start() {
  installCrashGuards();
  const manager = new SessionManager({
    maxSessions: CONFIG.maxSessions, idleMs: CONFIG.idleMs, pairingMs: CONFIG.pairingMs,
    factory: (id) => new WhatsAppSession({ id, chromePath: CONFIG.chromePath, batchSize: CONFIG.batchSize }),
  });
  const app = createApp(manager);
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false },
    maxHttpBufferSize: 2e6,
    allowRequest: (req, cb) => cb(null, sameOrigin(req)), // only pages served by this app may connect
  });
  const allowStart = makeStartLimiter();

  manager.onExpire = (id, reason) => {
    const s = io.sockets.sockets.get(id);
    if (s) s.emit('closed', { reason });
  };
  manager.startSweeper();

  io.on('connection', (socket) => {
    socket.emit('config', {
      requiresCode: !!CONFIG.accessCode,
      available: manager.hasCapacity(),
      idleMinutes: Math.round(CONFIG.idleMs / 60000),
    });

    const close = async (reason, logout = true) => {
      await manager.destroy(socket.id, { logout });
      socket.emit('closed', { reason });
    };

    socket.on('start', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!codeMatches(payload && payload.code)) return reply({ error: 'Wrong access code.' });
      if (manager.get(socket.id)) return reply({ ok: true });
      if (!allowStart(socket.handshake.address)) return reply({ error: 'Too many attempts. Try again in a few minutes.' });
      const session = manager.create(socket.id);
      if (!session) return reply({ error: 'The server is busy with other professors. Please try again in a few minutes.' });

      session.on('status', (s) => socket.emit('status', s));
      session.on('progress', (p) => socket.emit('progress', p));
      session.on('closed', ({ reason }) => { manager.destroy(socket.id, { logout: false }); socket.emit('closed', { reason }); });
      reply({ ok: true });
      session.start().catch(() => {});
    });

    socket.on('create-group', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      const session = manager.get(socket.id);
      const groupName = String((payload && payload.groupName) || '').trim();
      if (!session || !session.isReady()) return reply({ error: 'WhatsApp is not connected. Scan the QR code first.' });
      if (!groupName) return reply({ error: 'Group name is required.' });
      if (groupName.length > 100) return reply({ error: 'Group name is too long (max 100 characters).' });
      if (!(payload && payload.consent === true)) {
        return reply({ error: 'Please confirm that everyone on the list agreed to be added.' });
      }
      const parsed = parseNumbers(String(payload.numbers || ''), { defaultCountry: CONFIG.defaultCountry });
      if (parsed.valid.length === 0) return reply({ error: 'No valid phone numbers were found.' });
      if (parsed.valid.length > CONFIG.maxParticipants) {
        return reply({ error: `Too many numbers (${parsed.valid.length}). The limit is ${CONFIG.maxParticipants}.` });
      }
      try {
        const report = await session.createGroup(groupName, parsed.valid);
        report.skippedInput = parsed.skipped.slice(0, 300);
        reply(report);
        if (report.groupId) { // done: free the server and unlink the professor's account
          setTimeout(() => close('Group created. Your WhatsApp was disconnected from this server.'), 2000);
        }
      } catch (e) {
        reply({ error: e.message || 'Unexpected error.' });
      }
    });

    socket.on('finish', () => close('Disconnected. Your WhatsApp is no longer linked to this server.'));
    socket.on('disconnect', () => { manager.destroy(socket.id); }); // tab closed: free Chromium + unlink
  });

  server.listen(CONFIG.port, CONFIG.host, () => {
    console.log(`WhatsApp Automation listening on http://localhost:${CONFIG.port} (max ${CONFIG.maxSessions} sessions)`);
  });

  const shutdown = async () => {
    try { await manager.destroyAll(); } catch (_) { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return { server, io, manager };
}

if (require.main === module) start();

module.exports = { createApp, start, CONFIG };
