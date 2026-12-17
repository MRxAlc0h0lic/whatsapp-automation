'use strict';

const $ = (id) => document.getElementById(id);
const socket = io();
let state = { status: 'DISCONNECTED', busy: false };
let started = false; // a server session exists for this tab
let validCount = 0;
let running = false;
let config = { requiresCode: false, available: true };

const BADGE = { DISCONNECTED: 'off', STARTING: 'auth', QR_READY: 'qr', AUTHENTICATED: 'auth', READY: 'ready' };
const MESSAGES = {
  DISCONNECTED: 'Press “Connect WhatsApp” to get a QR code.',
  STARTING: 'Preparing a private WhatsApp session… this can take up to a minute.',
  QR_READY: 'Scan the QR code with your phone.',
  AUTHENTICATED: 'Authenticated. Loading your chats…',
  READY: 'Connected. You can create your group below.',
};

function el(tag, props = {}, text) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  if (text !== undefined) e.textContent = text;
  return e;
}

function renderStatus(s) {
  state = s;
  const badge = $('badge');
  badge.textContent = s.status;
  badge.className = `badge ${BADGE[s.status] || 'off'}`;
  $('qr-box').classList.toggle('hidden', !(s.status === 'QR_READY' && s.qr));
  if (s.qr) $('qr').src = s.qr;
  $('account').textContent = s.info && s.info.number ? `+${s.info.number}${s.info.name ? ' · ' + s.info.name : ''}` : '';
  $('state-msg').textContent = s.error || MESSAGES[s.status] || '';
  const active = started && s.status !== 'DISCONNECTED';
  $('btn-connect').classList.toggle('hidden', active);
  $('code-box').classList.toggle('hidden', !config.requiresCode || active);
  $('btn-finish').classList.toggle('hidden', !active);
  $('btn-finish').disabled = !!s.busy;
  updateCreateButton();
}

function updateCreateButton() {
  const ok = state.status === 'READY' && !state.busy && !running && validCount > 0 &&
    $('group-name').value.trim() && $('consent').checked;
  $('btn-create').disabled = !ok;
}

function showError(msg) {
  const p = $('form-error');
  p.textContent = msg || '';
  p.classList.toggle('hidden', !msg);
}

// ---- live number counter -------------------------------------------------------
let parseTimer;
function scheduleParse() {
  clearTimeout(parseTimer);
  parseTimer = setTimeout(async () => {
    try {
      const r = await fetch('/api/parse', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ numbers: $('numbers').value }),
      });
      const data = await r.json();
      validCount = data.summary.valid;
      $('counter').textContent = `${validCount} valid number${validCount === 1 ? '' : 's'}`;
      const skipped = data.skipped || [];
      $('skipped-box').classList.toggle('hidden', skipped.length === 0);
      $('skipped-sum').textContent = `${skipped.length} skipped (duplicates / invalid)`;
      $('skipped-list').replaceChildren(...skipped.slice(0, 200).map((s) => el('li', {}, `${s.input} — ${s.reason}`)));
    } catch (_) { /* server restarting */ }
    updateCreateButton();
  }, 250);
}

$('numbers').addEventListener('input', scheduleParse);
$('group-name').addEventListener('input', updateCreateButton);
$('consent').addEventListener('change', updateCreateButton);
$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  $('numbers').value = await f.text();
  e.target.value = '';
  scheduleParse();
});

// ---- connection ----------------------------------------------------------------------
$('btn-connect').addEventListener('click', () => {
  showError('');
  $('closed-msg').classList.add('hidden');
  $('btn-connect').disabled = true;
  socket.emit('start', { code: $('code').value.trim() }, (res) => {
    $('btn-connect').disabled = false;
    if (res && res.error) { $('state-msg').textContent = res.error; return; }
    started = true;
    renderStatus({ ...state, status: 'STARTING', error: null });
  });
});

$('btn-finish').addEventListener('click', () => {
  if (!confirm('Disconnect your WhatsApp from this server?\nهل تريد فصل حسابك من هذا الخادم؟')) return;
  $('btn-finish').disabled = true;
  $('state-msg').textContent = 'Disconnecting your WhatsApp… (up to 20 seconds)';
  socket.emit('finish');
});

socket.on('config', (c) => { config = c; renderStatus(state); });
socket.on('status', (s) => { started = true; renderStatus(s); });
socket.on('closed', ({ reason }) => {
  started = false;
  running = false;
  renderStatus({ status: 'DISCONNECTED', busy: false, info: null, qr: null, error: null });
  const m = $('closed-msg');
  m.textContent = reason;
  m.classList.remove('hidden');
});
socket.on('disconnect', () => { started = false; renderStatus({ status: 'DISCONNECTED', busy: false, error: 'Connection to the server lost. Reload the page.' }); });
socket.on('progress', (p) => setProgress(p.done, p.total, p.message));

// ---- create group ----------------------------------------------------------------------
$('btn-create').addEventListener('click', () => {
  showError('');
  running = true;
  updateCreateButton();
  resetResults();
  setProgress(0, 1, 'Starting…');
  socket.emit('create-group', {
    groupName: $('group-name').value.trim(), numbers: $('numbers').value, consent: $('consent').checked,
  }, (data) => {
    running = false;
    if (!data || data.error) { showError((data && data.error) || 'Something went wrong.'); setProgress(0, 1, 'Not started'); }
    else renderReport(data);
    updateCreateButton();
  });
});

function setProgress(done, total, text) {
  $('bar-fill').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  $('progress-text').textContent = text;
}

function resetResults() {
  $('summary').classList.add('hidden');
  $('invite').classList.add('hidden');
  $('results').classList.add('hidden');
  $('results').querySelector('tbody').replaceChildren();
}

function renderReport(rep) {
  $('s-added').textContent = rep.added.length;
  $('s-pending').textContent = rep.pending.length;
  $('s-failed').textContent = rep.failed.length;
  $('summary').classList.remove('hidden');

  const rows = [
    ...rep.added.map((x) => ({ n: x.number, tag: ['ok', 'Added'], d: '' })),
    ...rep.pending.map((x) => ({ n: x.number, tag: ['warn', 'Invite / Pending'], d: x.reason })),
    ...rep.failed.map((x) => ({ n: x.number, tag: ['bad', 'Failed'], d: x.reason })),
  ];
  $('results').querySelector('tbody').replaceChildren(...rows.map((r) => {
    const tr = el('tr');
    tr.append(el('td', { className: 'n' }, `+${r.n}`));
    const td = el('td');
    td.append(el('span', { className: `tag ${r.tag[0]}` }, r.tag[1]));
    tr.append(td, el('td', {}, r.d));
    return tr;
  }));
  $('results').classList.toggle('hidden', rows.length === 0);

  const inv = $('invite');
  inv.replaceChildren();
  if (rep.inviteLink) {
    inv.append('Invite link for anyone who could not be added: ');
    inv.append(el('a', { href: rep.inviteLink, target: '_blank', rel: 'noopener' }, rep.inviteLink));
    inv.classList.remove('hidden');
  }
  if (rep.error) { showError(rep.error); setProgress(0, 1, 'Stopped'); }
  else setProgress(1, 1, `Done — group “${rep.groupName}” created.`);
}

scheduleParse();
