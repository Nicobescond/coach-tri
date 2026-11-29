// Strava : connexion OAuth (le secret reste dans le Worker) et import des activités.
// Les activités Garmin arrivent dans Strava via la synchro automatique Garmin Connect → Strava.
import { kv, activities } from './db.js';

const SCOPE = 'read,activity:read_all,profile:read_all';

export function redirectUri() { return location.origin + location.pathname; }

async function settings() {
  const s = await kv.get('settings', {});
  if (!s.workerUrl || !s.appToken) throw new Error('Renseignez l’adresse du Worker et le code d’accès dans Réglages.');
  return { ...s, workerUrl: s.workerUrl.replace(/\/+$/, '') };
}

export async function workerFetch(path, { method = 'GET', body, headers = {} } = {}) {
  const s = await settings();
  const res = await fetch(s.workerUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-App-Token': s.appToken, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { message: text }; }
  if (!res.ok) throw new Error(data.error || data.message || `Erreur ${res.status}`);
  return data;
}

export async function startLogin() {
  const s = await kv.get('settings', {});
  if (!s.stravaClientId) throw new Error('Renseignez le Client ID Strava dans Réglages.');
  const u = new URL('https://www.strava.com/oauth/authorize');
  u.searchParams.set('client_id', s.stravaClientId);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('approval_prompt', 'auto');
  u.searchParams.set('scope', SCOPE);
  location.href = u.toString();
}

/** À l'ouverture : si Strava nous renvoie ?code=…, on l'échange contre des jetons. */
export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const error = params.get('error');
  if (!code && !error) return null;
  history.replaceState(null, '', redirectUri() + location.hash);
  if (error) throw new Error('Connexion Strava refusée.');
  if (!(params.get('scope') || '').includes('activity:read')) {
    throw new Error('Il faut cocher l’accès aux activités lors de l’autorisation Strava.');
  }
  const tok = await workerFetch('/strava/token', { method: 'POST', body: { code } });
  await saveTokens(tok);
  return tok.athlete;
}

async function saveTokens(tok) {
  const prev = await kv.get('strava', {});
  await kv.set('strava', {
    access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at,
    athlete: tok.athlete ? { id: tok.athlete.id, firstname: tok.athlete.firstname, lastname: tok.athlete.lastname } : prev.athlete,
  });
}

export async function isConnected() { return !!(await kv.get('strava'))?.refresh_token; }

export async function disconnect() { await kv.del('strava'); }

async function accessToken() {
  const t = await kv.get('strava');
  if (!t?.refresh_token) throw new Error('Strava n’est pas connecté.');
  if (t.expires_at * 1000 > Date.now() + 120000) return t.access_token;
  const tok = await workerFetch('/strava/refresh', { method: 'POST', body: { refresh_token: t.refresh_token } });
  await saveTokens(tok);
  return tok.access_token;
}

async function api(path) {
  const token = await accessToken();
  return workerFetch('/strava/api/' + path.replace(/^\//, ''), { headers: { Authorization: `Bearer ${token}` } });
}

const SPORT_MAP = {
  Ride: 'bike', VirtualRide: 'bike', GravelRide: 'bike', MountainBikeRide: 'bike', EBikeRide: 'bike', Velomobile: 'bike',
  Run: 'run', TrailRun: 'run', VirtualRun: 'run',
  Swim: 'swim',
};

export function mapActivity(a) {
  const type = a.sport_type || a.type;
  return {
    id: a.id,
    name: a.name,
    type,
    sport: SPORT_MAP[type] || 'other',
    start: a.start_date_local,
    date: a.start_date_local.slice(0, 10),
    movingTime: a.moving_time,
    elapsedTime: a.elapsed_time,
    distance: a.distance,
    elevation: a.total_elevation_gain,
    avgHr: a.average_heartrate || null,
    maxHr: a.max_heartrate || null,
    avgWatts: a.average_watts || null,
    weightedWatts: a.device_watts ? a.weighted_average_watts || null : null,
    avgSpeed: a.average_speed,
    trainer: !!a.trainer,
    race: a.workout_type === 1 || a.workout_type === 11,
  };
}

/**
 * Importe les nouvelles activités. Premier import : 13 mois d'historique.
 * Retourne la liste des activités ajoutées.
 */
export async function sync(onProgress = () => {}) {
  const existing = await activities.all();
  const known = new Set(existing.map((a) => a.id));
  const last = existing[existing.length - 1];
  const after = last
    ? Math.floor(new Date(last.start).getTime() / 1000) - 3 * 86400
    : Math.floor(Date.now() / 1000) - 400 * 86400;

  const added = [];
  for (let page = 1; page < 30; page++) {
    onProgress(`Import Strava, page ${page}…`);
    const list = await api(`athlete/activities?after=${after}&per_page=200&page=${page}`);
    const mapped = list.map(mapActivity);
    await activities.putMany(mapped);
    for (const a of mapped) if (!known.has(a.id)) added.push(a);
    if (list.length < 200) break;
  }
  await kv.set('lastSync', new Date().toISOString());
  return added;
}
