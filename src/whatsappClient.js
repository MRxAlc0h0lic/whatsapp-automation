'use strict';

const EventEmitter = require('events');
const QRCode = require('qrcode');
const { Client, NoAuth } = require('whatsapp-web.js');

const STATUS = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  STARTING: 'STARTING', // Chromium is launching (a few seconds)
  QR_READY: 'QR_READY',
  AUTHENTICATED: 'AUTHENTICATED',
  READY: 'READY',
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const randomDelay = (minMs, maxMs) => sleep(minMs + Math.floor(Math.random() * (maxMs - minMs + 1)));
const errMsg = (e) => (e && e.message ? e.message : String(e));
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);


/**
 * Runs INSIDE the WhatsApp Web page. whatsapp-web.js hard-codes the module name "WAWebGroupCreateJob" and
 * swallows every error (it returns the string "CreateGroupError..."). WhatsApp renames internal modules
 * often, so this fallback searches for any module that exports createGroup() and reports the real error.
 */
async function createGroupInPage(title, jids) {
  const diag = { waVersion: window.Debug && window.Debug.VERSION, module: null, attempts: [] };
  try {
    const req = window.require;
    const map = req('__debug').modulesMap;
    let mod = null;
    const probe = (n) => {
      try { const m = req(n); if (m && typeof m.createGroup === 'function') { mod = m; diag.module = n; return true; } } catch (_) { /* not loadable */ }
      return false;
    };
    if (!probe('WAWebGroupCreateJob')) {
      for (const n of Object.keys(map)) {
        if (/^WAWeb.*Group.*(Job|Action|Api)$/.test(n) && probe(n)) break;
      }
    }
    if (!mod) return { error: 'WhatsApp Web has no group-creation module that this app knows (WhatsApp changed its site). Update whatsapp-web.js.', diag };

    const widFactory = req('WAWebWidFactory');
    const exists = req('WAWebQueryExistsJob');
    const wids = [];
    for (const j of jids) {
      const w = widFactory.createWid(j);
      const r = await exists.queryWidExists(w);
      if (r && r.wid) wids.push({ phoneNumber: w });
    }
    if (wids.length === 0) return { error: 'None of the numbers are registered on WhatsApp.', diag };

    const base = { memberAddMode: false, membershipApprovalMode: false, announce: false, restrict: false, ephemeralDuration: 0 };
    const shapes = [
      { ...base, addressingModeOverride: 'lid', title },
      { ...base, title },
      { ...base, addressingModeOverride: 'lid', subject: title },
    ];
    let result = null;
    for (const opts of shapes) {
      try { result = await mod.createGroup(opts, wids); if (result && result.wid) break; diag.attempts.push('empty result'); }
      catch (e) { diag.attempts.push(String((e && e.message) || e).slice(0, 160)); }
    }
    if (!result || !result.wid) return { error: 'WhatsApp rejected the group creation request.', diag };

    const data = {};
    for (const p of result.participants || []) {
      let wid = p.wid;
      try { if (wid && wid.server === 'lid') wid = req('WAWebApiContact').getPhoneNumber(wid) || wid; } catch (_) { /* keep lid */ }
      const id = wid && (wid._serialized || wid.$1);
      if (!id) continue;
      const statusCode = p.error || 200;
      data[id] = { statusCode, message: statusCode === 200 ? 'added' : `status ${statusCode}`, isGroupCreator: p.type === 'superadmin', isInviteV4Sent: false };
    }
    return { title, gid: { _serialized: result.wid._serialized || result.wid.$1 }, participants: data, diag };
  } catch (e) {
    return { error: `Group creation script failed: ${String((e && e.message) || e).slice(0, 200)}`, diag };
  }
}

/**
 * One isolated WhatsApp Web session (its own Chromium) for ONE visitor.
 * Nothing is stored on disk (NoAuth): when the session is destroyed the professor's
 * account is logged out from this server, so the link to their phone is removed.
 *
 * Emits: 'status' (state object), 'progress' ({phase, done, total, message}).
 */
class WhatsAppSession extends EventEmitter {
  constructor({ id, chromePath, batchSize = 5 } = {}) {
    super();
    this.id = id;
    this.chromePath = chromePath;
    this.batchSize = batchSize;
    this.client = null;
    this.initPromise = null;
    this.status = STATUS.DISCONNECTED;
    this.qr = null;
    this.info = null;
    this.error = null;
    this.busy = false;
    this.destroyed = false;
    this.lastActivity = Date.now();
    this.startedAt = Date.now();
  }

  touch() { this.lastActivity = Date.now(); }

  getState() {
    return { status: this.status, qr: this.qr, info: this.info, error: this.error, busy: this.busy };
  }

  _set(status, patch = {}) {
    if (this.destroyed) return;
    this.status = status;
    if (status !== STATUS.QR_READY) this.qr = null;
    Object.assign(this, patch);
    this.emit('status', this.getState());
  }

  async start() {
    if (this.client || this.destroyed) return;
    this._set(STATUS.STARTING, { error: null });
    const client = new Client({
      authStrategy: new NoAuth(),
      puppeteer: {
        headless: true,
        executablePath: this.chromePath || undefined,
        args: [
          '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
          '--disable-gpu', '--disable-extensions', '--no-first-run', '--mute-audio',
        ],
      },
    });
    this.client = client;

    client.on('qr', async (qr) => {
      this.touch();
      try {
        this.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 });
        this._set(STATUS.QR_READY, { info: null });
      } catch (e) { this._set(STATUS.DISCONNECTED, { error: `QR error: ${errMsg(e)}` }); }
    });
    client.on('authenticated', () => { this.touch(); this._set(STATUS.AUTHENTICATED, { error: null }); });
    client.on('auth_failure', (m) => this._fail(`Authentication failed: ${m}`));
    client.on('ready', () => {
      this.touch();
      const wid = client.info && client.info.wid ? client.info.wid.user : null;
      this._set(STATUS.READY, { info: { number: wid, name: client.info && client.info.pushname }, error: null });
    });
    client.on('disconnected', (reason) => this._fail(`Disconnected: ${reason}`));

    this.initPromise = client.initialize();
    try {
      await this.initPromise;
    } catch (e) {
      if (!this.destroyed) await this._fail(`Could not start WhatsApp Web: ${errMsg(e)}`);
    }
  }

  async _fail(message) {
    await this.destroy({ logout: false });
    this.emit('closed', { reason: message });
  }

  /** Logs the account out of this server (unlinks the device) and kills Chromium. Idempotent. */
  async destroy({ logout = true } = {}) {
    if (this.destroyed) return;
    this.destroyed = true;
    const c = this.client;
    this.client = null;
    if (c) {
      // If Chromium is still launching, wait for it so it can be shut down (otherwise it would leak).
      if (this.initPromise) { try { await withTimeout(this.initPromise.catch(() => {}), 90000); } catch (_) { /* kill below */ } }
      // whatsapp-web.js re-injects its scripts on every page navigation without catching errors;
      // detach that handler first so closing the browser cannot raise an unhandled rejection.
      try { if (c.pupPage) c.pupPage.removeAllListeners('framenavigated'); } catch (_) { /* page gone */ }
      if (logout && (this.status === STATUS.READY || this.status === STATUS.AUTHENTICATED)) {
        try { await withTimeout(c.logout(), 15000); } catch (_) { /* best effort */ }
      }
      try { await withTimeout(c.destroy(), 15000); } catch (_) { /* browser already gone */ }
      try { // make sure no orphan Chromium survives
        const proc = c.pupBrowser && c.pupBrowser.process && c.pupBrowser.process();
        if (proc && !proc.killed) proc.kill('SIGKILL');
      } catch (_) { /* ignore */ }
    }
    this.status = STATUS.DISCONNECTED;
    this.qr = null;
    this.info = null;
    this.emit('status', this.getState());
  }

  isReady() { return this.status === STATUS.READY && !!this.client && !this.destroyed; }

  _progress(p) { this.touch(); this.emit('progress', p); }

  /**
   * Creates a group and adds participants in small batches with 1-2 s random pauses.
   * Bad numbers never abort the run; they are reported. Phone numbers are never logged.
   */
  async createGroup(title, participants) {
    if (!this.isReady()) throw new Error('WhatsApp is not connected. Scan the QR code first.');
    if (this.busy) throw new Error('A group is already being created.');
    this.busy = true;
    this.emit('status', this.getState());

    const report = { groupName: title, groupId: null, inviteLink: null, added: [], pending: [], failed: [] };
    const total = participants.length;
    let done = 0;
    const step = (message, n = 0) => {
      done += n;
      this._progress({ phase: 'running', done, total: total * 2, message }); // 2 phases: lookup + add
    };

    try {
      step('Checking which numbers are on WhatsApp...');
      const registered = [];
      for (const p of participants) {
        try {
          const id = await this.client.getNumberId(p.number);
          if (id) registered.push({ ...p, jid: id._serialized });
          else report.failed.push({ number: p.number, reason: 'Not registered on WhatsApp' });
        } catch (e) {
          report.failed.push({ number: p.number, reason: `Lookup failed: ${errMsg(e)}` });
        }
        step(`Checked +${p.number}`, 1);
        await randomDelay(200, 500);
      }
      done = total + report.failed.length;
      if (registered.length === 0) {
        throw new Error('None of the numbers are registered on WhatsApp, so no group was created.');
      }

      const batches = [];
      for (let i = 0; i < registered.length; i += this.batchSize) batches.push(registered.slice(i, i + this.batchSize));

      step(`Creating group "${title}"...`);
      const first = batches.shift();
      const created = await this._createGroupRaw(title, first.map((p) => p.jid));
      report.groupId = created.gid._serialized;
      this._record(report, first, created.participants);
      step(`Group created with ${first.length} first member(s)`, first.length);

      let chat = null;
      try { chat = await this.client.getChatById(report.groupId); } catch (_) { /* handled below */ }

      for (const batch of batches) {
        await randomDelay(1000, 2000);
        if (!chat) {
          batch.forEach((p) => report.failed.push({ number: p.number, reason: 'Group chat unavailable' }));
          step('Skipped batch (group chat unavailable)', batch.length);
          continue;
        }
        try {
          const res = await chat.addParticipants(batch.map((p) => p.jid), { autoSendInviteV4: true, comment: '' });
          if (typeof res === 'string') batch.forEach((p) => report.failed.push({ number: p.number, reason: res }));
          else this._record(report, batch, res);
        } catch (e) {
          batch.forEach((p) => report.failed.push({ number: p.number, reason: errMsg(e) }));
        }
        step(`Processed batch of ${batch.length}`, batch.length);
      }

      if (chat) {
        try { report.inviteLink = `https://chat.whatsapp.com/${await chat.getInviteCode()}`; } catch (_) { /* optional */ }
      }
      this._progress({ phase: 'done', done: total * 2, total: total * 2, message: 'Finished' });
    } catch (e) {
      report.error = errMsg(e);
      if (e && e.diagnostic) report.diagnostic = e.diagnostic;
      this._progress({ phase: 'error', done, total: total * 2, message: report.error });
    } finally {
      this.busy = false;
      this.emit('status', this.getState());
    }

    report.summary = {
      requested: total, added: report.added.length, pending: report.pending.length, failed: report.failed.length,
    };
    return report;
  }


  /**
   * Creates the group. Tries whatsapp-web.js first; if that fails (it hides the real reason), runs the
   * fallback inside the page and throws an Error that carries the real reason and diagnostics.
   */
  async _createGroupRaw(title, jids) {
    let libResult;
    try { libResult = await this.client.createGroup(title, jids); } catch (e) { libResult = `CreateGroupError: ${errMsg(e)}`; }
    if (libResult && libResult.gid) return libResult;

    const libMsg = typeof libResult === 'string' ? libResult : 'no result';
    let alt;
    try { alt = await this.client.pupPage.evaluate(createGroupInPage, title, jids); } catch (e) { alt = { error: `fallback failed: ${errMsg(e)}` }; }
    if (alt && alt.gid) return alt;

    const err = new Error(`Could not create the group. ${alt && alt.error ? alt.error : 'Unknown error.'} (library said: ${libMsg})`);
    err.diagnostic = alt && alt.diag;
    console.error('[createGroup failed]', err.message, JSON.stringify(err.diagnostic || {}));
    throw err;
  }

  /** Maps WhatsApp's per-participant result codes onto added / pending / failed. */
  _record(report, batch, results) {
    const map = results || {};
    for (const p of batch) {
      const r = map[p.jid] || map[p.jid.replace('@c.us', '')];
      const code = r ? Number(r.statusCode !== undefined ? r.statusCode : r.code) : NaN;
      if (!r) {
        report.pending.push({ number: p.number, reason: 'No confirmation from WhatsApp; check the group' });
      } else if (code === 200 || code === 409) {
        report.added.push({ number: p.number });
      } else if (code === 403) {
        report.pending.push({
          number: p.number,
          reason: r.isInviteV4Sent ? 'Privacy settings: invitation sent to the student' : 'Privacy settings: share the invite link',
        });
      } else {
        report.failed.push({ number: p.number, reason: r.message || `WhatsApp status ${code}` });
      }
    }
  }
}

module.exports = { WhatsAppSession, STATUS, createGroupInPage };
