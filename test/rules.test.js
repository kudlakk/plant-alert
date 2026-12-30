import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, validateRule, addDays } from '../src/rules.js';

const START = '2026-05-01';
// Build a series of daily lows starting START; today is index `ti`.
function mk(lows, ti) {
  return {
    series: lows.map((tmin, i) => ({ date: addDays(START, i), tmin, tmax: tmin + 20, soil: tmin - 3 })),
    today: addDays(START, ti),
  };
}
const rule = { metric: 'tmin', threshold: 50, days: 5 };

test('go when streak including today meets the requirement', () => {
  const { series, today } = mk([40, 51, 52, 53, 54, 55, 56], 5);
  const r = evaluate(rule, series, today);
  assert.equal(r.state, 'go');
  assert.equal(r.streak, 5);
  assert.equal(r.daysUntil, 0);
});

test('soon when the forecast completes the streak later', () => {
  const { series, today } = mk([40, 41, 51, 52, 53, 54, 55, 56], 3);
  const r = evaluate(rule, series, today);
  assert.equal(r.state, 'soon');
  assert.equal(r.readyDate, addDays(START, 6));
  assert.equal(r.daysUntil, 3);
  assert.equal(r.streak, 2);
});

test('not_yet when nothing in the forecast qualifies', () => {
  const { series, today } = mk([40, 41, 42, 43, 44, 45], 2);
  const r = evaluate(rule, series, today);
  assert.equal(r.state, 'not_yet');
  assert.equal(r.readyDate, null);
});

test('a single cold night resets the streak', () => {
  const { series, today } = mk([55, 55, 55, 49, 55, 55, 55, 55, 55], 5);
  const r = evaluate(rule, series, today);
  assert.equal(r.state, 'soon');
  assert.equal(r.streak, 2);
  assert.equal(r.readyDate, addDays(START, 8));
});

test('go reports a cold-snap risk in the next days', () => {
  const { series, today } = mk([55, 55, 55, 55, 55, 44, 55], 4);
  const r = evaluate(rule, series, today);
  assert.equal(r.state, 'go');
  assert.deepEqual(r.risk, { date: addDays(START, 5), value: 44 });
});

test('notBefore delays a satisfied rule until that date', () => {
  const { series, today } = mk([55, 55, 55, 55, 55, 55, 55], 5);
  const r = evaluate({ ...rule, notBefore: '05-10' }, series, today);
  assert.equal(r.state, 'soon');
  assert.equal(r.readyDate, '2026-05-10');
  assert.equal(r.daysUntil, 4);
});

test('soil metric and missing values', () => {
  const series = [0, 1, 2, 3].map((i) => ({ date: addDays(START, i), tmin: 50, tmax: 70, soil: i === 1 ? null : 60 }));
  const r = evaluate({ metric: 'soil', threshold: 55, days: 2 }, series, addDays(START, 0));
  assert.equal(r.state, 'soon');
  assert.equal(r.readyDate, addDays(START, 3));
});

test('unknown when today is not in the series', () => {
  const { series } = mk([55, 55], 0);
  assert.equal(evaluate(rule, series, '2030-01-01').state, 'unknown');
});

test('validateRule', () => {
  assert.deepEqual(validateRule({ metric: 'tmin', threshold: '50', days: '5' }), rule);
  assert.equal(validateRule({ metric: 'nope', threshold: 50, days: 5 }), null);
  assert.equal(validateRule({ metric: 'tmin', threshold: 50, days: 0 }), null);
  assert.equal(validateRule({ metric: 'tmin', threshold: 50, days: 5, notBefore: '13-40' }), null);
  assert.equal(validateRule({ metric: 'tmin', threshold: 50, days: 5, notBefore: '04-15' }).notBefore, '04-15');
});
