import { esc, fmtDuration, fmtPace, SPORTS, fmtDate } from '../util.js';
import { activityTSS } from '../load.js';

const STATUS = { done: 'Fait', partial: 'Fait en partie', missed: 'Manqué', todo: 'À faire' };

/** Ligne d'explication du coefficient de charge de la semaine (vide si rien à dire). */
export function loadHTML(adj, label) {
  if (!adj || !adj.reasons.length) return '';
  const pct = Math.round((1 - adj.factor) * 100);
  const head = pct > 0 ? `${label} réduite de ${pct} %` : pct < 0 ? `${label} augmentée de ${-pct} %` : `${label} maintenue`;
  return `<p class="small tone-${pct >= 10 ? 'warn' : 'good'}">${esc(head)} : ${esc(adj.reasons.join(', '))}.</p>`;
}

export function sportClass(sport) { return ['swim', 'bike', 'run'].includes(sport) ? sport : 'other'; }

/** Une séance prévue (avec statut éventuel). */
export function sessionHTML(s, item) {
  const status = item ? `<div class="status ${item.status}">${STATUS[item.status]}${item.actualMin ? ` · ${fmtDuration(item.actualMin)}${item.status === 'partial' ? ` sur ${fmtDuration(s.minutes)}` : ''}` : ''}</div>` : '';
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

/** Cadre « Nouveaux repères Garmin » : une ligne par proposition, avec Mettre à jour / Ignorer. */
export function suggestionsHTML(list) {
  if (!list.length) return '';
  return `<section class="card suggest">
    <div class="card-head"><h2>Nouveaux repères Garmin</h2><span class="small muted">à valider</span></div>
    <p class="small muted">Garmin a réévalué votre niveau. Mettez à jour pour que les consignes suivent vos progrès.</p>
    ${list.map((x) => `<div class="mini" style="align-items:center">
      <span class="t"><b>${esc(x.text)}</b>${x.date ? `<br><span class="small muted">estimé le ${esc(new Date(x.date + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }))}</span>` : ''}</span>
      <button class="btn small primary" data-accept="${x.key}" data-value="${x.proposed}">Mettre à jour</button>
      <button class="btn small" data-ignore="${x.key}" data-value="${x.proposed}">Ignorer</button>
    </div>`).join('')}
  </section>`;
}

/** Branche les boutons du cadre ci-dessus. */
export function bindSuggestions(el, s, app, kv, resolveSuggestion) {
  for (const b of el.querySelectorAll('[data-accept],[data-ignore]')) {
    b.onclick = async () => {
      const accept = !!b.dataset.accept;
      const key = b.dataset.accept || b.dataset.ignore;
      await kv.set('profile', resolveSuggestion(s.profile, key, Number(b.dataset.value), accept));
      app.toast(accept ? 'Repère mis à jour. Le plan est recalculé.' : 'Proposition ignorée.');
      await app.refresh();
    };
  }
}

/** Bouton occupé pendant une action asynchrone. */
export async function busy(btn, label, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = label;
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}
