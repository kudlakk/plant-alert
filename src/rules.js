// Pure planting-rule engine. No I/O, so it is easy to test.
//
// A rule: { metric: 'tmin' | 'tmax' | 'soil', threshold: number, days: number, notBefore?: 'MM-DD' }
// A series: [{ date: 'YYYY-MM-DD', tmin, tmax, soil }] sorted by date (recent past + forecast).
// A day "passes" when its metric value is >= threshold.

export const METRICS = {
  tmin: 'Overnight low',
  tmax: 'Daytime high',
  soil: 'Soil temperature',
};

const DAY = 86400000;
const toMs = (d) => Date.parse(d + 'T00:00:00Z');
const diffDays = (a, b) => Math.round((toMs(a) - toMs(b)) / DAY);
const addDays = (d, n) => new Date(toMs(d) + n * DAY).toISOString().slice(0, 10);

export function validateRule(r) {
  if (!r || typeof r !== 'object') return null;
  if (!(r.metric in METRICS)) return null;
  const threshold = Number(r.threshold);
  const days = Math.round(Number(r.days));
  if (!Number.isFinite(threshold) || threshold < -50 || threshold > 130) return null;
  if (!Number.isFinite(days) || days < 1 || days > 14) return null;
  const out = { metric: r.metric, threshold, days };
  if (r.notBefore) {
    if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(r.notBefore)) return null;
    out.notBefore = r.notBefore;
  }
  return out;
}

/**
 * Evaluate one rule.
 * @returns {{
 *   state: 'go'|'soon'|'not_yet'|'unknown',
 *   streak: number,          // consecutive passing days ending today
 *   readyDate: string|null,  // first date the rule is satisfied (<= today when 'go')
 *   daysUntil: number|null,
 *   risk: {date:string,value:number}|null, // a failing day in the next 5 days (only when 'go')
 *   days: {date:string,value:number|null,ok:boolean,isToday:boolean}[]
 * }}
 */
export function evaluate(rule, series, today) {
  const ti = series.findIndex((d) => d.date === today);
  const val = (d) => (d[rule.metric] == null ? null : d[rule.metric]);
  const ok = series.map((d) => val(d) !== null && val(d) >= rule.threshold);

  const days = series
    .map((d, i) => ({ date: d.date, value: val(d), ok: ok[i], isToday: i === ti }))
    .filter((_, i) => ti >= 0 && i >= ti - 4 && i <= ti + 9);

  if (ti < 0) {
    return { state: 'unknown', streak: 0, readyDate: null, daysUntil: null, risk: null, days };
  }

  let streak = 0;
  for (let i = ti; i >= 0 && ok[i]; i--) streak++;

  // First day (from today on) that completes a long-enough run.
  let run = 0;
  for (let i = 0; i < ti; i++) run = ok[i] ? run + 1 : 0;
  let conditionDate = null;
  for (let i = ti; i < series.length; i++) {
    run = ok[i] ? run + 1 : 0;
    if (run >= rule.days) {
      conditionDate = series[i].date;
      break;
    }
  }

  let readyDate = conditionDate;
  if (readyDate && rule.notBefore) {
    const nb = `${today.slice(0, 4)}-${rule.notBefore}`;
    if (readyDate < nb) readyDate = nb;
  }

  const result = { state: 'not_yet', streak, readyDate, daysUntil: null, risk: null, days };
  if (!readyDate) return result;

  const daysUntil = Math.max(0, diffDays(readyDate, today));
  result.daysUntil = daysUntil;
  if (daysUntil === 0) {
    result.state = 'go';
    for (let i = ti + 1; i <= ti + 5 && i < series.length; i++) {
      if (!ok[i] && val(series[i]) !== null) {
        result.risk = { date: series[i].date, value: val(series[i]) };
        break;
      }
    }
  } else {
    result.state = 'soon';
  }
  return result;
}

export { addDays, diffDays };
