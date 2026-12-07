// Cloudflare Worker de Coach Tri : garde les secrets (Strava, Claude) hors de l'application publique,
// partage la connexion Strava et synchronise les données entre vos appareils (PC, iPhone).
//
// Variables à définir dans Cloudflare (Settings → Variables and Secrets) :
//   STRAVA_CLIENT_ID      (texte)   identifiant de l'appli Strava
//   STRAVA_CLIENT_SECRET  (secret)  secret de l'appli Strava
//   APP_TOKEN             (secret)  code d'accès que vous choisissez ; à recopier dans Réglages de l'app
//   ALLOWED_ORIGIN        (texte)   ex. https://monpseudo.github.io  (ou * pour tester)
//   ANTHROPIC_API_KEY     (secret)  facultatif : active le coach IA
//   CLAUDE_MODEL          (texte)   facultatif : défaut claude-sonnet-5-5
//   GITHUB_TOKEN          (secret)  facultatif : jeton GitHub (dépôt coach-tri, droit « Actions : lecture et écriture »)
//                                   pour relancer la récupération Garmin quand GitHub a sauté son lancement programmé
//   GITHUB_REPO           (texte)   facultatif : ex. Nicobescond/coach-tri
// Déclencheur (Settings → Triggers → Cron Triggers), avec GITHUB_TOKEN : 17 4-13 * * *
// Liaison (Settings → Bindings) :
//   DATA                  (KV namespace) facultatif : synchro entre appareils, connexion Strava partagée,
//                         clé Garmin et données de récupération (sommeil, VFC…) envoyées par garmin/garmin_sync.py

const STRAVA = 'https://www.strava.com';
const ANTHROPIC = 'https://api.anthropic.com/v1/messages';
const SYNC_KEYS = ['profile', 'goals', 'comments', 'reviews', 'overrides', 'wellness', 'garminMetrics', 'chat', 'weekPlans'];
const DICT_KEYS = new Set(['comments', 'reviews', 'wellness']); // fusion entrée par entrée

function cors(env, req) {
  const allowed = env.ALLOWED_ORIGIN || '*';
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': allowed === '*' ? '*' : (origin === allowed || origin.startsWith('http://localhost') ? origin : allowed),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-App-Token, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
}

// ---------- Strava ----------

async function stravaToken(env, params) {
  const res = await fetch(`${STRAVA}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET, ...params }),
  });
  return { status: res.status, data: await res.json() };
}

async function storedTokens(env) { return env.DATA ? env.DATA.get('strava', 'json') : null; }

async function storeTokens(env, tok, prevAthlete) {
  if (!env.DATA || !tok?.refresh_token) return;
  const a = tok.athlete;
  await env.DATA.put('strava', JSON.stringify({
    access_token: tok.access_token, refresh_token: tok.refresh_token, expires_at: tok.expires_at,
    athlete: a ? { id: a.id, firstname: a.firstname, lastname: a.lastname } : prevAthlete || null,
  }));
}

/** Jeton d'accès valide tiré de la connexion partagée (rafraîchi si besoin), ou null. */
async function sharedAccess(env) {
  const t = await storedTokens(env);
  if (!t) return null;
  if (t.expires_at * 1000 > Date.now() + 120000) return t.access_token;
  const r = await stravaToken(env, { refresh_token: t.refresh_token, grant_type: 'refresh_token' });
  if (r.status !== 200) return null;
  await storeTokens(env, r.data, t.athlete);
  return r.data.access_token;
}

// ---------- Synchro des données ----------

function mergeItem(key, a, b) {
  if (!a) return b;
  if (!b) return a;
  const [older, newer] = (a.at || 0) <= (b.at || 0) ? [a, b] : [b, a];
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (DICT_KEYS.has(key) && isObj(older.value) && isObj(newer.value)) {
    return { value: { ...older.value, ...newer.value }, at: newer.at };
  }
  return newer;
}

async function syncData(env, body) {
  const stored = (await env.DATA.get('data', 'json')) || {};
  const incoming = body?.items || {};
  let changed = false;
  for (const key of SYNC_KEYS) {
    if (!incoming[key]) continue;
    const merged = mergeItem(key, stored[key], incoming[key]);
    if (JSON.stringify(merged) !== JSON.stringify(stored[key])) { stored[key] = merged; changed = true; }
  }
  if (changed) await env.DATA.put('data', JSON.stringify(stored));
  return stored;
}

// ---------- Coach IA ----------

async function coach(env, body) {
  if (!env.ANTHROPIC_API_KEY) return { status: 501, data: { error: 'Coach IA non configuré (ANTHROPIC_API_KEY absente du Worker).' } };
  const payload = {
    model: env.CLAUDE_MODEL || 'claude-sonnet-5-5',
    max_tokens: 4000,
    system: String(body.system || '').slice(0, 8000),
    // Conversation avec le coach : jusqu'à 24 messages, chacun limité en taille.
    messages: (body.messages || []).slice(-24).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: typeof m.content === 'string' ? m.content.slice(0, 30000) : m.content,
    })),
    output_config: { effort: ['low', 'medium', 'high'].includes(body.effort) ? body.effort : 'medium' },
  };
  if (body.schema) payload.output_config.format = { type: 'json_schema', schema: body.schema };

  const call = (withFallback) => fetch(ANTHROPIC, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2026-10-21',
      ...(withFallback ? { 'anthropic-beta': 'server-side-fallback-2026-07-01' } : {}),
    },
    body: JSON.stringify(withFallback ? { ...payload, fallbacks: 'default' } : payload),
  });

  let res = await call(true);
  if (res.status === 400) res = await call(false); // option de repli non acceptée : on réessaie sans
  const data = await res.json();
  if (!res.ok) return { status: res.status, data: { error: data?.error?.message || 'Erreur du coach IA' } };
  return { status: 200, data };
}

// ---------- Relance de la récupération Garmin (GitHub Actions) ----------

const GARMIN_WORKFLOW = 'garmin.yml';

/** Date du jour à Paris (AAAA-MM-JJ). */
function parisToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * Lance la récupération Garmin sur GitHub si la nuit du jour manque et qu'aucune relance n'a eu lieu récemment.
 * Retourne { dispatched, reason }.
 */
async function garminRefresh(env, { minGapMin = 40, force = false } = {}) {
  if (!env.DATA) return { dispatched: false, reason: 'kv' };
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return { dispatched: false, reason: 'not-configured' };
  if (!(await env.DATA.get('garmin_tokens'))) return { dispatched: false, reason: 'garmin-not-connected' };
  const day = parisToday();
  const stored = (await env.DATA.get('data', 'json')) || {};
  const rec = stored.wellness?.value?.[day];
  if (!force && rec && (Number.isFinite(rec.sleepH) || Number.isFinite(rec.hrv))) return { dispatched: false, reason: 'up-to-date' };
  const last = await env.DATA.get('garmin_dispatch', 'json');
  if (last?.at && Date.now() - Date.parse(last.at) < minGapMin * 60000) return { dispatched: false, reason: 'recent', last: last.at };
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${GARMIN_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'coach-tri-worker', 'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs: { days: '3' } }),
  });
  if (res.status !== 204) {
    const detail = (await res.text()).slice(0, 200);
    await env.DATA.put('garmin_dispatch', JSON.stringify({ at: new Date().toISOString(), ok: false, status: res.status, detail }));
    return { dispatched: false, reason: 'github-error', status: res.status, detail };
  }
  await env.DATA.put('garmin_dispatch', JSON.stringify({ at: new Date().toISOString(), ok: true }));
  return { dispatched: true, reason: 'missing-today' };
}

// ---------- Routes ----------

export default {
  async fetch(req, env) {
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (!env.APP_TOKEN || req.headers.get('X-App-Token') !== env.APP_TOKEN) {
      return json({ error: 'Code d’accès invalide (Réglages → code d’accès).' }, 401, h);
    }
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === '/') return json({ ok: true, coach: !!env.ANTHROPIC_API_KEY, sync: !!env.DATA }, 200, h);

      if (p === '/strava/status') {
        const t = await storedTokens(env);
        return json({ shared: !!env.DATA, connected: !!t, athlete: t?.athlete || null, client_id: env.STRAVA_CLIENT_ID || null }, 200, h);
      }
      if (p === '/strava/token' && req.method === 'POST') {
        const { code } = await req.json();
        const r = await stravaToken(env, { code, grant_type: 'authorization_code' });
        if (r.status === 200) await storeTokens(env, r.data);
        return json(r.data, r.status, h);
      }
      if ((p === '/strava/refresh' || p === '/strava/adopt') && req.method === 'POST') {
        const { refresh_token } = await req.json();
        const prev = await storedTokens(env);
        const r = await stravaToken(env, { refresh_token, grant_type: 'refresh_token' });
        if (r.status === 200) await storeTokens(env, r.data, prev?.athlete);
        return json(r.data, r.status, h);
      }
      if (p === '/strava/logout' && req.method === 'POST') {
        if (env.DATA) await env.DATA.delete('strava');
        return json({ ok: true }, 200, h);
      }
      if (p.startsWith('/strava/api/') && req.method === 'GET') {
        const path = p.slice('/strava/api/'.length);
        if (!/^[a-z_/0-9]+$/i.test(path)) return json({ error: 'Chemin invalide' }, 400, h);
        let auth = req.headers.get('Authorization');
        if (!auth) {
          const tok = await sharedAccess(env);
          if (!tok) return json({ error: 'Strava non connecté.' }, 401, h);
          auth = `Bearer ${tok}`;
        }
        const res = await fetch(`${STRAVA}/api/v3/${path}${url.search}`, { headers: { Authorization: auth } });
        return new Response(res.body, { status: res.status, headers: { ...h, 'Content-Type': 'application/json' } });
      }

      if (p === '/sync' && req.method === 'POST') {
        if (!env.DATA) return json({ error: 'Synchro non configurée (liaison KV « DATA » absente du Worker).' }, 501, h);
        return json({ items: await syncData(env, await req.json()) }, 200, h);
      }

      // ---------- Garmin (via garmin/garmin_sync.py) ----------
      if (p.startsWith('/garmin/') || p === '/wellness') {
        if (!env.DATA) return json({ error: 'Liaison KV « DATA » absente du Worker.' }, 501, h);
      }
      if (p === '/garmin/tokens' && req.method === 'GET') {
        return json({ tokens: await env.DATA.get('garmin_tokens') }, 200, h);
      }
      if (p === '/garmin/tokens' && req.method === 'POST') {
        const { tokens } = await req.json();
        if (typeof tokens !== 'string' || tokens.length > 20000) return json({ error: 'Jetons invalides' }, 400, h);
        await env.DATA.put('garmin_tokens', tokens);
        return json({ ok: true }, 200, h);
      }
      if (p === '/garmin/status') {
        return json({
          connected: !!(await env.DATA.get('garmin_tokens')), last: await env.DATA.get('garmin_last', 'json'),
          autoRefresh: !!(env.GITHUB_TOKEN && env.GITHUB_REPO), lastDispatch: await env.DATA.get('garmin_dispatch', 'json'),
        }, 200, h);
      }
      if (p === '/garmin/refresh' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        return json(await garminRefresh(env, body?.force ? { minGapMin: 5, force: true } : { minGapMin: 30 }), 200, h);
      }
      if (p === '/garmin/logout' && req.method === 'POST') {
        await env.DATA.delete('garmin_tokens');
        return json({ ok: true }, 200, h);
      }
      if (p === '/wellness' && req.method === 'POST') {
        const lastBody = await req.json();
        const { days, metrics } = lastBody;
        const clean = {};
        for (const [d, rec] of Object.entries(days || {})) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(d) && rec && typeof rec === 'object') clean[d] = rec;
        }
        const items = { wellness: { value: clean, at: Date.now() } };
        if (metrics && typeof metrics === 'object' && Object.keys(metrics).length) items.garminMetrics = { value: metrics, at: Date.now() };
        await syncData(env, { items });
        const { report } = lastBody;
        const errors = {};
        for (const [k, v] of Object.entries(report?.errors || {}).slice(0, 20)) {
          errors[String(k).slice(0, 40)] = { count: Number(v?.count) || 0, error: String(v?.error || '').slice(0, 80) };
        }
        await env.DATA.put('garmin_last', JSON.stringify({
          at: new Date().toISOString(), days: Object.keys(clean).length,
          dates: Array.isArray(report?.dates) ? report.dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-10) : undefined,
          today: report ? !!report.today : undefined, errors,
        }));
        return json({ ok: true, days: Object.keys(clean).length }, 200, h);
      }

      if (p === '/coach' && req.method === 'POST') {
        const r = await coach(env, await req.json());
        return json(r.data, r.status, h);
      }
      return json({ error: 'Introuvable' }, 404, h);
    } catch (e) {
      return json({ error: String(e.message || e) }, 500, h);
    }
  },

  // Déclencheur programmé Cloudflare (fiable, contrairement aux lancements programmés de GitHub).
  async scheduled(event, env, ctx) {
    ctx.waitUntil(garminRefresh(env).catch((e) => console.warn('Relance Garmin :', e.message)));
  },
};
