import { kv, exportAll, importAll, resetAll } from '../db.js';
import * as strava from '../strava.js';
import { esc } from '../util.js';
import { DEFAULT_WORKER_URL } from '../config.js';
import { busy } from './common.js';

export async function render(el, s, app) {
  const st = s.settings;
  el.innerHTML = `
    <h1>Réglages</h1>
    <p class="sub">Connexion à vos données. Le pas-à-pas complet est dans le fichier README.</p>

    <section class="card">
      <h2>1. Connexion au Worker</h2>
      <form id="cfg">
        <div class="field"><label for="workerUrl">Adresse du Worker Cloudflare</label>
          <input id="workerUrl" name="workerUrl" type="url" value="${esc(st.workerUrl || DEFAULT_WORKER_URL)}" placeholder="https://coach-tri.monpseudo.workers.dev"></div>
        <div class="field"><label for="appToken">Code d'accès (APP_TOKEN)</label>
          <input id="appToken" name="appToken" type="password" autocomplete="off" value="${esc(st.appToken || '')}">
          <div class="hint">Le même que celui saisi dans Cloudflare. Il reste sur cet appareil.</div></div>
        <div class="field"><label for="clientId">Client ID Strava (facultatif)</label>
          <input id="clientId" name="stravaClientId" inputmode="numeric" value="${esc(st.stravaClientId || '')}" placeholder="récupéré automatiquement">
          <div class="hint">Inutile si le Worker connaît déjà votre application Strava.</div></div>
        <div class="row"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" id="test">Tester</button></div>
      </form>
    </section>

    <section class="card">
      <h2>2. Strava</h2>
      ${s.connected
        ? `<p>Connecté${s.sharedStrava ? ' (connexion partagée entre vos appareils)' : ''}${s.athlete ? ` : <b>${esc(`${s.athlete.firstname || ''} ${s.athlete.lastname || ''}`.trim())}</b>` : ''}. ${s.acts.length} activités en mémoire.</p>
           <div class="row"><button class="btn primary" id="sync">Synchroniser</button><button class="btn danger" id="logout">Déconnecter</button></div>`
        : `<p class="muted">Pas encore connecté.</p><button class="btn primary" id="login">Connecter Strava</button>`}
      <p class="hint">Adresse de retour à déclarer dans Strava (champ « Authorization Callback Domain ») : <b>${esc(location.hostname)}</b></p>
    </section>

    <section class="card">
      <h2>Synchro PC ↔ iPhone</h2>
      ${s.dataSync?.enabled
        ? `<p>Active. Objectifs, repères, commentaires et bilans sont partagés entre vos appareils.</p>
           <p class="hint">Dernier échange : ${new Date(s.dataSync.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p>`
        : `<p class="muted">Non configurée : ajoutez la liaison KV « DATA » au Worker (voir README). En attendant, utilisez Exporter / Importer.</p>`}
      <button class="btn small" id="syncData">Synchroniser maintenant</button>
    </section>

    <section class="card">
      <h2>3. Garmin</h2>
      <p>Les activités de votre montre passent par Strava. Dans l'application <b>Garmin Connect</b> : Plus → Paramètres → Applications connectées → Strava → Connecter, puis activez l'envoi des activités.</p>
      <p class="hint">Chaque séance enregistrée sur la montre arrive dans Strava en une minute environ, puis ici à la synchronisation suivante.</p>
      <h3 style="margin-top:14px">Sommeil, VFC, FC au repos, Body Battery</h3>
      ${(() => {
        const days = Object.keys(s.wellness || {}).sort();
        return days.length
          ? `<p>Connecté. Dernières données : <b>${esc(new Date(days.at(-1) + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))}</b> (${days.length} jours en mémoire).</p>
             <p class="hint">Récupérées chaque matin par GitHub, relancées par le Worker tant que la nuit du jour manque. Si elles s'arrêtent plusieurs jours, relancez « Connexion Garmin » sur le PC.</p>
             <p class="hint" id="garminLast"></p>
             <button class="btn small" id="garminNow">Récupérer maintenant</button>`
          : `<p class="muted">Pas encore connecté. Sur le PC, double-cliquez sur <b>garmin\\Connexion Garmin.cmd</b> dans le dossier de l'application.</p>`;
      })()}
    </section>

    <section class="card">
      <h2>4. Coach IA</h2>
      <label class="check"><input type="checkbox" id="autoCoach" ${st.autoCoach ? 'checked' : ''}>
        Commenter automatiquement les nouvelles séances</label>
      <p class="hint">Nécessite la clé ANTHROPIC_API_KEY dans le Worker. Chaque commentaire coûte environ un centime.</p>
    </section>

    <section class="card">
      <h2>Sauvegarde</h2>
      <p class="small muted">Les données sont stockées sur cet appareil. Exportez-les pour les transférer vers un autre appareil.</p>
      <div class="row">
        <button class="btn" id="export">Exporter</button>
        <label class="btn" style="margin:0;color:var(--text);font-size:1rem">Importer<input type="file" id="import" accept="application/json" hidden></label>
        <button class="btn danger" id="reset">Tout effacer</button>
      </div>
    </section>`;

  el.querySelector('#cfg').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await kv.set('settings', { ...st, workerUrl: String(f.get('workerUrl')).trim(), appToken: String(f.get('appToken')).trim(),
      stravaClientId: String(f.get('stravaClientId')).trim() });
    let shared = false;
    try { shared = await strava.ensureShared(); await app.pullPush(); } catch { /* vérifié par « Tester » */ }
    app.toast(shared && !s.connected ? 'Réglages enregistrés. Strava et vos données sont récupérés.' : 'Réglages enregistrés.');
    if (shared && !s.connected) app.sync();
    await app.refresh();
  };
  el.querySelector('#test').onclick = (e) => busy(e.target, 'Test…', async () => {
    try {
      const r = await strava.workerFetch('/');
      app.toast(`Worker joignable. Coach IA : ${r.coach ? 'actif' : 'non configuré'}. Synchro : ${r.sync ? 'active' : 'non configurée'}.`);
      if (!s.connected && await strava.ensureShared()) { app.toast('Strava récupéré depuis votre autre appareil.'); await app.refresh(); }
    } catch (err) { app.toast(`Échec : ${err.message}. Avez-vous enregistré ?`, true); }
  });
  el.querySelector('#login')?.addEventListener('click', async () => {
    try { await strava.startLogin(); } catch (err) { app.toast(err.message, true); }
  });
  el.querySelector('#sync')?.addEventListener('click', () => app.sync());
  el.querySelector('#logout')?.addEventListener('click', async () => {
    if (!confirm(s.sharedStrava ? 'Déconnecter Strava sur tous vos appareils ? Les activités déjà importées sont conservées.' : 'Déconnecter Strava ? Les activités déjà importées sont conservées.')) return;
    await strava.disconnect(); await app.refresh();
  });
  // État de la dernière récupération Garmin (heure, nuits reçues, erreurs renvoyées par Garmin)
  const lastEl = el.querySelector('#garminLast');
  if (lastEl && !s.demo) {
    strava.workerFetch('/garmin/status').then((g) => {
      const l = g.last;
      if (!l?.at) return;
      const when = new Date(l.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
      const errs = Object.entries(l.errors || {}).map(([k, v]) => `${k} × ${v.count} (${v.error})`);
      const parts = [`Dernière récupération : ${when}, ${l.days ?? 0} jour(s) reçu(s)`];
      if (l.today === false) parts.push('nuit du jour pas encore chez Garmin (synchronisez la montre avec Garmin Connect)');
      if (errs.length) parts.push(`erreurs Garmin : ${errs.join(', ')}`);
      if (g.lastDispatch?.at) parts.push(`dernière relance : ${new Date(g.lastDispatch.at).toLocaleTimeString('fr-FR', { timeStyle: 'short' })}${g.lastDispatch.ok === false ? ` (refusée par GitHub, code ${g.lastDispatch.status})` : ''}`);
      lastEl.textContent = `${parts.join(' ; ')}.`;
      if (errs.length || l.days === 0) lastEl.classList.add('tone-warn');
    }).catch(() => {});
  }
  el.querySelector('#garminNow')?.addEventListener('click', (e) => busy(e.target, 'Demande envoyée…', async () => {
    const MSG = {
      'not-configured': 'Relance non configurée : ajoutez GITHUB_TOKEN et GITHUB_REPO au Worker (voir README).',
      'garmin-not-connected': 'Garmin n’est pas connecté : lancez « Connexion Garmin » sur le PC.',
      recent: 'Récupération déjà lancée il y a peu : les données arrivent dans quelques minutes.',
      'github-error': 'GitHub a refusé la demande : vérifiez le jeton GITHUB_TOKEN du Worker.',
    };
    try {
      const r = await strava.workerFetch('/garmin/refresh', { method: 'POST', body: { force: true } });
      if (r.dispatched) {
        app.toast('Récupération lancée : les données arrivent d’ici 2 minutes.');
        setTimeout(() => app.pullPush(), 120000);
      } else app.toast(MSG[r.reason] || 'Données déjà à jour.', !!MSG[r.reason] && r.reason !== 'recent');
    } catch (err) { app.toast(err.message, true); }
  }));
  el.querySelector('#syncData').onclick = (e) => busy(e.target, 'Synchro…', async () => {
    await app.pullPush();
    await app.refresh();
    app.toast(app.state.dataSync?.enabled ? 'Données synchronisées.' : 'Synchro non configurée sur le Worker.');
  });
  el.querySelector('#autoCoach').onchange = async (e) => {
    await kv.set('settings', { ...(await kv.get('settings', {})), autoCoach: e.target.checked });
    await app.refresh();
  };
  el.querySelector('#export').onclick = async () => {
    const blob = new Blob([JSON.stringify(await exportAll())], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `coach-tri-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  el.querySelector('#import').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try { await importAll(JSON.parse(await file.text())); app.toast('Données importées.'); await app.refresh(); }
    catch (err) { app.toast(err.message, true); }
  };
  el.querySelector('#reset').onclick = async () => {
    if (!confirm('Effacer toutes les données de cet appareil (activités, objectifs, réglages) ?')) return;
    await resetAll(); app.toast('Données effacées.'); await app.refresh();
  };
}
