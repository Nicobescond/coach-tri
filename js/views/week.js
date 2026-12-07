import { weekPlan, matchDay } from '../plan.js';
import { weeklyReview, applyAdjustment, commentActivity, cancelWeekChange } from '../coach.js';
import { kv } from '../db.js';
import { addDays, mondayOf, today, fmtDate, fmtDuration, esc, DAY_NAMES, SPORTS, fmtHours } from '../util.js';
import { sportClass, activityLine, coachHTML, busy, loadHTML } from './common.js';

const ACTIONS = { repos: 'Repos', alleger: 'Alléger', remplacer: 'Remplacer' };
const STATUS_TXT = { done: 'fait', partial: 'en partie', missed: 'manqué', todo: '' };

function weekFromHash() {
  const p = location.hash.split('/')[2];
  return p && /^\d{4}-\d{2}-\d{2}$/.test(p) ? mondayOf(p) : mondayOf(today());
}

function latestReview(reviews) {
  const k = Object.keys(reviews).sort().pop();
  return k && k >= addDays(today(), -7) ? { date: k, ...reviews[k] } : null;
}

export async function render(el, s, app) {
  const monday = weekFromHash();
  const t = today();
  const wk = weekPlan(monday, s.planCtx);
  const plannedBy = {}, doneBy = {};

  const daysHTML = wk.days.map((d, i) => {
    const acts = s.actsByDate.get(d.date) || [];
    const m = matchDay(d.sessions, acts, d.date < t);
    for (const x of d.sessions) plannedBy[x.sport] = (plannedBy[x.sport] || 0) + x.minutes;
    for (const a of acts) doneBy[a.sport] = (doneBy[a.sport] || 0) + a.movingTime / 60;
    const rows = m.items.map((it) => `<div class="mini">
        <span class="dot ${sportClass(it.session.sport)}"></span>
        <span class="t">${esc(it.session.title)}${it.session.adapted ? ' <span class="badge">adapté</span>' : ''}</span>
        <span class="num">${it.session.minutes ? fmtDuration(it.session.minutes) : ''}</span>
        <span class="status ${it.status}">${STATUS_TXT[it.status]}</span>
      </div>
      ${it.activity ? `<div class="extra num">↳ ${esc(it.activity.name)} · ${esc(activityLine(it.activity, s.profile))}</div>` : ''}
      ${it.activity && s.comments[it.activity.id] ? `<div style="padding-left:17px">${coachHTML(s.comments[it.activity.id])}</div>` : ''}
      ${it.activity && !s.comments[it.activity.id] && !s.demo ? `<div style="padding-left:17px"><button class="linkbtn small" data-coach="${it.activity.id}">Avis du coach</button></div>` : ''}`).join('');
    const extras = m.extras.map((a) => `<div class="mini"><span class="dot ${sportClass(a.sport)}"></span>
        <span class="t">${esc(a.name)} <span class="muted small">(hors plan)</span></span><span class="num">${fmtDuration(a.movingTime / 60)}</span><span></span></div>`).join('');
    return `<div class="day ${d.date === t ? 'today' : ''}">
      <div class="day-head"><span>${DAY_NAMES[i]} ${fmtDate(d.date, { day: 'numeric', month: 'short' })}</span>
        ${s.overrides[d.date] ? `<button class="linkbtn small" data-reset="${d.date}">Rétablir le plan</button>` : ''}</div>
      ${rows || extras ? rows + extras : '<div class="muted small">Repos</div>'}
    </div>`;
  }).join('');

  const totals = ['swim', 'bike', 'run'].filter((sp) => plannedBy[sp] || doneBy[sp]).map((sp) => {
    const p = plannedBy[sp] || 0, d = doneBy[sp] || 0;
    return `<div><div class="small"><span class="dot ${sp}"></span> ${SPORTS[sp].label}</div>
      <div class="num"><b>${fmtDuration(d)}</b> <span class="muted small">/ ${fmtDuration(p)}</span></div>
      <div class="progress"><i style="width:${p ? Math.min(100, (d / p) * 100) : 100}%"></i></div></div>`;
  }).join('');

  const rev = latestReview(s.reviews);
  const isCurrent = monday === mondayOf(t);

  el.innerHTML = `
    <h1>Semaine</h1>
    <div class="weeknav">
      <a class="btn small" href="#/semaine/${addDays(monday, -7)}" aria-label="Semaine précédente">←</a>
      <div style="text-align:center"><b>${fmtDate(monday, { day: 'numeric', month: 'long' })} – ${fmtDate(addDays(monday, 6), { day: 'numeric', month: 'long' })}</b>
        <div class="small muted">${esc(wk.info.phase)}${wk.info.recovery ? ' · allégée' : ''} · ${fmtHours(wk.hours)} prévues</div></div>
      <a class="btn small" href="#/semaine/${addDays(monday, 7)}" aria-label="Semaine suivante">→</a>
    </div>
    ${loadHTML(s.loadAdjust?.[monday], monday > mondayOf(t) ? 'Charge prévue' : 'Charge de la semaine')}
    ${s.weekPlans?.[monday] ? `<p class="small" style="margin-top:-6px"><button class="linkbtn small" id="cancelWeek">Annuler le volume demandé au coach</button></p>` : ''}
    ${totals ? `<section class="card"><div class="totals">${totals}</div></section>` : ''}
    <section class="card">${daysHTML}</section>
    ${isCurrent ? `<section class="card">
      <div class="card-head"><h2>Bilan du coach</h2>
        ${s.demo ? '' : `<button class="btn small primary" id="review">${rev ? 'Refaire le bilan' : 'Faire le bilan'}</button>`}</div>
      ${rev ? reviewHTML(rev) : '<p class="muted">Le coach analyse vos 7 derniers jours et propose des ajustements pour les 7 prochains. Vous choisissez ceux à appliquer.</p>'}
    </section>` : ''}
    ${!isCurrent ? `<p style="text-align:center"><a href="#/semaine">Revenir à cette semaine</a></p>` : ''}`;

  el.querySelector('#review')?.addEventListener('click', (e) => busy(e.target, 'Le coach analyse…', async () => {
    try { await weeklyReview(s); await app.refresh(); } catch (err) { app.toast(err.message, true); }
  }));
  for (const b of el.querySelectorAll('[data-apply]')) {
    b.onclick = async () => {
      try { await applyAdjustment(s, rev.date, Number(b.dataset.apply)); app.toast('Ajustement appliqué au plan.'); await app.refresh(); }
      catch (err) { app.toast(err.message, true); }
    };
  }
  el.querySelector('#cancelWeek')?.addEventListener('click', async () => {
    await cancelWeekChange(monday);
    await app.refresh();
  });
  for (const b of el.querySelectorAll('[data-reset]')) {
    b.onclick = async () => {
      const o = await kv.get('overrides', {});
      delete o[b.dataset.reset];
      await kv.set('overrides', o);
      await app.refresh();
    };
  }
  for (const b of el.querySelectorAll('[data-coach]')) {
    b.onclick = () => busy(b, 'Le coach réfléchit…', async () => {
      const a = s.acts.find((x) => String(x.id) === b.dataset.coach);
      try { await commentActivity(s, a); await app.refresh(); } catch (err) { app.toast(err.message, true); }
    });
  }
}

function reviewHTML(rev) {
  const tone = { faible: 'good', 'modérée': 'warn', 'élevée': 'bad' }[rev.fatigue] || 'info';
  const adj = (rev.ajustements || []).map((a, i) => `<div class="mini" style="align-items:flex-start">
      <span class="t"><b>${esc(fmtDate(a.date, { weekday: 'long', day: 'numeric' }))} — ${ACTIONS[a.action] || esc(a.action)}</b>
        ${a.seance ? `: ${esc(a.seance)}` : ''}<br><span class="muted small">${esc(a.raison)}</span></span>
      ${rev.applied?.includes(i) ? '<span class="status done">appliqué</span>' : `<button class="btn small" data-apply="${i}">Appliquer</button>`}
    </div>`).join('');
  return `<p class="small muted">Bilan du ${esc(fmtDate(rev.date, { day: 'numeric', month: 'long' }))} · fatigue <span class="tone-${tone}">${esc(rev.fatigue)}</span></p>
    <p>${esc(rev.bilan)}</p>
    ${adj ? `<h3 style="margin-top:12px">Ajustements proposés</h3>${adj}` : '<p class="muted small">Aucun ajustement nécessaire : on suit le plan.</p>'}`;
}
