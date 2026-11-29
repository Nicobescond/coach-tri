// Synchro PC ↔ iPhone via le Worker : objectifs, repères, commentaires, bilans et ajustements.
// Règle : pour chaque élément, la modification la plus récente l'emporte
// (les commentaires et bilans sont fusionnés entrée par entrée).
import { kv, SYNC_KEYS } from './db.js';
import { workerFetch } from './strava.js';

/** Envoie les données locales, récupère la version fusionnée. Retourne true si des données locales ont changé. */
export async function syncData() {
  const s = await kv.get('settings', {});
  if (!s.appToken) return false;
  const meta = await kv.get('syncMeta', {});
  const items = {};
  for (const k of SYNC_KEYS) {
    const v = await kv.get(k);
    if (v != null) items[k] = { value: v, at: meta[k] || 0 };
  }
  let r;
  try {
    r = await workerFetch('/sync', { method: 'POST', body: { items } });
  } catch (e) {
    if (/Synchro non configurée/.test(e.message)) { await kv.set('dataSync', { enabled: false }); return false; }
    throw e;
  }
  let changed = false;
  for (const k of SYNC_KEYS) {
    const remote = r.items?.[k];
    if (!remote) continue;
    const differs = JSON.stringify(remote.value) !== JSON.stringify(items[k]?.value);
    if (differs) changed = true;
    if (differs || (meta[k] || 0) !== remote.at) await kv.set(k, remote.value, { at: remote.at });
  }
  await kv.set('dataSync', { enabled: true, at: new Date().toISOString() });
  return changed;
}
