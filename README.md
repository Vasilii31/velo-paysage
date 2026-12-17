# Vélo Paysage – prototype

Application web (PWA) pour vélo d'appartement : un paysage Street View défile au rythme du pédalage, et l'écran conseille le niveau de résistance selon la pente du parcours.

Spec : « Spec prototype – Application vélo d'appartement » (document du projet).

App en ligne (accès réservé par Cloudflare Access) : https://velo-paysage.franco-olivier.workers.dev

## Tester sur ordinateur

```bash
npm install
cp .env.example .env.local      # puis coller la clé Google dans VITE_GOOGLE_MAPS_KEY
npm run dev                     # ouvre http://localhost:5173
```

Sans capteur : Réglages → Mode simulation → Activé. Pendant la séance, la cadence se règle avec le curseur ou les flèches ↑ ↓ du clavier.

Commandes utiles : `npm test` (tests de la logique), `npm run check` (vérification des types), `npm run build` (version de production dans `dist/`).

## Mise en place (une seule fois)

### 1. Google Maps Platform

1. Sur [console.cloud.google.com](https://console.cloud.google.com), créer un projet « velo-paysage » et activer la facturation (carte bancaire).
2. Activer deux APIs : **Maps JavaScript API** et **Street View Static API** (cette dernière sert aux métadonnées gratuites).
3. Identifiants → Créer une clé d'API, puis la restreindre :
   - Restriction d'application : *Sites web*, avec `http://localhost:5173/*` et l'adresse Cloudflare de l'app (`https://velo-paysage.<compte>.workers.dev/*`).
   - Restriction d'API : seulement les deux APIs ci-dessus.
4. Plafond de 10 € par mois :
   - Facturation → Budgets et alertes : budget de 10 €, alertes à 50 % et 100 %.
   - APIs et services → Maps JavaScript API → Quotas : limiter « Dynamic Street View » par jour (par exemple 300 chargements/jour, largement assez).
   - Street View Static API → Quotas : limiter les requêtes d'images par jour (par exemple 1 000/jour). Les métadonnées ne sont pas facturées.

### 2. GitHub

Dépôt privé `velo-paysage` sur le compte d'Olivier ; y pousser ce dossier.

### 3. Cloudflare Workers

1. Sur [dash.cloudflare.com](https://dash.cloudflare.com) → Workers & Pages → Créer → importer le dépôt GitHub `velo-paysage`.
2. Commande de build : `npm run build` ; commande de déploiement : `npx wrangler deploy` (la configuration est dans `wrangler.jsonc`).
3. Settings → Build → Variables and secrets : ajouter `VITE_GOOGLE_MAPS_KEY` = la clé Google (variable de **build**, lue au moment de la compilation).
4. Chaque push sur `main` redéploie l'app, à l'adresse `https://velo-paysage.<compte>.workers.dev`.

### 4. Cloudflare Access (accès réservé)

1. Zero Trust (offre gratuite) → Access → Applications → Ajouter → *Self-hosted*.
2. Domaine : l'adresse `*.workers.dev` du projet (ou l'onglet Access du Worker).
3. Politique « Autoriser » : les deux adresses e-mail (Olivier et sa mère), méthode de connexion *One-time PIN*.
4. Durée de session : 1 mois.

### 5. Installer sur la tablette ou le téléphone (Android, Chrome)

Ouvrir l'adresse, se connecter avec le code reçu par e-mail, puis menu ⋮ → *Ajouter à l'écran d'accueil*.

## Préparer les parcours

Sur l'accueil, « Préparer ce parcours » calcule la trace vélo (serveur OSRM de la communauté OpenStreetMap), les altitudes (Open-Meteo) et les panoramas Street View (métadonnées Google, gratuites). Le résultat est gardé sur l'appareil.

Pour livrer un parcours avec l'app (et éviter de le préparer sur chaque appareil) : « Télécharger le fichier », puis placer le fichier dans `public/parcours/` et pousser.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `src/lib/geo.ts` | Distances, caps, rééchantillonnage, lissage, pentes |
| `src/lib/effort.ts` | Niveau conseillé, vitesse virtuelle, annonces |
| `src/lib/cadence.ts` | Capteur Bluetooth CSC, simulation, interface commune (futur FTMS) |
| `src/lib/preparation.ts` | Préparation d'un parcours |
| `src/lib/parcours.ts` | Format d'un parcours et lecture |
| `src/lib/reglages.ts` | Réglages et sauvegarde locale |
| `src/data/catalogue.ts` | Les 3 parcours du prototype |
| `src/ecrans/*.svelte` | Accueil, séance, réglages |

## Versions

Le numéro de version est celui de `package.json`. Chaque version testée a son document de retours, qui sert à préparer la spec suivante.

- **0.1** : prototype (parcours préparés, Street View, capteur de cadence, niveau conseillé). Retours : « Vélo Paysage – Retours de la version 0.1 » (Claude Docs).
- **0.2** : recherche de cols (OpenStreetMap) et tracé de balades sur une carte, nouvel accueil avec photos, relief corrigé, photos Google uniquement, niveaux progressifs, transition sans flou, mini-carte, calibrage de l'effort (16 niveaux). Spec : « Vélo Paysage – Spec de la version 0.2 » (Claude Docs).

- **0.3** : performances (sorties enregistrées, Mes sorties, fiche de parcours, records), sauvegarde et restauration, zoom et fondu réglables, déplacement libre en simulation, serveurs de secours pour la recherche des villages. Spec : « Vélo Paysage – Spec de la version 0.3 » (Claude Docs).

- **0.4** : accueil en carte avec menu, bibliothèque mondiale de cols construite à partir d'OpenStreetMap (versants, difficulté FIETS), sortie composée selon une distance voulue (villages de départ, aller-retour, boucles par un autre versant), favoris et cols déjà faits, photos préchargées selon la vitesse et affichées seulement nettes, performances fictives en simulation. Spec : « Spec 0.4 » (Claude Docs).
- **0.5** : changements de niveau annoncés en une fois (paliers de plusieurs niveaux, 10 s minimum entre deux changements), zoom des photos plus fluide, repères de progression (1/4, moitié, 3/4, sommet) et compte à rebours avant l'arrivée, course contre son record avec un fantôme, icônes de cycliste sur le profil et la mini-carte, noms des cols sur la carte en zoomant, croix pour fermer le menu, retour par une autre route, préparation plus rapide (profils des cols et cache d'altitudes). Spec : « Spec 0.5 – Vélo Paysage » (Claude Docs).
- **0.6** : nouvelle création de sortie autour d'un col : villages préchargés dans la bibliothèque avec les km de la sortie, fiche du village avec les choix possibles (aller-retour par un versant, montée par un versant et descente par un autre) et les choix impossibles grisés avec leur raison, bouton « Faire cette montée », curseur dès 10 km. Bibliothèque : villages des pays voisins pour les cols frontaliers, versants complétés (recensement, plus de départs essayés), versants nommés d'après leur plus grande localité. Retirés : recherche de villages en direct, retour par une autre route, case « Aller-retour ». Spec : « Spec 0.6 – Vélo Paysage » (Claude Docs).
- **0.7** : carte allégée sur téléphone (seuls les cols de la zone affichée, noms quand il en reste 15 au plus, anneau bleu sur les cols qui ont un parcours), création de sortie en 4 étapes (col, versant, versant de descente, résumé), génération depuis les versants de la bibliothèque (photos seules, écran d'attente avec temps restant et Annuler), séance compacte sur téléphone avec valeurs, profil et carte repliables et outils de test dans un menu, zoom des photos animé à chaque image, tuiles de bibliothèque allégées (tracés complets à part, départs non livrés), parcours livrés avec l'app (workflow « Parcours livrés »). Retirés : curseur de distance, villages de départ, « Autre village ». Spec : « Spec 0.7 – Vélo Paysage » (Claude Docs).

### Bibliothèque de cols

Construite hors de l'app par `outils/bibliotheque/construire.ts`, lancé depuis l'onglet Actions (workflow « Bibliothèque de cols », pays au choix, ou EUROPE, MONDE). Sources : OpenStreetMap (cols sur une route goudronnée, lieux habités), OSRM (itinéraires), relief Copernicus GLO-30 (© DLR e.V. 2010-2014 et © Airbus Defence and Space GmbH 2014-2018, fourni dans le cadre de COPERNICUS par l'Union européenne et l'ESA), métadonnées Street View si le secret `GOOGLE_MAPS_KEY` est défini dans le dépôt. Les résultats sont dans `outils/bibliotheque/donnees/` (reprise possible) et `public/bibliotheque/` (fichiers lus par l'app). `controle.ts` compare la bibliothèque à une liste de contrôle locale.

Services utilisés par la 0.2, en plus de Google : Nominatim (recherche de lieux), Overpass (villages au pied des cols), OSRM vélo et voiture (itinéraires), Open-Meteo (altitudes). Tous gratuits, sans clé.
