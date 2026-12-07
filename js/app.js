// Point d'entrée : charge l'état, gère la navigation, la synchro Strava et le coach automatique.
import { kv, activities, demoMode } from './db.js';
import * as strava from './strava.js';
import { commentActivity } from './coach.js';
import { syncData } from './sync.js';
import { currentFitness } from './load.js';
import { capFromCtl, weekPlan, weekCompliance, weekLoadFactor } from './plan.js';
import { weekHealth } from './wellness.js';
import { addDays, mondayOf, today, dayIndex } from './util.js';
import * as todayView from './views/today.js';
import * as weekView from './views/week.js';
import * as goalsView from './views/goals.js';
import * as analyseView from './views/analyse.js';
import * as settingsView from './views/settings.js';
import * as coachView from './views/coach.js';

const VIEWS = { aujourdhui: todayView, semaine: weekView, coach: coachView, objectifs: goalsView, analyse: analyseView, reglages: settingsView };
const el = document.getElementById('view');
let state, lastTodayRender;

export async function loadState() {
  const [settings, profile, goals, comments, reviews, overrides, lastSync, acts, connected, stravaInfo, dataSync, wellness, garminMetrics, chat, weekPlans] = await Promise.all([
    kv.get('settings', {}), kv.get('profile', { hoursPerWeek: 8 }), kv.get('goals', []), kv.get('comments', {}),
    kv.get('reviews', {}), kv.get('overrides', {}), kv.get('lastSync'), activities.all(), demoMode ? false : strava.isConnected(), kv.get('strava'),
    kv.get('dataSync', {}), kv.get('wellness', {}), kv.get('garminMetrics'), kv.get('chat', {}), kv.get('weekPlans', {}),
  ]);
  const fitness = currentFitness(acts, profile);
  const actsByDate = new Map();
  for (const a of acts) { if (!actsByDate.has(a.date)) actsByDate.set(a.date, []); actsByDate.get(a.date).push(a); }

  // Plafond de volume pour cette semaine et la suivante, d'après la forme réelle et l'assiduité récente.
  // Coefficient de charge : bilan de la semaine précédente (part du plan faite) + tendance VFC / FC repos / sommeil.
  const caps = {}, adjust = {}, loadAdjust = {};
  if (acts.length) {
    const t = today(), m0 = mondayOf(t), m1 = addDays(m0, 7);
    const lastWeek = weekPlan(addDays(m0, -7), { profile, goals, caps: { [addDays(m0, -7)]: capFromCtl(fitness.ctl) }, overrides });
    loadAdjust[m0] = weekLoadFactor(weekCompliance(lastWeek, actsByDate, m0), weekHealth(wellness, m0));
    caps[m0] = capFromCtl(fitness.ctl);
    adjust[m0] = loadAdjust[m0].factor;
    // Semaine suivante : bilan de la semaine en cours dès le jeudi (réalisé jusqu'à hier), santé des 7 dernières nuits.
    const thisWeek = weekPlan(m0, { profile, goals, caps, adjust, overrides });
    loadAdjust[m1] = weekLoadFactor(dayIndex(t) >= 3 ? weekCompliance(thisWeek, actsByDate, t) : null, weekHealth(wellness, t));
    caps[m1] = capFromCtl(fitness.ctl + 3);
    adjust[m1] = loadAdjust[m1].factor;
  }
  // Volume choisi avec le coach (onglet Coach) : s'ajoute au coefficient automatique, borné à 50–120 %.
  for (const [m, wp] of Object.entries(weekPlans)) {
    const auto = loadAdjust[m] || { factor: 1, reasons: [] };
    const factor = Math.max(0.5, Math.min(1.2, Math.round(auto.factor * (wp.factor || 1) * 100) / 100));
    const wanted = `${wp.pct > 0 ? '+' : ''}${wp.pct} % demandé${wp.reason ? ` (${wp.reason})` : ''}`;
    loadAdjust[m] = { ...auto, factor, reasons: [...auto.reasons, wanted], user: wp };
    adjust[m] = factor;
  }
  state = {
    settings, profile, goals, comments, reviews, overrides, lastSync, acts, actsByDate, fitness, connected, dataSync, wellness, garminMetrics, demo: demoMode, loadAdjust, chat, weekPlans,
    athlete: stravaInfo?.athlete, sharedStrava: !!stravaInfo?.shared, planCtx: { profile, goals, caps, adjust, overrides },
  };
  return state;
}

let toastTimer;
export function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = isError ? 'error' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 3000);
}

function currentRoute() {
  const r = location.hash.replace(/^#\//, '').split('/')[0];
  return Object.hasOwn(VIEWS, r) && !(demoMode && r === 'reglages') ? r : 'aujourdhui';
}

export async function render() {
  const route = currentRoute();
  const renderDate = today();
  for (const a of document.querySelectorAll('.tabbar a')) a.classList.toggle('active', a.dataset.tab === route);
  try {
    await VIEWS[route].render(el, state, app);
    if (route === 'aujourdhui') lastTodayRender = renderDate;
  } catch (e) {
    console.error(e);
    el.innerHTML = `<div class="card"><h2>Oups</h2><p>${String(e.message || e)}</p></div>`;
  }
}

export async function refresh() { await loadState(); await render(); scheduleDataSync(); }

// ---------- Synchro PC ↔ iPhone ----------
let dataTimer, dataSyncing = false;
/** Échange les données avec le Worker ; recharge l'écran si l'autre appareil a modifié quelque chose. */
export async function pullPush() {
  if (demoMode || dataSyncing) return;
  dataSyncing = true;
  try {
    const changed = await syncData();
    await loadState();
    if (changed) await render();
  } catch (e) { console.warn('Synchro des données :', e.message); } finally { dataSyncing = false; }
}
function scheduleDataSync() {
  if (demoMode) return;
  clearTimeout(dataTimer);
  dataTimer = setTimeout(pullPush, 1500);
}

let syncing = false;
/** Synchronise Strava puis demande au coach de commenter les nouvelles séances récentes (si activé). */
export async function sync({ silent = false } = {}) {
  if (demoMode || syncing) return;
  syncing = true;
  try {
    const added = await strava.sync((m) => { if (!silent) toast(m); });
    await loadState();
    if (!silent || added.length) toast(added.length ? `${added.length} nouvelle(s) activité(s).` : 'Déjà à jour.');
    if (state.settings.autoCoach && added.length && added.length <= 5) {
      const recent = added.filter((a) => a.date >= addDays(today(), -3) && !state.comments[a.id]);
      for (const a of recent.slice(-3)) {
        try { await commentActivity(state, a); } catch (e) { toast(`Coach : ${e.message}`, true); break; }
      }
      await loadState();
    }
    await render();
    scheduleDataSync();
  } catch (e) {
    if (!silent) toast(e.message, true);
  } finally { syncing = false; }
}

// ---------- Garmin : relance si la nuit du jour n'est pas arrivée ----------
let garminAsked = 0;
/** Demande au Worker de relancer la récupération Garmin (GitHub), puis reprend les données 2 et 4 min plus tard. */
async function garminCatchUp() {
  if (demoMode || !state?.settings?.appToken || Date.now() - garminAsked < 30 * 60000) return;
  const rec = state.wellness?.[today()];
  if (rec && (Number.isFinite(rec.sleepH) || Number.isFinite(rec.hrv))) return;
  if (new Date().getHours() < 6) return; // la nuit n'est pas finie
  garminAsked = Date.now();
  try {
    const r = await strava.workerFetch('/garmin/refresh', { method: 'POST' });
    if (r?.dispatched || r?.reason === 'recent') {
      setTimeout(pullPush, 120000);
      setTimeout(pullPush, 240000);
    }
  } catch (e) { console.warn('Relance Garmin :', e.message); }
}

export const app = { refresh, render, toast, sync, pullPush, get state() { return state; } };

function watchForAppUpdates() {
  if (!('serviceWorker' in navigator)) return;
  const workers = navigator.serviceWorker;
  const updateButton = document.getElementById('update-app');
  let controller = workers.controller;
  workers.addEventListener('controllerchange', () => {
    // À la première installation, la page affichée est déjà la dernière version.
    if (updateButton && controller && workers.controller) updateButton.hidden = false;
    controller = workers.controller;
  });
  updateButton?.addEventListener('click', () => location.reload());
  const registration = workers.register('sw.js', { updateViaCache: 'none' }).catch(() => null);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    registration.then((reg) => reg?.update()).catch(() => {});
  });
}

async function boot() {
  watchForAppUpdates();
  if (demoMode) {
    const { seedDemo } = await import('./demo.js');
    await seedDemo();
    document.title = 'Coach Tri · Démo';
    document.getElementById('demo-banner').hidden = false;
    document.querySelector('[data-tab="reglages"]').remove();
  } else {
    try {
      const athlete = await strava.handleRedirect();
      if (athlete) { toast(`Strava connecté${athlete.firstname ? ` : ${athlete.firstname}` : ''}. Import en cours…`); }
    } catch (e) { toast(e.message, true); }

    // Connexion Strava partagée et données des autres appareils, avant le premier affichage
    try { await strava.ensureShared(); } catch (e) { console.warn(e); }
    try { await syncData(); } catch (e) { console.warn('Synchro des données :', e.message); }
  }

  await loadState();
  await render();
  window.addEventListener('hashchange', render);
  // Retour sur l'app (iPhone qui sort de veille, onglet réactivé) : on se remet à jour
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (currentRoute() === 'aujourdhui' && lastTodayRender !== today()) {
      loadState().then(() => {
        if (currentRoute() === 'aujourdhui') return render();
      }).catch(console.warn);
    }
    pullPush();
    garminCatchUp();
    const stale = !state.lastSync || Date.now() - new Date(state.lastSync).getTime() > 30 * 60000;
    if (state.connected && stale) sync({ silent: true });
  });

  garminCatchUp();
  if (state.connected) {
    const stale = !state.lastSync || Date.now() - new Date(state.lastSync).getTime() > 30 * 60000;
    if (!state.acts.length) sync();
    else if (stale) sync({ silent: true });
  }
}

boot();
