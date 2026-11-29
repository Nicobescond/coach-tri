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
| `worker/worker.js` | Petit serveur Cloudflare qui garde les secrets Strava et Claude |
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

5. Notez l'adresse du Worker, du type `https://coach-tri.VOTRE-COMPTE.workers.dev`.

### 5. Premier lancement
1. Ouvrez l'application → **Réglages** : adresse du Worker, code d'accès (`APP_TOKEN`), Client ID Strava → **Enregistrer**, puis **Tester**.
2. **Connecter Strava** → autorisez l'accès aux activités. L'historique des 13 derniers mois est importé.
3. **Objectifs** : ajoutez vos courses 2027 (une en priorité **A**) et vos repères (FTP, allure seuil, CSS, FC max, heures par semaine).
4. Sur iPhone : ouvrez l'adresse dans **Safari → Partager → Sur l'écran d'accueil**.

> Sur iPhone, l'application installée sur l'écran d'accueil a sa propre mémoire, séparée de Safari.
> Faites la connexion Strava **depuis l'icône de l'écran d'accueil**. Pour reprendre les données d'un autre appareil :
> Réglages → Exporter, puis Importer sur le nouvel appareil.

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
Ouvrez http://localhost:8000/. Pour voir l'application avec des données fictives : http://localhost:8000/tests/demo.html
(attention : cela remplace les données de ce navigateur).

Tests automatiques (Node.js) :
```
node tests/run.mjs      # moteur : charge, phases, plan, adaptation
node tests/worker.mjs   # Worker avec Strava et Claude simulés
```

## Mettre à jour l'application
Modifiez les fichiers, augmentez `VERSION` dans `sw.js`, puis envoyez sur GitHub. L'iPhone récupère la nouvelle version à l'ouverture suivante.

## Limites connues
- Les données de bien-être Garmin (sommeil, VFC, Body Battery) ne passent pas par Strava : elles ne sont pas encore utilisées.
- Les données sont par appareil : utilisez Exporter / Importer pour passer de l'iPhone au PC.
- Coût du coach IA : de l'ordre d'un centime par commentaire, quelques centimes par bilan hebdomadaire.
