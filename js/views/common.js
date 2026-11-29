import { esc, fmtDuration, fmtPace, SPORTS, fmtDate } from '../util.js';
import { activityTSS } from '../load.js';

const STATUS = { done: 'Fait', partial: 'Partiel', missed: 'Manqué', todo: 'À faire' };

export function sportClass(sport) { return ['swim', 'bike', 'run'].includes(sport) ? sport : 'other'; }

/** Une séance prévue (avec statut éventuel). */
export function sessionHTML(s, item) {
  const status = item ? `<div class="status ${item.status}">${STATUS[item.status]}${item.actualMin ? ` · ${fmtDuration(item.actualMin)}` : ''}</div>` : '';
  return `<div class="session">
    <div class="bar ${sportClass(s.sport)}"></div>
    <div>
      <div class="title">${esc(s.title)}${s.key ? ' <span class="badge accent">clé</span>' : ''}</div>
      <div class="detail">${esc(s.detail)}</div>
    </div>
    <div><div class="dur num">${s.minutes ? fmtDuration(s.minutes) : ''}</div>${status}</div>
  </div>`;
}

/** Résumé chiffré d'une activité Strava. */
export function activityLine(a, profile) {
  const bits = [fmtDuration(a.movingTime / 60)];
  if (a.distance) bits.push(`${(a.distance / 1000).toFixed(a.sport === 'swim' ? 2 : 1)} km`);
  if (a.sport === 'run' && a.distance) bits.push(`${fmtPace(a.movingTime / (a.distance / 1000))}/km`);
  if (a.sport === 'swim' && a.distance) bits.push(`${fmtPace(a.movingTime / (a.distance / 100))}/100 m`);
  if (a.weightedWatts || a.avgWatts) bits.push(`${Math.round(a.weightedWatts || a.avgWatts)} W`);
  if (a.avgHr) bits.push(`FC ${Math.round(a.avgHr)}`);
  bits.push(`TSS ${activityTSS(a, profile).tss}`);
  return bits.join(' · ');
}

export function activityHTML(a, profile, comment, { withCoachButton = true } = {}) {
  return `<div class="session">
    <div class="bar ${sportClass(a.sport)}"></div>
    <div>
      <div class="title">${esc(a.name)}</div>
      <div class="detail">${esc(fmtDate(a.date, { weekday: 'short', day: 'numeric', month: 'short' }))} · ${esc(SPORTS[a.sport]?.label || a.type)}</div>
      <div class="detail num">${esc(activityLine(a, profile))}</div>
      ${comment ? coachHTML(comment) : withCoachButton ? `<button class="linkbtn" data-coach="${a.id}">Demander l'avis du coach</button>` : ''}
    </div>
    <div></div>
  </div>`;
}

export function coachHTML(c) {
  return `<div class="coach">
    <div class="small muted">Le coach</div>
    <p>${esc(c.commentaire)}</p>
    ${c.points_cles?.length ? `<ul>${c.points_cles.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}
    ${c.alerte ? `<div class="alert">${esc(c.alerte)}</div>` : ''}
  </div>`;
}

/** Bouton occupé pendant une action asynchrone. */
export async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label;
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}
