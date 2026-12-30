// Plant Alert PWA. Talks to the Worker at /api/*. Identity = random secret id kept on this device.

const PRESETS = [
  { name: 'Sunflowers', emoji: '🌻', rule: { metric: 'tmin', threshold: 50, days: 5 } },
  { name: 'Tomatoes (transplants)', emoji: '🍅', rule: { metric: 'tmin', threshold: 50, days: 5 } },
  { name: 'Peppers (transplants)', emoji: '🌶️', rule: { metric: 'tmin', threshold: 55, days: 5 } },
  { name: 'Basil', emoji: '🌿', rule: { metric: 'tmin', threshold: 50, days: 5 } },
  { name: 'Beans (seed)', emoji: '🫘', rule: { metric: 'soil', threshold: 60, days: 3 } },
  { name: 'Cucumbers & squash (seed)', emoji: '🥒', rule: { metric: 'soil', threshold: 65, days: 3 } },
  { name: 'Sweet corn (seed)', emoji: '🌽', rule: { metric: 'soil', threshold: 55, days: 3 } },
  { name: 'Peas (seed)', emoji: '🫛', rule: { metric: 'soil', threshold: 40, days: 3 } },
  { name: 'Lettuce & greens (seed)', emoji: '🥬', rule: { metric: 'soil', threshold: 40, days: 3 } },
];
const METRIC_LABEL = { tmin: 'overnight low', tmax: 'daytime high', soil: 'soil temp' };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
let id = localStorage.getItem('pa_id');
if (!id) localStorage.setItem('pa_id', (id = hex(24)));

let profile = null; // { lat, lon, place, tz, plants:[], subscription:boolean }
let status = null;
let swReg = null;

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    ...opts,
    headers: { authorization: 'Bearer ' + id, 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.status), { status: res.status });
  return data;
}

async function save(extra = {}) {
  if (!profile?.lat && profile?.lat !== 0) return;
  const body = { lat: profile.lat, lon: profile.lon, place: profile.place, tz: profile.tz, plants: profile.plants, ...extra };
  const r = await api('/profile', { method: 'PUT', body: JSON.stringify(body) });
  // adopt server-assigned plant ids
  profile.plants.forEach((p, i) => (p.id = r.plants[i] ?? p.id));
}

async function refreshStatus() {
  if (!profile?.plants?.length || profile.lat == null) { status = null; return render(); }
  try { status = await api('/status'); } catch { status = { error: true }; }
  render();
}

// ---------- rendering ----------
function ruleText(r) {
  const nb = r.notBefore ? `, not before ${monthName(+r.notBefore.slice(0, 2))} ${+r.notBefore.slice(3)}` : '';
  return `${METRIC_LABEL[r.metric]} ≥ ${r.threshold}° for ${r.days} day${r.days === 1 ? '' : 's'}${nb}`;
}
const monthName = (m) => ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1];
const fmtDate = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dow = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'narrow', timeZone: 'UTC' });

function render() {
  $('#place-btn').textContent = profile?.place ? '📍 ' + profile.place : 'Set location';
  renderBanner();
  const box = $('#plants');
  if (!profile?.plants?.length) {
    box.innerHTML = `<div class="empty">${profile?.place ? 'Add a plant to start watching the weather for it.' : 'Set your location, then add the plants you want to track.'}</div>`;
    return;
  }
  box.innerHTML = profile.plants.map((p) => {
    const s = status?.plants?.find((x) => x.id === p.id);
    let badge = '<span class="badge">…</span>', msg = '', warn = '', strip = '';
    if (status?.error) { badge = '<span class="badge">offline</span>'; }
    if (s) {
      if (s.state === 'go') {
        badge = '<span class="badge go">Plant now</span>';
        msg = 'Conditions are right.';
        if (s.risk) warn = `⚠️ Low of ${Math.round(s.risk.value)}° forecast ${fmtDate(s.risk.date)}.`;
      } else if (s.state === 'soon') {
        badge = `<span class="badge soon">${s.daysUntil === 1 ? 'Tomorrow' : 'In ' + s.daysUntil + ' days'}</span>`;
        msg = `On track for <b>${fmtDate(s.readyDate)}</b>.`;
      } else if (s.state === 'not_yet') {
        badge = '<span class="badge">Not yet</span>';
        msg = `No ${p.rule.days}-day stretch in the next 16 days.${s.streak ? ` (${s.streak} so far)` : ''}`;
      }
      strip = `<div class="strip">${s.days.map((d) => `
        <div class="day ${d.ok ? 'ok' : ''} ${d.isToday ? 'today' : ''} ${d.date < status.today ? 'past' : ''}">
          <div class="dot">${d.value == null ? '–' : Math.round(d.value) + '°'}</div>${d.isToday ? 'Today' : dow(d.date)}
        </div>`).join('')}</div>`;
    }
    return `<article class="plant" data-id="${esc(p.id)}">
      <div class="plant-top"><span class="emoji">${esc(p.emoji || '🌱')}</span>
        <div><div class="plant-name">${esc(p.name)}</div><div class="rule">${esc(ruleText(p.rule))}</div></div>${badge}</div>
      ${msg ? `<p class="msg">${msg}</p>` : ''}${warn ? `<p class="warn">${esc(warn)}</p>` : ''}${strip}
    </article>`;
  }).join('');
  box.querySelectorAll('.plant-top').forEach((el) => (el.onclick = () => openPlant(el.closest('.plant').dataset.id)));
}

const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function renderBanner() {
  const b = $('#banner');
  let html = '';
  if (isIOS && !standalone) {
    html = `<b>Install to get alerts</b><p>On iPhone, notifications only work once this is on your Home Screen. Tap the Share button in Safari, then <b>Add to Home Screen</b>, then open it from there.</p>`;
  } else if (!pushSupported) {
    html = `<b>Alerts aren't supported in this browser.</b>`;
  } else if (Notification.permission === 'denied') {
    html = `<b>Notifications are blocked.</b><p>Turn them on for Plant Alert in Settings → Notifications.</p>`;
  } else if (!profile?.subscription || Notification.permission !== 'granted') {
    html = `<b>Get an alert when it's time</b><p>We check the forecast every morning and notify you.</p><button class="primary" id="enable-push" style="width:auto">Turn on alerts</button>`;
  } else {
    html = `<span class="fine">🔔 Alerts on — we check every morning at 8.</span> <button class="link" id="test-push">Send test</button>`;
  }
  b.innerHTML = html;
  b.hidden = !html;
  const en = $('#enable-push'); if (en) en.onclick = enablePush;
  const tp = $('#test-push'); if (tp) tp.onclick = async () => {
    tp.textContent = 'Sending…';
    try { await api('/test-push', { method: 'POST' }); tp.textContent = 'Sent ✓'; } catch { tp.textContent = 'Failed — try Turn on alerts again'; profile.subscription = false; renderBanner(); }
  };
}

// ---------- push ----------
const urlB64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function enablePush() {
  try {
    if (!profile?.place) { alert('Set your location first.'); return $('#place-btn').click(); }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return renderBanner();
    const { vapidPublicKey } = await (await fetch('/api/config')).json();
    swReg = swReg || (await navigator.serviceWorker.ready);
    let sub = await swReg.pushManager.getSubscription();
    if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(vapidPublicKey) });
    await save({ subscription: sub.toJSON() });
    profile.subscription = true;
    renderBanner();
    await api('/test-push', { method: 'POST' }).catch(() => {});
  } catch (e) {
    alert('Could not turn on alerts: ' + e.message);
  }
}

// ---------- location ----------
const placeDlg = $('#place-dlg');
$('#place-btn').onclick = () => { $('#place-results').innerHTML = ''; placeDlg.showModal(); };

async function setPlace(lat, lon, name, tz) {
  profile = profile || { plants: [] };
  Object.assign(profile, { lat, lon, place: name, tz: tz || Intl.DateTimeFormat().resolvedOptions().timeZone });
  placeDlg.close();
  await save();
  await refreshStatus();
}

$('#place-search').onclick = async () => {
  const q = $('#place-q').value.trim();
  if (!q) return;
  const ul = $('#place-results');
  ul.innerHTML = '<li>Searching…</li>';
  try {
    // Open-Meteo's geocoder matches names, not ZIPs, so ZIPs go through zippopotam.us first.
    let hits = [];
    if (/^\d{5}$/.test(q)) {
      const z = await fetch('https://api.zippopotam.us/us/' + q).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (z?.places?.[0]) hits = [{ name: `${z.places[0]['place name']}, ${z.places[0]['state abbreviation']}`, latitude: +z.places[0].latitude, longitude: +z.places[0].longitude }];
    }
    if (!hits.length) {
      const g = await fetch('https://geocoding-api.open-meteo.com/v1/search?count=6&name=' + encodeURIComponent(q)).then((r) => r.json());
      hits = (g.results || []).map((r) => ({ name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '), latitude: r.latitude, longitude: r.longitude, tz: r.timezone }));
    }
    ul.innerHTML = hits.length ? '' : '<li>No matches</li>';
    hits.forEach((h) => {
      const li = document.createElement('li');
      li.textContent = h.name;
      li.onclick = () => setPlace(h.latitude, h.longitude, h.name, h.tz);
      ul.append(li);
    });
  } catch { ul.innerHTML = '<li>Search failed — try again</li>'; }
};
$('#place-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#place-search').click(); } });
$('#place-gps').onclick = () => {
  navigator.geolocation.getCurrentPosition(
    (p) => setPlace(+p.coords.latitude.toFixed(3), +p.coords.longitude.toFixed(3), 'My location'),
    () => alert('Could not get your location. Try searching instead.'),
  );
};

// ---------- plant dialog ----------
const dlg = $('#plant-dlg');
let editing = null;
const pm = $('#f-preset');
pm.innerHTML = '<option value="">Custom…</option>' + PRESETS.map((p, i) => `<option value="${i}">${p.emoji} ${esc(p.name)}</option>`).join('');
$('#f-nb-m').innerHTML = '<option value="">No date limit</option>' + Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${monthName(i + 1)}</option>`).join('');
const fillDays = () => {
  const m = +$('#f-nb-m').value;
  const n = m ? new Date(2025, m, 0).getDate() : 0;
  $('#f-nb-d').innerHTML = Array.from({ length: n }, (_, i) => `<option>${i + 1}</option>`).join('');
  $('#f-nb-d').hidden = !m;
};
$('#f-nb-m').onchange = fillDays;

function fillForm(p) {
  $('#f-name').value = p.name || '';
  $('#f-metric').value = p.rule.metric;
  $('#f-threshold').value = p.rule.threshold;
  $('#f-days').value = p.rule.days;
  const nb = p.rule.notBefore;
  $('#f-nb-m').value = nb ? +nb.slice(0, 2) : '';
  fillDays();
  if (nb) $('#f-nb-d').value = +nb.slice(3);
  updateHelp();
}
function updateHelp() {
  const r = readRule();
  $('#f-help').textContent = r ? `We'll alert you when the ${METRIC_LABEL[r.metric]} is ${r.threshold}° or higher for ${r.days} day${r.days === 1 ? '' : 's'} in a row, using the forecast.` : '';
}
function readRule() {
  const m = +$('#f-nb-m').value;
  const r = { metric: $('#f-metric').value, threshold: Number($('#f-threshold').value), days: Number($('#f-days').value) };
  if (!Number.isFinite(r.threshold) || !(r.days >= 1)) return null;
  if (m) r.notBefore = String(m).padStart(2, '0') + '-' + String($('#f-nb-d').value || 1).padStart(2, '0');
  return r;
}
['f-metric', 'f-threshold', 'f-days', 'f-nb-m', 'f-nb-d'].forEach((i) => $('#' + i).addEventListener('input', updateHelp));
pm.onchange = () => {
  if (pm.value === '') return;
  const p = PRESETS[+pm.value];
  fillForm(p);
  $('#f-name').value = p.name;
};

function openPlant(pid) {
  if (!profile?.place) { alert('Set your location first.'); return $('#place-btn').click(); }
  editing = pid ? profile.plants.find((p) => p.id === pid) : null;
  $('#plant-title').textContent = editing ? 'Edit plant' : 'Add a plant';
  $('#f-delete').hidden = !editing;
  pm.parentElement.hidden = !!editing;
  fillForm(editing || { name: '', rule: PRESETS[0].rule });
  if (!editing) { pm.value = '0'; $('#f-name').value = PRESETS[0].name; }
  dlg.showModal();
}
$('#add-btn').onclick = () => openPlant(null);

$('#plant-form').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'save') return;
  const rule = readRule();
  const name = $('#f-name').value.trim();
  if (!rule || !name) return;
  const preset = pm.value !== '' && !editing ? PRESETS[+pm.value] : null;
  if (editing) Object.assign(editing, { name, rule });
  else profile.plants.push({ id: crypto.randomUUID(), name, rule, emoji: preset?.emoji || '🌱', enabled: true });
  render();
  try { await save(); await refreshStatus(); } catch (err) { alert('Save failed: ' + err.message); }
});
$('#f-delete').onclick = async () => {
  if (!confirm(`Delete ${editing.name}?`)) return;
  profile.plants = profile.plants.filter((p) => p !== editing);
  dlg.close();
  render();
  await save();
};

// ---------- boot ----------
async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then((r) => (swReg = r)).catch(() => {});
  }
  try {
    profile = await api('/profile');
  } catch (e) {
    profile = { plants: [], subscription: false };
    if (e.status !== 404) $('#footer').textContent = 'Could not reach the server.';
  }
  render();
  await refreshStatus();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshStatus(); });
boot();
