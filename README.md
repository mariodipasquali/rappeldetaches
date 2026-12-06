# Rappel de tâches

Application de gestion de tâches et de rappels, inspirée de Google Tasks, à auto-héberger sur un VPS (Infomaniak VPS Lite ou équivalent).

![Node.js](https://img.shields.io/badge/Node.js-20-green) ![License](https://img.shields.io/badge/license-MIT-blue)

## Fonctionnalités

- Plusieurs listes de tâches (créer, renommer, supprimer), avec compteur de tâches actives en permanence
- Tâches avec **date d'échéance**, **heure de rappel**, **notes**, **sous-tâches** et **rappels récurrents** (chaque année pour les anniversaires, chaque mois, chaque semaine — le 29 février est automatiquement borné au 28 les années non bissextiles)
- **Notifications push** au moment du rappel, sur tous vos appareils (voir ci-dessous)
- **Mode clair ou sombre** (bouton 🌙, choix mémorisé par appareil, suit le réglage du système par défaut)
- Marquage terminé / à faire, tri par échéance, tâches en retard mises en évidence
- Interface web responsive en français, installable comme **PWA** sur mobile (écran d'accueil, mode hors-ligne de base)
- Protection par **mot de passe** optionnelle
- Données stockées en SQLite, un seul conteneur, très léger (adapté à un VPS Lite)

## Notifications push

L'application utilise le standard **Web Push** : le serveur détecte les rappels arrivant à échéance (vérification toutes les 30 secondes) et envoie une notification via les serveurs d'Apple et de Google. Le navigateur n'a pas besoin d'être ouvert.

Pour activer les notifications sur un appareil :

1. Ouvrez l'application sur `https://votre-domaine` (le HTTPS est obligatoire pour le Web Push — c'est déjà le cas avec Caddy)
2. Touchez l'icône 🔔 en haut de la liste et autorisez les notifications
3. Renseignez le champ « Rappel » (date + heure) d'une tâche

Spécificités par plateforme :

| Plateforme | Conditions |
|---|---|
| iPhone / iPad | iOS 16.4 ou plus récent, app **ajoutée à l'écran d'accueil** (Safari → Partager → « Sur l'écran d'accueil ») |
| Android (Chrome, Edge…) | Directement dans le navigateur, installation recommandée |
| Ordinateur (Chrome, Edge, Firefox…) | Directement dans le navigateur |

Les clés VAPID sont générées automatiquement au premier démarrage et conservées dans le volume de données (`vapid.json`), afin que les abonnements restent valides après un redémarrage ou une mise à jour. Les abonnements d'appareils devenus invalides sont nettoyés automatiquement.

## Déploiement recommandé sur un VPS avec nginx déjà en place

Cas d'un serveur hébergeant déjà des applications derrière nginx (par ex. « Compte bancaire » sur le port 443 et « Mots de passe » sur le port 8443) : l'application tourne en service systemd local (port 3010, jamais exposé) et nginx la sert en HTTPS sur le port 443 existant, distinguee par le nom de domaine DuckDNS (SNI). **Aucun nouveau port à ouvrir, aucun conflit.**

Prérequis : un sous-domaine DuckDNS dédié (DuckDNS permet d'en créer plusieurs gratuitement, jusqu'à 5 par compte) pointant vers l'IP du VPS.

```bash
git clone https://github.com/mariodipasquali/rappeldetaches.git
cd rappeldetaches
cp -r rappel-taches /tmp/rappel-taches   # ou clonez directement le dépôt sur le VPS
sudo bash /tmp/rappel-taches/deploy/install.sh
```

Le script demande le sous-domaine DuckDNS et le mot de passe d'accès, installe Node.js 20 si besoin, crée le service systemd, et obtient un **certificat Let's Encrypt via le challenge DNS de DuckDNS** (aucun port supplémentaire nécessaire) avec renouvellement automatique quotidien. Ce certificat de confiance est indispensable pour les notifications push sur iPhone.

Mise à jour après un `git pull` : relancez simplement `sudo bash deploy/install.sh` — le script est idempotent (il recopie le code, met à jour les dépendances, conserve les données et le certificat existants, et redémarre le service).

> **Important :** n'utilisez pas `docker-compose up` sur ce serveur : sa configuration lie les ports 80 et 443, déjà occupés par nginx. L'option Docker ci-dessous reste utile sur un serveur vierge.

## Déploiement alternatif : Docker + Caddy (serveur vierge)

### 1. Prérequis

Sur le VPS, installez Docker et le plugin compose :

```bash
curl -fsSL https://get.docker.com | sh
```

Faites pointer un enregistrement DNS de type `A` vers l'adresse IP de votre VPS (par ex. `taches.mondomaine.ch`). Les ports 80 et 443 doivent être ouverts (pare-feu Infomaniak / `ufw`).

### 2. Récupérer et lancer l'application

```bash
git clone <URL_DU_DEPOT> rappel-taches
cd rappel-taches
cp .env.example .env
nano .env   # renseignez DOMAIN et APP_PASSWORD
docker compose up -d --build
```

Caddy obtient et renouvelle automatiquement le certificat HTTPS de Let's Encrypt. L'application est disponible sur `https://votre-domaine`.

### 3. Mises à jour

```bash
cd rappel-taches
git pull
docker compose up -d --build
```

Les données sont conservées dans le volume Docker `app-data` (base SQLite). Pour une sauvegarde :

```bash
docker run --rm -v rappel-taches_app-data:/data -v $(pwd):/backup alpine \
  cp /data/tasks.db /backup/tasks-$(date +%F).db
```

## Déploiement sans domaine (accès par IP ou port)

Laissez `DOMAIN=localhost` dans `.env` : Caddy servira l'application en HTTP sur le port 80. Vous pouvez ensuite l'exposer via un port spécifique en modifiant `ports:` dans `docker-compose.yml` (par ex. `"8080:80"`).

## Développement local

```bash
npm install
npm start            # http://localhost:3000
```

Variables d'environnement :

| Variable       | Défaut           | Rôle                                        |
|----------------|------------------|---------------------------------------------|
| `PORT`         | `3000`           | Port d'écoute du serveur                     |
| `DATA_DIR`     | `./data`         | Dossier de la base SQLite                    |
| `APP_PASSWORD` | *(vide)*         | Mot de passe d'accès (vide = pas de verrou)  |

## Structure

```
├── server.js            # API REST (Express), Web Push, planificateur des rappels
├── db.js                # Base SQLite (better-sqlite3)
├── public/              # Front-end (HTML/CSS/JS vanilla, PWA)
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   ├── manifest.webmanifest
│   ├── sw.js            # Cache hors-ligne + réception des notifications push
│   └── icon.svg
├── Dockerfile
├── docker-compose.yml   # App + Caddy (HTTPS automatique)
└── Caddyfile
```

## API

| Méthode | Route                       | Description                     |
|---------|-----------------------------|---------------------------------|
| GET     | `/api/lists`                | Lister les listes               |
| POST    | `/api/lists`                | Créer une liste                 |
| PATCH   | `/api/lists/:id`            | Renommer une liste              |
| DELETE  | `/api/lists/:id`            | Supprimer une liste             |
| GET     | `/api/lists/:id/tasks`      | Tâches d'une liste              |
| POST    | `/api/tasks`                | Créer une tâche (ou sous-tâche) |
| PATCH   | `/api/tasks/:id`            | Modifier une tâche              |
| POST    | `/api/tasks/:id/toggle`     | Basculer terminé / à faire      |
| DELETE  | `/api/tasks/:id`            | Supprimer une tâche             |
| GET     | `/api/push/vapid-public`    | Clé publique VAPID              |
| POST    | `/api/push/subscribe`       | Enregistrer un appareil         |
| POST    | `/api/push/unsubscribe`     | Retirer un appareil             |

## Licence

MIT
