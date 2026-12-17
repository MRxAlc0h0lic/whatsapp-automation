'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SessionManager } = require('../src/sessionManager');

function fakeSession(id) {
  return { id, status: 'QR_READY', busy: false, lastActivity: Date.now(), destroyed: false, async destroy() { this.destroyed = true; } };
}

test('each visitor gets an isolated session and the cap is enforced', () => {
  const m = new SessionManager({ factory: fakeSession, maxSessions: 2 });
  const a = m.create('a');
  const b = m.create('b');
  assert.notStrictEqual(a, b);
  assert.strictEqual(m.create('c'), null); // server full
  assert.strictEqual(m.create('a'), a);    // same visitor reuses its session
});

test('destroy frees a slot and calls session.destroy', async () => {
  const m = new SessionManager({ factory: fakeSession, maxSessions: 1 });
  const a = m.create('a');
  await m.destroy('a');
  assert.ok(a.destroyed);
  assert.ok(m.create('b'));
});

test('sweep removes idle sessions but never a busy one', async () => {
  const m = new SessionManager({ factory: fakeSession, maxSessions: 4, idleMs: 1000, pairingMs: 500 });
  const pairing = m.create('pairing'); pairing.lastActivity -= 600;
  const idle = m.create('idle'); idle.status = 'READY'; idle.lastActivity -= 1500;
  const busy = m.create('busy'); busy.status = 'READY'; busy.busy = true; busy.lastActivity -= 99999;
  const fresh = m.create('fresh');
  const expired = await m.sweep();
  assert.deepStrictEqual(expired.sort(), ['idle', 'pairing']);
  assert.ok(pairing.destroyed && idle.destroyed);
  assert.ok(!busy.destroyed && !fresh.destroyed);
});
