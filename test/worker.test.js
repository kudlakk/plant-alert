import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { parseForecast } from '../src/weather.js';
import { buildMessages } from '../src/worker.js';

test('parseForecast averages hourly soil temp per day and finds today', () => {
  const hours = (d, v) => Array.from({ length: 24 }, (_, h) => [`${d}T${String(h).padStart(2, '0')}:00`, v]);
  const hr = [...hours('2026-05-01', 50), ...hours('2026-05-02', 60)];
  const out = parseForecast({
    timezone: 'America/Chicago',
    current: { time: '2026-05-02T09:15' },
    daily: { time: ['2026-05-01', '2026-05-02', '2026-05-03'], temperature_2m_min: [40, 45, 50], temperature_2m_max: [60, 65, 70] },
    hourly: { time: hr.map((x) => x[0]), soil_temperature_6cm: hr.map((x) => x[1]) },
  });
  assert.equal(out.today, '2026-05-02');
  assert.deepEqual(out.series.map((d) => d.soil), [50, 60, null]); // day 3 has no hourly data
  assert.equal(out.series[1].tmin, 45);
});

const profile = (notified = {}) => ({
  plants: [{ id: 'a', name: 'Sunflowers', emoji: '🌻', enabled: true, rule: {}, notified }],
});
const st = (s) => ({ plants: [{ id: 'a', ...s }] });

test('alerts once when a plant becomes ready, not again', () => {
  const p = profile();
  const a = buildMessages(p, st({ state: 'go', daysUntil: 0, risk: null }));
  assert.equal(a.out.length, 1);
  assert.match(a.out[0].title, /Time to plant Sunflowers/);
  const b = buildMessages(p, st({ state: 'go', daysUntil: 0, risk: null }));
  assert.equal(b.out.length, 0);
});

test('heads-up only within 3 days, once, and mentions the date', () => {
  const p = profile();
  assert.equal(buildMessages(p, st({ state: 'soon', daysUntil: 6, readyDate: '2026-05-10' })).out.length, 0);
  const a = buildMessages(p, st({ state: 'soon', daysUntil: 2, readyDate: '2026-05-10' }));
  assert.equal(a.out.length, 1);
  assert.match(a.out[0].body, /May 10/);
  assert.equal(buildMessages(p, st({ state: 'soon', daysUntil: 1, readyDate: '2026-05-10' })).out.length, 0);
});

test('re-arms after a cold snap, and includes the risk warning', () => {
  const p = profile({ go: true });
  buildMessages(p, st({ state: 'not_yet' }));
  assert.equal(p.plants[0].notified.go, false);
  const a = buildMessages(p, st({ state: 'go', risk: { date: '2026-05-12', value: 38.4 } }));
  assert.match(a.out[0].body, /38°/);
});

test('disabled plants never alert', () => {
  const p = profile();
  p.plants[0].enabled = false;
  assert.equal(buildMessages(p, st({ state: 'go' })).out.length, 0);
});

test('push payload builds with VAPID keys in the format the worker stores', async () => {
  const b64 = (buf) => Buffer.from(buf).toString('base64url');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const vapid = {
    subject: 'https://example.workers.dev',
    publicKey: b64(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d,
  };
  const client = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sub = {
    endpoint: 'https://web.push.apple.com/abc',
    expirationTime: null,
    keys: { p256dh: b64(await crypto.subtle.exportKey('raw', client.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16))) },
  };
  const msg = await buildPushPayload({ data: { title: 'hi' }, options: { ttl: 60, urgency: 'high' } }, sub, vapid);
  assert.equal(msg.method.toUpperCase(), 'POST');
  assert.match(msg.headers.authorization, /^vapid t=.+, k=/);
  assert.ok(msg.body.length > 0);
});
