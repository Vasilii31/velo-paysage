# Vélo Paysage – prototype

Application web (PWA) pour vélo d'appartement : un paysage Street View défile au rythme du pédalage, et l'écran conseille le niveau de résistance selon la pente du parcours.

Spec : « Spec prototype – Application vélo d'appartement » (document du projet).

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
   - Restriction d'application : *Sites web*, avec `http://localhost:5173/*` et l'adresse Cloudflare de l'app (`https://<nom>.pages.dev/*`).
   - Restriction d'API : seulement les deux APIs ci-dessus.
4. Plafond de 10 € par mois :
   - Facturation → Budgets et alertes : budget de 10 €, alertes à 50 % et 100 %.
   - APIs et services → Maps JavaScript API → Quotas : limiter « Dynamic Street View » par jour (par exemple 300 chargements/jour, largement assez).
   - Street View Static API → Quotas : limiter les requêtes d'images par jour (par exemple 1 000/jour). Les métadonnées ne sont pas facturées.

### 2. GitHub

Dépôt privé `velo-paysage` sur le compte d'Olivier ; y pousser ce dossier.

### 3. Cloudflare Pages

1. Sur [dash.cloudflare.com](https://dash.cloudflare.com) → Workers & Pages → Créer → Pages → Connecter à Git → choisir le dépôt.
2. Préréglage : *Vite* (commande `npm run build`, dossier `dist`).
3. Variables d'environnement : `VITE_GOOGLE_MAPS_KEY` = la clé Google.
4. Chaque push sur `main` redéploie l'app.

### 4. Cloudflare Access (accès réservé)

1. Zero Trust (offre gratuite) → Access → Applications → Ajouter → *Self-hosted*.
2. Domaine : l'adresse `*.pages.dev` du projet (et ses aperçus).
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
