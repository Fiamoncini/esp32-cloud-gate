// Gate PWA. Polls /api/state every 2 s and renders it; every action is a
// small authenticated request. UI text is Brazilian Portuguese.

const $ = (id) => document.getElementById(id);
const TIME_ZONE = 'America/Sao_Paulo';
const POLL_MS = 2000;

const storage = {
  get token() { return localStorage.getItem('gate.token') || ''; },
  set token(v) { v ? localStorage.setItem('gate.token', v) : localStorage.removeItem('gate.token'); },
  get name() { return localStorage.getItem('gate.name') || ''; },
  set name(v) { localStorage.setItem('gate.name', v); },
};

// A shared link can carry the token in the fragment (#t=...). Fragments never
// reach the server or its logs; it is stored and removed from the address bar.
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.get('t')) {
  storage.token = fragment.get('t');
  history.replaceState(null, '', location.pathname);
}

class HttpError extends Error {
  constructor(status, code) { super(code || `http_${status}`); this.status = status; }
}

async function api(path, { method = 'GET', body, token = storage.token } = {}) {
  const res = await fetch(path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new HttpError(res.status, data?.error);
  return data;
}

const ERROR_TEXT = {
  offline: 'portão sem internet',
  busy: 'aguarde, o portão ainda está em movimento',
  too_many_attempts: 'muitas tentativas, aguarde 15 min',
  invalid_time: 'horário inválido',
  too_many_schedules: 'limite de 20 horários',
};
const errorText = (err) => ERROR_TEXT[err.message] ?? (err instanceof TypeError ? 'sem conexão' : 'erro, tente de novo');

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ------------------------------------------------------------------ login

function showLogin(message = '') {
  $('login-error').textContent = message;
  $('login-token').value = '';
  $('login').hidden = false;
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const token = $('login-token').value.trim();
  const submit = $('login-submit');
  submit.disabled = true;
  submit.textContent = 'Verificando…';
  try {
    const state = await api('/api/state', { token });
    storage.token = token;
    $('login').hidden = true;
    render(state);
    resubscribePush();
  } catch (err) {
    $('login-error').textContent = err.status === 401 ? 'Senha incorreta' : errorText(err);
    $('login-token').value = '';
    $('login-token').classList.add('invalid');
    setTimeout(() => $('login-token').classList.remove('invalid'), 900);
  } finally {
    submit.disabled = false;
    submit.textContent = 'Entrar';
  }
});

// ------------------------------------------------------------------ formatting

const formatIn = (t, options) => new Date(t).toLocaleString('pt-BR', { timeZone: TIME_ZONE, ...options });
const dayKey = (t) => formatIn(t, { year: 'numeric', month: '2-digit', day: '2-digit' });

function when(t) {
  const time = formatIn(t, { hour: '2-digit', minute: '2-digit' });
  if (dayKey(t) === dayKey(Date.now())) return `hoje ${time}`;
  if (dayKey(t) === dayKey(Date.now() - 864e5)) return `ontem ${time}`;
  return `${formatIn(t, { day: '2-digit', month: '2-digit' })} ${time}`;
}

function duration(seconds) {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h`;
  const days = Math.round(seconds / 86400);
  return `${days} ${days === 1 ? 'dia' : 'dias'}`;
}

const clockText = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function greeting() {
  const hour = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: TIME_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const text = hour >= 5 && hour < 12 ? 'Bom dia' : hour >= 12 && hour < 18 ? 'Boa tarde' : 'Boa noite';
  $('greeting').textContent = storage.name ? `${text}, ${storage.name}` : text;
}

// ------------------------------------------------------------------ state + rendering

const view = {
  state: null,            // last /api/state response
  noNetwork: false,
  phase: 'ready',
  travelEndsAt: 0,
  waitingSince: 0,        // local tap waiting for the server to confirm
  autoCloseAt: 0,
  autoCloseOwner: '',
  minutes: 0,
  cache: {},
};

const QUALITY = { excellent: 'ótimo', good: 'bom', weak: 'fraco', very_weak: 'muito fraco' };

function eventRow(entry) {
  const who = entry.actor ? `<b>${entry.actor === storage.name ? 'Você' : escapeHtml(entry.actor)}</b> ` : '';
  return `<div class="event"><span>${who}${escapeHtml(entry.text)}</span><time>${when(entry.at)}</time></div>`;
}

/** Writes innerHTML only when it changed, so open sheets do not flicker. */
function setHtml(id, html) {
  if (view.cache[id] === html) return;
  view.cache[id] = html;
  $(id).innerHTML = html;
}

function renderDevice(device) {
  const el = $('device-info');
  if (!device) { el.hidden = true; return; }
  const row = (title, detail) => `<div class="row"><div><b>${title}</b><span>${detail}</span></div></div>`;
  let html = '<small>Conexão do portão</small>';
  if (device.rssi != null) {
    const s = device.signal;
    const span = s && (s.minutes >= 120 ? `${Math.round(s.minutes / 60)} h` : `${s.minutes} min`);
    html += row(`Sinal do Wi-Fi: ${QUALITY[device.quality] ?? '?'}`,
      `${device.rssi} dBm agora${s ? ` · pior ${s.worst} dBm, média ${s.average} dBm nas últimas ${span}` : ''}`);
  }
  const reboot = device.lastReboot ? ` · ${escapeHtml(device.lastReboot.reason)}, ${when(device.lastReboot.at)}` : '';
  html += row(`Ligada há ${duration(device.uptimeS || 0)}`,
    `${device.wifiDrops} queda${device.wifiDrops === 1 ? '' : 's'} de Wi-Fi desde então${reboot}`);
  const updating = device.update?.status === 'pending' ? `Atualizando para ${escapeHtml(device.update.version)}` : 'Atualiza pela internet';
  html += row(`Versão ${escapeHtml(device.version)}`, updating);
  setHtml('device-info', html);
  el.hidden = false;
}

function render(state) {
  if (view.state && state.version !== view.state.version) { location.reload(); return; } // new deploy
  view.state = state;
  view.noNetwork = false;
  if (state.actor !== storage.name) storage.name = state.actor;
  greeting();

  view.phase = state.online ? state.phase : 'ready';
  if (view.phase !== 'ready') view.waitingSince = 0;
  view.travelEndsAt = Date.now() + state.remainingTravelMs;
  view.autoCloseAt = state.autoClose ? Date.now() + state.autoClose.remainingMs : 0;
  view.autoCloseOwner = state.autoClose?.owner ?? '';

  const pulses = state.history.filter((h) => h.pulse);
  setHtml('activity', pulses.length ? pulses.slice(0, 3).map(eventRow).join('') : '<div class="empty">Ninguém acionou ainda</div>');
  setHtml('history-list', state.history.length ? state.history.map(eventRow).join('') : '<div class="empty">Nada ainda</div>');
  renderSchedules(state.schedules);
  renderDevice(state.device);
  frame();
}

/** Runs 5x per second: countdowns and progress bar are computed locally. */
function frame() {
  const { state } = view;
  const now = Date.now();
  const online = Boolean(state?.online);

  let phase = view.phase;
  if (view.waitingSince && phase === 'ready') {
    if (now - view.waitingSince < 6000) phase = 'sending';
    else view.waitingSince = 0;
  }
  if (phase === 'moving' && now >= view.travelEndsAt) phase = 'ready';

  $('online').className = `online ${!state ? '' : online ? 'on' : 'off'}`;
  $('online-text').textContent = !state ? (view.noNetwork ? 'Sem rede' : 'Conectando') : online ? 'Conectado' : 'Sem conexão';
  $('gate-art').setAttribute('class', `gate-art ${!state ? '' : online ? `online ${phase}` : 'offline'}`);

  const status = $('status');
  const button = $('trigger');
  const label = $('trigger-text');
  const progress = $('progress');
  button.classList.remove('unavailable');
  progress.style.width = '0';

  if (!state) {
    status.className = 'status';
    status.innerHTML = view.noNetwork ? '<b>Sem rede</b> · verifique a internet do celular' : '&nbsp;';
    button.disabled = true;
    label.textContent = 'Acionar';
  } else if (!online) {
    status.className = 'status offline';
    status.innerHTML = '<b>Portão sem internet</b> · não dá pra acionar agora';
    button.disabled = true;
    button.classList.add('unavailable');
    label.textContent = 'Indisponível';
  } else if (phase === 'sending') {
    status.className = 'status';
    status.innerHTML = '<b>Enviando sinal…</b>';
    button.disabled = true;
    label.textContent = 'Enviando…';
  } else if (phase === 'moving') {
    const left = view.travelEndsAt - now;
    status.className = 'status moving';
    status.innerHTML = '<b>Portão recebeu</b> · em movimento';
    button.disabled = true;
    label.textContent = `Em movimento · ${Math.max(1, Math.ceil(left / 1000))} s`;
    progress.style.width = `${Math.min(100, 100 * (1 - left / state.travelMs))}%`;
  } else {
    status.className = 'status';
    status.textContent = 'Um toque dá um pulso no portão';
    button.disabled = false;
    label.textContent = 'Acionar';
  }

  const counting = view.autoCloseAt > now;
  $('countdown').hidden = !counting;
  if (counting) {
    $('countdown-time').textContent = clockText(view.autoCloseAt - now);
    $('countdown-label').textContent = view.autoCloseOwner && view.autoCloseOwner !== storage.name
      ? `Fecha sozinho em · pedido por ${view.autoCloseOwner}` : 'Fecha sozinho em';
  }
  $('open-auto-close').classList.toggle('on', counting);
  $('open-auto-close').disabled = !online || (phase !== 'ready' && !counting);
}

async function refresh() {
  if (!storage.token) return;
  try {
    render(await api('/api/state'));
  } catch (err) {
    if (err.status === 401) {
      storage.token = '';
      showLogin('Sua senha mudou, entre de novo');
      return;
    }
    view.noNetwork = true;
    view.state = null;
    frame();
  }
}

// ------------------------------------------------------------------ actions

async function pulse(closeAfterMin) {
  navigator.vibrate?.(40);
  view.waitingSince = Date.now();
  frame();
  try {
    await api('/api/pulse', { method: 'POST', body: closeAfterMin ? { closeAfterMin } : {} });
  } catch (err) {
    view.waitingSince = 0;
    $('status').className = 'status offline';
    $('status').innerHTML = `<b>Não foi</b> · ${escapeHtml(errorText(err))}`;
  }
  refresh();
}

$('trigger').addEventListener('click', () => pulse());
$('countdown-cancel').addEventListener('click', async () => {
  view.autoCloseAt = 0;
  frame();
  await api('/api/auto-close/cancel', { method: 'POST' }).catch(() => {});
  refresh();
});

// ------------------------------------------------------------------ sheets

function openSheet(name) {
  document.querySelectorAll('.sheet').forEach((s) => s.classList.toggle('open', s.id === `sheet-${name}`));
  document.body.classList.add('sheet-open');
  if (name === 'alerts') renderPush();
}
function closeSheets() {
  document.querySelectorAll('.sheet').forEach((s) => s.classList.remove('open'));
  document.body.classList.remove('sheet-open');
}
document.querySelectorAll('[data-sheet]').forEach((b) => b.addEventListener('click', () => openSheet(b.dataset.sheet)));
document.querySelectorAll('.close').forEach((b) => b.addEventListener('click', closeSheets));
$('scrim').addEventListener('click', closeSheets);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheets(); });

// ------------------------------------------------------------------ auto-close ("abre e fecha")

function renderMinutes() {
  $('minutes').querySelectorAll('button').forEach((b) => b.classList.toggle('selected', Number(b.dataset.min) === view.minutes));
  $('auto-close-go').disabled = !view.minutes;
  $('auto-close-go').textContent = view.minutes ? `Acionar e fechar em ${view.minutes} min` : 'Escolha o tempo';
}
$('open-auto-close').addEventListener('click', () => {
  if (view.autoCloseAt > Date.now()) return;
  view.minutes = 0; // no default on purpose: the time is chosen every time
  renderMinutes();
  openSheet('auto-close');
});
$('minutes').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  view.minutes = Number(button.dataset.min);
  renderMinutes();
});
$('auto-close-go').addEventListener('click', () => {
  closeSheets();
  if (view.minutes && view.phase === 'ready' && !view.waitingSince) pulse(view.minutes);
});
renderMinutes();

// ------------------------------------------------------------------ schedules

const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DAY_LETTER = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
let selectedDays = [];
let pendingDelete = null;

function daysText(days) {
  if (!days.length || days.length === 7) return 'Todos os dias';
  const key = days.join(',');
  if (key === '1,2,3,4,5') return 'Seg a Sex';
  if (key === '0,6') return 'Fim de semana';
  return days.map((d) => DAY_SHORT[d]).join(', ');
}

function renderSchedules(list) {
  const html = list.length ? list.map((s) => `
    <div class="row">
      <div><span class="schedule-time">${s.time}</span><span>${daysText(s.days)}${s.by ? ` · criado por ${escapeHtml(s.by === storage.name ? 'você' : s.by)}` : ''}</span></div>
      <div class="schedule-actions">
        <button class="schedule-delete" data-delete="${s.id}" aria-label="Excluir ${s.time}">✕</button>
        <button class="switch" role="switch" data-toggle="${s.id}" aria-checked="${s.enabled}" aria-label="Ligar ${s.time}"></button>
      </div>
    </div>`).join('') : '<div class="empty">Nenhum horário ainda</div>';
  if (view.cache['schedule-list'] !== html) pendingDelete = null;
  setHtml('schedule-list', html);
}

$('schedule-list').addEventListener('click', async (e) => {
  const toggle = e.target.closest('[data-toggle]');
  const del = e.target.closest('[data-delete]');
  if (toggle) {
    await api(`/api/schedules/${toggle.dataset.toggle}/toggle`, { method: 'POST' }).catch(() => {});
    refresh();
  } else if (del) {
    const id = del.dataset.delete;
    if (pendingDelete === id) { // second tap confirms
      pendingDelete = null;
      await api(`/api/schedules/${id}`, { method: 'DELETE' }).catch(() => {});
      refresh();
      return;
    }
    pendingDelete = id;
    del.textContent = 'Excluir?';
    del.classList.add('confirm');
    setTimeout(() => {
      if (pendingDelete !== id) return;
      pendingDelete = null;
      del.textContent = '✕';
      del.classList.remove('confirm');
    }, 3000);
  }
});

function renderDays() {
  $('schedule-days').innerHTML = DAY_LETTER.map((letter, i) =>
    `<button type="button" class="day ${selectedDays.includes(i) ? 'selected' : ''}" data-day="${i}" aria-label="${DAY_SHORT[i]}" aria-pressed="${selectedDays.includes(i)}">${letter}</button>`).join('');
}
$('schedule-days').addEventListener('click', (e) => {
  const button = e.target.closest('[data-day]');
  if (!button) return;
  const day = Number(button.dataset.day);
  selectedDays = selectedDays.includes(day) ? selectedDays.filter((d) => d !== day) : [...selectedDays, day].sort();
  renderDays();
});
$('schedule-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('schedule-time');
  $('schedule-error').textContent = '';
  if (!input.value) {
    input.classList.add('invalid');
    setTimeout(() => input.classList.remove('invalid'), 900);
    return;
  }
  try {
    await api('/api/schedules', { method: 'POST', body: { time: input.value, days: selectedDays } });
    input.value = '';
    selectedDays = [];
    renderDays();
    refresh();
  } catch (err) {
    $('schedule-error').textContent = `Não deu: ${errorText(err)}`;
  }
});
renderDays();

// ------------------------------------------------------------------ push notifications

const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const DEFAULT_PREFS = { others: true, mine: false, connection: true, schedule: false };
let prefs = { ...DEFAULT_PREFS };
try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem('gate.pushPrefs') || '{}') }; } catch { /* corrupted: keep defaults */ }
const pushOn = () => pushSupported && localStorage.getItem('gate.push') === '1' && Notification.permission === 'granted';

function base64UrlToBytes(s) {
  const raw = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function renderPush(message) {
  const serverHasPush = view.state?.push;
  let html;
  if (view.state && !serverHasPush) {
    html = '<p class="note">O servidor está sem notificações configuradas.</p>';
  } else if (!pushSupported) {
    const iosBrowser = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
    html = `<p class="note">${iosBrowser
      ? 'No iPhone, os avisos só funcionam abrindo pelo ícone do Portão na tela de início.'
      : 'Este navegador não suporta notificações.'}</p>`;
  } else {
    html = `<div class="row"><div><b>Avisos neste celular</b><span>${escapeHtml(message || (pushOn() ? 'Ligados' : 'Desligados'))}</span></div>
      <button class="switch" role="switch" id="push-switch" aria-checked="${pushOn()}"></button></div>`;
  }
  $('push-master').innerHTML = html;
  $('push-switch')?.addEventListener('click', () => togglePush(!pushOn()));
  $('push-prefs').classList.toggle('disabled', !pushOn());
  document.querySelectorAll('[data-pref]').forEach((s) => s.setAttribute('aria-checked', String(Boolean(prefs[s.dataset.pref]))));
}

document.querySelectorAll('[data-pref]').forEach((s) => s.addEventListener('click', async () => {
  prefs[s.dataset.pref] = !prefs[s.dataset.pref];
  localStorage.setItem('gate.pushPrefs', JSON.stringify(prefs));
  renderPush();
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) api('/api/push/preferences', { method: 'POST', body: { endpoint: subscription.endpoint, preferences: prefs } }).catch(() => {});
}));

async function subscribePush() {
  const registration = await navigator.serviceWorker.register('/sw.js');
  const { publicKey } = await api('/api/push/key');
  const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
  await api('/api/push/subscribe', { method: 'POST', body: { subscription, preferences: prefs } });
}

async function togglePush(enable) {
  try {
    if (enable) {
      if (await Notification.requestPermission() !== 'granted') throw new Error('permission');
      await subscribePush();
      localStorage.setItem('gate.push', '1');
    } else {
      localStorage.setItem('gate.push', '0');
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: subscription.endpoint } }).catch(() => {});
        await subscription.unsubscribe();
      }
    }
    renderPush();
  } catch (err) {
    localStorage.setItem('gate.push', '0');
    renderPush(err.message === 'permission' ? 'Permissão negada nos ajustes do celular' : 'Não deu, tente de novo');
  }
}

// The server may lose its subscriptions on redeploy: every visit re-sends ours.
function resubscribePush() {
  if (storage.token && pushOn()) subscribePush().catch(() => {});
}

// ------------------------------------------------------------------ main loop

if (!storage.token) showLogin();
greeting();
refresh();
resubscribePush();
setInterval(refresh, POLL_MS);
setInterval(frame, 200);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
