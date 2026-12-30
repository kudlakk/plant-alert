import { buildPushPayload } from '@block65/webcrypto-web-push';
import { evaluate, validateRule } from './rules.js';
import { fetchSeries } from './weather.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const ID_RE = /^[a-f0-9]{32,64}$/;
const ALERT_HOUR = 8; // local hour at which daily checks/alerts are sent

// ---------- VAPID keys (generated once, kept in KV, no manual setup) ----------
const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function getVapid(env, origin) {
  const stored = await env.PROFILES.get('config:vapid', 'json');
  if (stored) return stored;
  if (!origin) throw new Error('VAPID keys not created yet; open the app once first');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const keys = { subject: origin, publicKey: '', privateKey: jwk.d };
  keys.publicKey = b64url(await rawPublic(pair.publicKey));
  await env.PROFILES.put('config:vapid', JSON.stringify(keys));
  return keys;
}
const rawPublic = (key) => crypto.subtle.exportKey('raw', key);

// ---------- profiles ----------
const key = (id) => `user:${id}`;

function sanitizeProfile(body, existing) {
  const lat = Number(body.lat);
  const lon = Number(body.lon);
  if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return null;
  const old = new Map((existing?.plants || []).map((p) => [p.id, p]));
  const plants = [];
  for (const p of (Array.isArray(body.plants) ? body.plants : []).slice(0, 60)) {
    const rule = validateRule(p.rule);
    const name = String(p.name || '').trim().slice(0, 60);
    if (!rule || !name) continue;
    const id = String(p.id || crypto.randomUUID()).slice(0, 40);
    const prev = old.get(id);
    const same = prev && JSON.stringify(prev.rule) === JSON.stringify(rule);
    plants.push({
      id,
      name,
      emoji: String(p.emoji || '🌱').slice(0, 8),
      enabled: p.enabled !== false,
      rule,
      notified: same ? prev.notified || {} : {},
    });
  }
  let subscription = existing?.subscription || null;
  if ('subscription' in body) {
    const s = body.subscription;
    subscription =
      s && typeof s.endpoint === 'string' && s.endpoint.startsWith('https://') && s.keys?.p256dh && s.keys?.auth
        ? { endpoint: s.endpoint, expirationTime: null, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }
        : null;
  }
  return {
    lat,
    lon,
    place: String(body.place || '').slice(0, 80),
    tz: String(body.tz || 'UTC').slice(0, 64),
    plants,
    subscription,
  };
}

// ---------- evaluation + push ----------
async function statusFor(profile, weatherCache = new Map()) {
  const k = `${profile.lat.toFixed(1)},${profile.lon.toFixed(1)}`;
  if (!weatherCache.has(k)) weatherCache.set(k, fetchSeries(profile.lat, profile.lon));
  const { series, today } = await weatherCache.get(k);
  return {
    today,
    plants: profile.plants.map((p) => ({ id: p.id, ...evaluate(p.rule, series, today) })),
  };
}

async function sendPush(env, profile, payload, origin) {
  if (!profile.subscription) return false;
  const vapid = await getVapid(env, origin);
  const msg = await buildPushPayload({ data: payload, options: { ttl: 43200, urgency: 'high' } }, profile.subscription, vapid);
  const res = await fetch(profile.subscription.endpoint, { method: msg.method, headers: msg.headers, body: msg.body });
  if (res.status === 404 || res.status === 410) {
    profile.subscription = null; // expired/unsubscribed
    return 'gone';
  }
  if (!res.ok) console.log('push failed', res.status, await res.text().catch(() => ''));
  return res.ok;
}

const fmtDate = (d) =>
  new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function buildMessages(profile, status) {
  const out = [];
  let changed = false;
  for (const p of profile.plants) {
    if (!p.enabled) continue;
    const s = status.plants.find((x) => x.id === p.id);
    if (!s || s.state === 'unknown') continue;
    const n = p.notified || (p.notified = {});
    if (s.state !== 'go' && n.go) { n.go = false; changed = true; }
    if (s.state === 'not_yet' && n.soon) { n.soon = false; changed = true; }

    if (s.state === 'go' && !n.go) {
      n.go = true;
      changed = true;
      const risk = s.risk ? ` Heads up: a low of ${Math.round(s.risk.value)}° is forecast ${fmtDate(s.risk.date)}.` : '';
      out.push({ title: `${p.emoji} Time to plant ${p.name}!`, body: `Conditions are right.${risk}`, tag: `plant-${p.id}` });
    } else if (s.state === 'soon' && s.daysUntil <= 3 && !n.soon && !n.go) {
      n.soon = true;
      changed = true;
      out.push({
        title: `${p.emoji} ${p.name}: almost time`,
        body: `Looks like ${fmtDate(s.readyDate)} (${s.daysUntil} day${s.daysUntil === 1 ? '' : 's'}).`,
        tag: `plant-${p.id}`,
      });
    }
  }
  return { out, changed };
}

async function runDaily(env, force = false) {
  const cache = new Map();
  let cursor;
  do {
    const page = await env.PROFILES.list({ prefix: 'user:', cursor });
    cursor = page.list_complete ? undefined : page.cursor;
    for (const { name } of page.keys) {
      try {
        const profile = await env.PROFILES.get(name, 'json');
        if (!profile?.subscription || !profile.plants?.length) continue;
        const hour = Number(
          new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: profile.tz }).format(new Date()),
        );
        if (!force && hour !== ALERT_HOUR) continue;
        const status = await statusFor(profile, cache);
        const { out, changed } = buildMessages(profile, status);
        let dirty = changed;
        for (const m of out) {
          const r = await sendPush(env, profile, { ...m, url: '/' });
          if (r === 'gone') dirty = true;
        }
        if (dirty) await env.PROFILES.put(name, JSON.stringify(profile));
      } catch (e) {
        console.log('user failed', name, String(e));
      }
    }
  } while (cursor);
}

// ---------- HTTP API ----------
async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/config') {
    const v = await getVapid(env, url.origin);
    return json({ vapidPublicKey: v.publicKey });
  }

  const auth = request.headers.get('authorization') || '';
  const id = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!ID_RE.test(id)) return json({ error: 'unauthorized' }, 401);
  const existing = await env.PROFILES.get(key(id), 'json');

  if (path === '/api/profile' && request.method === 'GET') {
    if (!existing) return json({ error: 'not found' }, 404);
    return json({ ...existing, subscription: !!existing.subscription });
  }

  if (path === '/api/profile' && request.method === 'PUT') {
    const text = await request.text();
    if (text.length > 40000) return json({ error: 'too large' }, 413);
    let body;
    try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
    const profile = sanitizeProfile(body, existing);
    if (!profile) return json({ error: 'invalid location' }, 400);
    await env.PROFILES.put(key(id), JSON.stringify(profile));
    return json({ ok: true, plants: profile.plants.map((p) => p.id) });
  }

  if (path === '/api/profile' && request.method === 'DELETE') {
    await env.PROFILES.delete(key(id));
    return json({ ok: true });
  }

  if (!existing) return json({ error: 'not found' }, 404);

  if (path === '/api/status' && request.method === 'GET') {
    try {
      return json(await statusFor(existing));
    } catch (e) {
      return json({ error: 'weather unavailable' }, 502);
    }
  }

  if (path === '/api/test-push' && request.method === 'POST') {
    const r = await sendPush(env, existing, {
      title: '🌻 Alerts are working',
      body: "You'll get a notification here when it's time to plant.",
      tag: 'test',
      url: '/',
    }, url.origin);
    if (r === 'gone') await env.PROFILES.put(key(id), JSON.stringify(existing));
    return json({ sent: r === true }, r === true ? 200 : 409);
  }

  return json({ error: 'not found' }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handleApi(request, env);
    } catch (e) {
      console.log('api error', String(e));
      return json({ error: 'server error' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runDaily(env));
  },
};
