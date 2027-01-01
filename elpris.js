/* Elpris for Aarhus (DK1): spotpris + nettarif (Konstant C) + Energinet + elafgift + evt. tillæg, alt med moms.
 * Spotpriser: https://www.elprisenligenu.dk (åbent API uden nøgle).
 * Satserne herunder er i kr./kWh UDEN moms og skal rettes, når de ændres (typisk 1. januar).
 */
window.ElPris = (() => {
  'use strict';
  const AREA = 'DK1', TZ = 'Europe/Copenhagen', VAT = 1.25;
  const ENERGINET = 0.105, TAX = 0.008;                       // 2027
  const NET = {
    winter: { low: 0.0504, high: 0.152, peak: 0.456 },        // okt.–mar., satser fra 1. jan. 2027
    summer: { low: 0.0496, high: 0.0744, peak: 0.1928 },      // apr.–sep., satser fra 2026 (2027 ikke offentliggjort endnu)
  };
  const LEVELS = { cheap: 'Billig', mid: 'Normal', high: 'Dyr' };

  const parts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const hourNow = (d) => Number(parts(d).hour);
  function dayKey(d, add = 0) {
    const p = parts(d);
    return new Date(Date.UTC(+p.year, +p.month - 1, +p.day + add)).toISOString().slice(0, 10);
  }
  const dayStart = (day) => (day ? day.hours[0].start : Infinity);

  async function fetchDay(day) {
    const [y, m, d] = day.split('-');
    const r = await fetch(`https://www.elprisenligenu.dk/api/v1/prices/${y}/${m}-${d}_${AREA}.json`);
    if (r.status === 404) return null;                        // morgendagens priser er ikke klar endnu
    if (!r.ok) throw new Error('Elpris ' + r.status);
    return r.json();
  }

  function netTariff(month, hour) {
    const t = month >= 4 && month <= 9 ? NET.summer : NET.winter;
    return hour < 6 ? t.low : hour >= 17 && hour < 21 ? t.peak : t.high;
  }

  /** Samlet pris pr. time og niveau i forhold til dagens øvrige timer. */
  function analyse(raw, markupOre = 0) {
    const hours = raw.map((x) => {
      const start = new Date(x.time_start), p = parts(start), hour = Number(p.hour);
      return { start, end: new Date(x.time_end), hour, total: (x.DKK_per_kWh + netTariff(Number(p.month), hour) + ENERGINET + TAX + markupOre / 100) * VAT };
    });
    const sorted = hours.map((h) => h.total).sort((a, b) => a - b), n = sorted.length;
    const avg = sorted.reduce((a, b) => a + b, 0) / n;
    const lo = sorted[Math.ceil(n / 3) - 1], hi = sorted[n - Math.ceil(n / 3)];
    const flat = (sorted[n - 1] - sorted[0]) < 0.15;          // under 15 øre forskel: ligegyldigt hvornår
    hours.forEach((h) => { h.level = flat ? 'mid' : h.total <= lo ? 'cheap' : h.total >= hi ? 'high' : 'mid'; });
    return { hours, avg };
  }

  /** Billigste sammenhængende periode på n timer. */
  function cheapestWindow(hours, n) {
    let best = null;
    for (let i = 0; i + n <= hours.length; i++) {
      const w = hours.slice(i, i + n), avg = w.reduce((a, h) => a + h.total, 0) / n;
      if (!best || avg < best.avg - 1e-9) best = { avg, start: w[0].start, from: w[0].hour, to: (w[n - 1].hour + 1) % 24 };
    }
    return best;
  }

  return { LEVELS, fetchDay, analyse, cheapestWindow, dayKey, dayStart, hourNow };
})();
