// Open-Meteo client (free, no API key). Returns a day-by-day series in °F.

export async function fetchSeries(lat, lon, fetchFn = fetch) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat);
  url.searchParams.set('longitude', lon);
  url.searchParams.set('daily', 'temperature_2m_max,temperature_2m_min');
  url.searchParams.set('hourly', 'soil_temperature_6cm');
  url.searchParams.set('current', 'temperature_2m');
  url.searchParams.set('temperature_unit', 'fahrenheit');
  url.searchParams.set('timezone', 'auto');
  url.searchParams.set('past_days', '7');
  url.searchParams.set('forecast_days', '16');

  const res = await fetchFn(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
  return parseForecast(await res.json());
}

export function parseForecast(j) {
  const soil = new Map(); // date -> [sum, n]
  const h = j.hourly;
  if (h?.time) {
    h.time.forEach((t, i) => {
      const v = h.soil_temperature_6cm?.[i];
      if (v == null) return;
      const d = t.slice(0, 10);
      const s = soil.get(d) || [0, 0];
      s[0] += v;
      s[1] += 1;
      soil.set(d, s);
    });
  }
  const series = j.daily.time.map((date, i) => {
    const s = soil.get(date);
    return {
      date,
      tmin: j.daily.temperature_2m_min[i],
      tmax: j.daily.temperature_2m_max[i],
      soil: s && s[1] >= 12 ? Math.round((s[0] / s[1]) * 10) / 10 : null,
    };
  });
  const today = (j.current?.time || new Date().toISOString()).slice(0, 10);
  return { series, today, timezone: j.timezone };
}
