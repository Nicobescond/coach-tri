# Coach Tri

Application web personnelle d'entraînement (iPhone et PC) :

- récupère vos activités **Strava** (et donc **Garmin**, via la synchro Garmin Connect → Strava) ;
- construit un **plan jusqu'à vos objectifs 2027** (périodisation à rebours depuis la course A) ;
- **adapte** le plan selon votre forme réelle (fatigue, séances manquées) ;
- un **coach IA** (Claude) commente vos séances et fait un bilan chaque semaine.

Les données restent dans le navigateur de l'appareil. Le dépôt GitHub ne contient aucune donnée personnelle ni aucun secret.

## Ce qu'il y a dans le dossier

| Fichier | Rôle |
|---|---|
| `index.html`, `css/`, `js/` | L'application (HTML/JS pur, aucun outil à installer) |
| `js/plan.js` | Plan d'entraînement : phases, semaines types, adaptation |
| `js/load.js` | Charge : TSS, forme (CTL), fatigue (ATL), fraîcheur (TSB) |
| `worker/worker.js` | Petit serveur Cloudflare : secrets Strava et Claude, connexion Strava partagée, synchro |
| `js/sync.js` | Synchro PC ↔ iPhone via le Worker |
| `tests/` | Tests du moteur et du Worker, page de démonstration |

## Installation (environ 30 minutes, une seule fois)

### 1. Garmin → Strava
Dans l'application Garmin Connect : **Plus → Paramètres → Applications connectées → Strava → Connecter**.
Chaque activité de la montre arrivera dans Strava automatiquement.

### 2. Mettre l'application en ligne (GitHub Pages)
1. Créez un compte sur github.com, puis un dépôt **public** nommé `coach-tri`.
2. Envoyez le contenu de ce dossier dans le dépôt (bouton « uploading an existing file » ou `git push`).
3. Dans le dépôt : **Settings → Pages → Source : Deploy from a branch → main / (root)** → Save.
4. Après une minute, l'application est disponible à `https://VOTRE-PSEUDO.github.io/coach-tri/`.

### 3. Créer l'application Strava
1. Allez sur https://www.strava.com/settings/api et créez une application.
   - *Website* : `https://VOTRE-PSEUDO.github.io/coach-tri/`
   - *Authorization Callback Domain* : `VOTRE-PSEUDO.github.io`
2. Notez le **Client ID** et le **Client Secret**.

### 4. Créer le Worker Cloudflare (gratuit)
1. Créez un compte sur dash.cloudflare.com.
2. **Workers & Pages → Create → Create Worker**, nommez-le `coach-tri`, puis **Deploy**.
3. **Edit code** : remplacez tout le contenu par celui de `worker/worker.js`, puis **Deploy**.
4. **Settings → Variables and Secrets**, ajoutez :

| Nom | Type | Valeur |
|---|---|---|
| `STRAVA_CLIENT_ID` | Text | le Client ID Strava |
| `STRAVA_CLIENT_SECRET` | Secret | le Client Secret Strava |
| `APP_TOKEN` | Secret | un code que vous inventez (long, ex. 30 caractères) |
| `ALLOWED_ORIGIN` | Text | `https://VOTRE-PSEUDO.github.io` |
| `ANTHROPIC_API_KEY` | Secret | *facultatif* : clé API Claude (console.anthropic.com) pour le coach IA |

5. Notez l'adresse du Worker, du type `https://coach-tri.VOTRE-COMPTE.workers.dev`, et reportez-la dans `js/config.js`.

### 4 bis. Synchro entre appareils (PC ↔ iPhone)
1. Cloudflare : **Storage & Databases → Workers KV → Create instance**, nom `coach-tri-data`.
2. Worker `coach-tri` → **Settings → Bindings → Add binding → KV namespace** :
   *Variable name* `DATA`, *KV namespace* `coach-tri-data` → **Deploy**.

Effets : objectifs, repères, commentaires du coach, bilans et ajustements sont partagés entre vos appareils
(la modification la plus récente l'emporte), et la connexion Strava est gardée par le Worker :
un nouvel appareil n'a besoin que du **code d'accès**.

### 4 ter. Garmin : sommeil, VFC, FC au repos, Body Battery (facultatif)
Garmin n'ouvre pas ces données aux particuliers : on utilise la bibliothèque non officielle `garminconnect`.
1. Mettez à jour le code du Worker (`worker/worker.js`) : il range la clé Garmin et reçoit les données (liaison KV `DATA` nécessaire).
2. Sur le PC, double-cliquez sur `garmin/Connexion Garmin.cmd` : code d'accès Coach Tri, email et mot de passe Garmin,
   code reçu par mail/SMS. Le mot de passe n'est enregistré nulle part ; seule la clé de connexion est confiée au Worker.
   Les 21 derniers jours sont envoyés immédiatement.
3. GitHub → dépôt → **Settings → Secrets and variables → Actions → New repository secret** : `APP_TOKEN` = votre code d'accès.
4. GitHub → **Actions → Garmin vers Coach Tri → Run workflow** pour tester. Ensuite la récupération tourne seule chaque matin.
5. **Relance fiable (recommandé)** : GitHub saute souvent ses lancements programmés. Le Worker peut relancer lui-même
   la récupération tant que la nuit du jour manque :
   - GitHub → photo de profil → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token** :
     dépôt `coach-tri` uniquement, permission **Actions : Read and write**, expiration au choix (à renouveler à l'échéance).
   - Cloudflare → Worker `coach-tri` → **Settings → Variables and Secrets** : `GITHUB_TOKEN` (Secret) = ce jeton,
     `GITHUB_REPO` (Texte) = `votre-compte/coach-tri`.
   - **Settings → Trigger events → Add → Cron Triggers** : `17 4-13 * * *` (toutes les heures de 5 h 17 à 14 h 17 en hiver).
   - L'application demande aussi la relance à l'ouverture si la nuit manque ; Réglages → Garmin → **Récupérer maintenant** la force.

L'app affiche un cadre **Récupération**, allège la séance intense du jour si VFC, FC au repos ou sommeil sont mauvais,
et transmet ces données au coach IA. Si la récupération s'arrête (changement côté Garmin, clé expirée), relancez l'étape 2.
GitHub suspend les tâches planifiées d'un dépôt sans modification depuis 60 jours : il suffit alors de la réactiver dans l'onglet Actions.

### 5. Premier lancement
1. Ouvrez l'application → **Réglages** : code d'accès (`APP_TOKEN`) → **Enregistrer**, puis **Tester**
   (l'adresse du Worker est préremplie, le Client ID Strava est fourni par le Worker).
2. **Connecter Strava** → autorisez l'accès aux activités. L'historique des 13 derniers mois est importé.
3. **Objectifs** : ajoutez vos courses 2027 (une en priorité **A**) et vos repères (FTP, allure seuil, CSS, FC max, heures par semaine).
4. Sur iPhone : ouvrez l'adresse dans **Safari → Partager → Sur l'écran d'accueil**.

> Sur un deuxième appareil (iPhone), avec la synchro (4 bis) : installez l'app, saisissez le code d'accès, c'est tout.
> Strava, objectifs et repères sont récupérés automatiquement. Sans la synchro : Réglages → Exporter / Importer.

## Utilisation au quotidien

- **Aujourd'hui** : la séance du jour avec ses consignes (watts, allures, FC), votre forme, demain, la dernière activité et son commentaire.
- **Semaine** : prévu vs réalisé jour par jour ; **Faire le bilan** demande au coach une analyse et des ajustements, que vous appliquez ou non.
- **Objectifs** : vos courses, vos repères et la vue d'ensemble du plan jusqu'à la course.
- **Analyse** : courbes de forme sur 12 mois, volume par semaine, meilleures références.

La synchronisation Strava se fait à l'ouverture de l'application (si la dernière date de plus de 30 minutes) ou avec le bouton.

## Comment le plan s'adapte

- **Phases** à rebours depuis la course A : Foncier → Développement → Spécifique → Affûtage → Course, avec une semaine allégée toutes les 4 semaines.
- **Volume** : vos heures disponibles × coefficient de la phase, plafonné pour cette semaine et la suivante selon votre forme réelle (pas de saut de charge brutal). Si vous avez fait moins de 60 % de la semaine passée, la suivante est réduite.
- **Fatigue** : fraîcheur (TSB) inférieure à −30 → les séances intenses du jour et du lendemain sont allégées ; inférieure à −45 → repos.
- **Séance clé manquée** : pas de rattrapage, le plan continue (signalé sur l'écran Aujourd'hui).
- **Courses B/C** : placées dans le plan, avec un rappel la veille et une récupération le lendemain.
- **Coach IA** : propose des ajustements (repos, alléger, remplacer) que vous validez un par un ; « Rétablir le plan » les annule.

## Tester sur le PC

```
cd coach-tri
python -m http.server 8000
```
Ouvrez http://localhost:8000/. La [démo interactive](http://localhost:8000/?demo=1) utilise des données fictives en mémoire et repart de l'exemple à chaque rechargement.

Tests automatiques (Node.js) :
```
node tests/run.mjs      # moteur : charge, phases, plan, adaptation
node tests/worker.mjs   # Worker avec Strava et Claude simulés
```

## Mettre à jour l'application
Modifiez les fichiers, augmentez `VERSION` dans `sw.js`, puis envoyez sur GitHub. L'iPhone récupère la nouvelle version à l'ouverture suivante.

## Limites connues
- Les données de bien-être Garmin (sommeil, VFC, Body Battery) ne passent pas par Strava : elles ne sont pas encore utilisées.
- Sans la liaison KV `DATA`, les données restent par appareil (Exporter / Importer).
- Synchro : si le même élément est modifié sur deux appareils à la fois, la dernière modification l'emporte.
- Coût du coach IA : de l'ordre d'un centime par commentaire, quelques centimes par bilan hebdomadaire.
