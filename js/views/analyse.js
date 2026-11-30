import { fitnessSeries } from '../load.js';
import { fmtRaceTime } from '../metrics.js';
import { addDays, mondayOf, today, fmtDuration, fmtPace, SPORTS, esc, fmtDate } from '../util.js';

let charts = [];

function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }

export async function render(el, s) {
  charts.forEach((c) => c.destroy());
  charts = [];
  const t = today();
  const from = addDays(t, -365);
  const series = fitnessSeries(s.acts, s.profile, { to: t }).filter((d) => d.date >= from);

  // Volume par semaine et par sport (26 semaines)
  const weeks = [];
  for (let i = 25; i >= 0; i--) weeks.push(addDays(mondayOf(t), -7 * i));
  const vol = { swim: weeks.map(() => 0), bike: weeks.map(() => 0), run: weeks.map(() => 0), other: weeks.map(() => 0) };
  for (const a of s.acts) {
    const idx = weeks.indexOf(mondayOf(a.date));
    if (idx >= 0) vol[a.sport][idx] += a.movingTime / 3600;
  }

  // Meilleures références des 12 derniers mois
  const recent = s.acts.filter((a) => a.date >= from);
  const best = (sport, minDist, key) => recent.filter((a) => a.sport === sport && a.distance >= minDist).sort(key)[0];
  const r10 = best('run', 9500, (a, b) => a.movingTime / a.distance - b.movingTime / b.distance);
  const longRun = recent.filter((a) => a.sport === 'run').sort((a, b) => b.distance - a.distance)[0];
  const longRide = recent.filter((a) => a.sport === 'bike').sort((a, b) => b.movingTime - a.movingTime)[0];
  const bestNP = recent.filter((a) => a.sport === 'bike' && a.weightedWatts && a.movingTime >= 3600).sort((a, b) => b.weightedWatts - a.weightedWatts)[0];
  const totalH = recent.reduce((x, a) => x + a.movingTime / 3600, 0);

  const ref = (label, a, value) => `<div class="mini"><span class="t">${label}</span><span class="num"><b>${value}</b></span>
    <span class="small muted">${a ? esc(fmtDate(a.date, { day: 'numeric', month: 'short' })) : ''}</span></div>`;

  el.innerHTML = `
    <h1>Analyse</h1>
    <p class="sub">12 derniers mois · ${recent.length} activités · ${Math.round(totalH)} h</p>
    <section class="card">
      <h2>Forme, fatigue, fraîcheur</h2>
      <div class="chart-box"><canvas id="fit" aria-label="Courbe de forme sur 12 mois"></canvas></div>
      <p class="hint">La forme (CTL) monte avec la régularité. Une fraîcheur (TSB) entre −10 et −30 = semaine de travail ; au-dessus de +5 = prêt à courir.</p>
    </section>
    <section class="card">
      <h2>Volume hebdomadaire</h2>
      <div class="chart-box"><canvas id="vol" aria-label="Heures par semaine et par sport"></canvas></div>
    </section>
    ${Object.keys(s.wellness || {}).length ? `<section class="card">
      <h2>Récupération (Garmin)</h2>
      <div class="chart-box"><canvas id="rec" aria-label="VFC, FC au repos et sommeil sur 60 jours"></canvas></div>
      <p class="hint">Une VFC qui baisse et une FC au repos qui monte plusieurs jours de suite signalent une fatigue qui s'accumule.</p>
    </section>` : ''}
    <section class="card">
      <h2>Repères des 12 derniers mois</h2>
      ${ref('Meilleure allure sur 10 km et plus', r10, r10 ? `${fmtPace(r10.movingTime / (r10.distance / 1000))}/km` : '–')}
      ${ref('Plus longue course à pied', longRun, longRun ? `${(longRun.distance / 1000).toFixed(1)} km` : '–')}
      ${ref('Plus longue sortie vélo', longRide, longRide ? fmtDuration(longRide.movingTime / 60) : '–')}
      ${ref('Meilleure puissance normalisée (≥ 1 h)', bestNP, bestNP ? `${bestNP.weightedWatts} W` : '–')}
    </section>
    ${s.garminMetrics?.predictions ? `<section class="card">
      <h2>Prédictions de course Garmin</h2>
      ${[['5k', '5 km'], ['10k', '10 km'], ['21k', 'Semi-marathon'], ['42k', 'Marathon']].filter(([k]) => s.garminMetrics.predictions[k]).map(([k, l]) => `<div class="mini"><span class="t">${l}</span><span class="num"><b>${fmtRaceTime(s.garminMetrics.predictions[k])}</b></span><span></span></div>`).join('')}
      <p class="hint">Estimées par Garmin d'après vos séances récentes${s.garminMetrics.predictionsDate ? ` (${esc(fmtDate(s.garminMetrics.predictionsDate, { day: 'numeric', month: 'long' }))})` : ''}. Elles progressent avec votre forme.</p>
    </section>` : ''}`;

  if (!window.Chart) {
    el.querySelector('#fit').parentElement.innerHTML = '<p class="muted">Graphiques indisponibles hors connexion.</p>';
    el.querySelector('#vol').parentElement.innerHTML = '';
    return;
  }
  const Chart = window.Chart;
  const grid = css('--border'), muted = css('--muted');
  const common = {
    responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { labels: { color: muted, boxWidth: 12 } } },
  };
  const labels = series.map((d) => d.date);
  charts.push(new Chart(el.querySelector('#fit'), {
    type: 'line',
    data: {
      labels,
      datasets: [
        { label: 'Forme (CTL)', data: series.map((d) => Math.round(d.ctl)), borderColor: css('--accent'), borderWidth: 2, pointRadius: 0, tension: 0.2 },
        { label: 'Fatigue (ATL)', data: series.map((d) => Math.round(d.atl)), borderColor: css('--warn'), borderWidth: 1.5, pointRadius: 0, tension: 0.2 },
        { label: 'Fraîcheur (TSB)', data: series.map((d) => Math.round(d.tsb)), borderColor: css('--info'), borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0, tension: 0.2 },
      ],
    },
    options: {
      ...common,
      scales: {
        x: { ticks: { color: muted, maxTicksLimit: 6, callback: (v) => fmtDate(labels[v], { month: 'short' }) }, grid: { display: false } },
        y: { ticks: { color: muted }, grid: { color: grid } },
      },
    },
  }));
  charts.push(new Chart(el.querySelector('#vol'), {
    type: 'bar',
    data: {
      labels: weeks,
      datasets: ['swim', 'bike', 'run', 'other'].map((sp) => ({
        label: SPORTS[sp].label, data: vol[sp].map((h) => Math.round(h * 10) / 10), backgroundColor: css(`--${sp}`), stack: 'v',
      })),
    },
    options: {
      ...common,
      scales: {
        x: { stacked: true, ticks: { color: muted, maxTicksLimit: 7, callback: (v) => fmtDate(weeks[v], { day: 'numeric', month: 'short' }) }, grid: { display: false } },
        y: { stacked: true, ticks: { color: muted, callback: (v) => `${v} h` }, grid: { color: grid } },
      },
    },
  }));

  // Récupération Garmin sur 60 jours : VFC et FC au repos (courbes), sommeil (barres)
  const rec = el.querySelector('#rec');
  if (rec) {
    const days = [];
    for (let i = 59; i >= 0; i--) days.push(addDays(t, -i));
    const w = s.wellness || {};
    const val = (k) => days.map((d) => (Number.isFinite(w[d]?.[k]) ? w[d][k] : null));
    charts.push(new Chart(rec, {
      data: {
        labels: days,
        datasets: [
          { type: 'line', label: 'VFC (ms)', data: val('hrv'), borderColor: css('--accent'), borderWidth: 2, pointRadius: 0, tension: 0.25, spanGaps: true, yAxisID: 'y' },
          { type: 'line', label: 'FC au repos', data: val('rhr'), borderColor: css('--bad'), borderWidth: 1.5, pointRadius: 0, tension: 0.25, spanGaps: true, yAxisID: 'y' },
          { type: 'bar', label: 'Sommeil (h)', data: val('sleepH'), backgroundColor: css('--surface-2'), borderColor: css('--border'), borderWidth: 1, yAxisID: 'y2' },
        ],
      },
      options: {
        ...common,
        scales: {
          x: { ticks: { color: muted, maxTicksLimit: 6, callback: (v) => fmtDate(days[v], { day: 'numeric', month: 'short' }) }, grid: { display: false } },
          y: { position: 'left', ticks: { color: muted }, grid: { color: grid } },
          y2: { position: 'right', min: 0, max: 12, ticks: { color: muted, callback: (v) => `${v} h` }, grid: { display: false } },
        },
      },
    }));
  }
}
