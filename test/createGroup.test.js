'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { WhatsAppSession } = require('../src/whatsappClient');

function sessionWith(client) {
  const s = new WhatsAppSession({ id: 't' });
  s.client = client;
  return s;
}

test('uses whatsapp-web.js result when it works', async () => {
  const ok = { title: 'T', gid: { _serialized: 'g@g.us' }, participants: {} };
  const s = sessionWith({ createGroup: async () => ok, pupPage: { evaluate: async () => { throw new Error('must not run'); } } });
  assert.strictEqual(await s._createGroupRaw('T', ['1@c.us']), ok);
});

test('falls back inside the page when the library only returns an error string', async () => {
  const alt = { title: 'T', gid: { _serialized: 'g2@g.us' }, participants: {}, diag: { module: 'WAWebX' } };
  const s = sessionWith({
    createGroup: async () => 'CreateGroupError: An unknown error occupied while creating a group',
    pupPage: { evaluate: async () => alt },
  });
  assert.strictEqual((await s._createGroupRaw('T', ['1@c.us'])).gid._serialized, 'g2@g.us');
});

test('reports the real reason and diagnostics when both paths fail', async () => {
  const s = sessionWith({
    createGroup: async () => 'CreateGroupError: An unknown error occupied while creating a group',
    pupPage: { evaluate: async () => ({ error: 'No module found', diag: { waVersion: '2.3000.1', module: null } }) },
  });
  await assert.rejects(() => s._createGroupRaw('T', ['1@c.us']), (e) => {
    assert.match(e.message, /No module found/);
    assert.match(e.message, /library said: CreateGroupError/);
    assert.strictEqual(e.diagnostic.waVersion, '2.3000.1');
    return true;
  });
});

test('createGroup() puts the real reason in the report instead of a generic message', async () => {
  const s = sessionWith({
    getNumberId: async (n) => ({ _serialized: `${n}@c.us` }),
    createGroup: async () => 'CreateGroupError: x',
    pupPage: { evaluate: async () => ({ error: 'Group-creation module missing', diag: { waVersion: '9' } }) },
  });
  s.status = 'READY';
  const rep = await s.createGroup('Class', [{ number: '201012345678', jid: '201012345678@c.us' }]);
  assert.match(rep.error, /Group-creation module missing/);
  assert.strictEqual(rep.diagnostic.waVersion, '9');
  assert.strictEqual(rep.groupId, null);
});
