<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { chercherLieu, insererEtape, nomDuLieu, regionDe, type Lieu } from '../lib/recherche';
  import { altitudesDe, calculerTrace, preparerParcours, trousDeCouverture } from '../lib/preparation';
  import { reechantillonner, type LatLng } from '../lib/geo';
  import { CLE_GOOGLE, chargerGoogleMaps, pleinEcran } from '../lib/appareil';
  import { COULEURS_ROUTES, NOMS_ROUTES, typesDeRoutes, type TypeRoute, type TypesDeRoutes } from '../lib/typesRoutes';
  import type { Parcours } from '../lib/parcours';
  import { tempsEstime, dureeTexte } from '../lib/sorties';
  import { app } from '../etat.svelte';
  import { donnees } from '../donnees.svelte';
  import Profil from '../composants/Profil.svelte';
  import Generation from '../composants/Generation.svelte';

  let { onRetour, onRouler }: { onRetour: () => void; onRouler: (p: Parcours) => void } = $props();

  const LONGUEUR_MAX_M = 80_000;
  const PASSAGES_MAX = 12; // départ, arrivée et 10 étapes

  let conteneur: HTMLDivElement;
  let carte: google.maps.Map | null = null;
  let marqueurs: google.maps.Marker[] = [];
  let lignes: google.maps.Polyline[] = [];
  let couverture: google.maps.StreetViewCoverageLayer | null = null;
  let couvertureVisible = $state(true);
  let routes = $state<TypesDeRoutes | null>(null);
  let routesEnCours = $state(false);

  // Génération et résultat (spec 0.8, § 7.2)
  let idBalade = $state<string | null>(null); // gardé quand on modifie puis relance : la balade est remplacée
  let generation = $state<{ fait: number; total: number; debut: number; etape: string } | null>(null);
  let annulation: AbortController | null = null;
  let resultat = $state<Parcours | null>(null);
  let sansPhotoM = $state(0);

  let passages = $state<LatLng[]>([]);
  let trace = $state<LatLng[]>([]);
  let longueur = $state(0);
  let profil = $state<{ d: number; alt: number }[]>([]);
  let denivele = $state<number | null>(null);
  let nom = $state('');
  let nomModifie = false;
  let texte = $state('');
  let lieux = $state<Lieu[] | null>(null);
  let attente = $state<string | null>(null);
  let erreur = $state<string | null>(null);
  let calcul = 0; // numéro du dernier calcul lancé (les réponses en retard sont ignorées)

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

  onMount(async () => {
    try {
      await chargerGoogleMaps();
      carte = new google.maps.Map(conteneur, {
        center: { lat: 46.6, lng: 2.4 },
        zoom: 6,
        mapTypeId: 'terrain',
        disableDefaultUI: true,
        zoomControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false
      });
      carte.addListener('click', (e: google.maps.MapMouseEvent) => {
        if (e.latLng && !resultat && !generation) ajouter({ lat: e.latLng.lat(), lng: e.latLng.lng() });
      });
      // Routes photographiées en bleu, affichées dès l'ouverture (spec 0.8, § 7.1)
      couverture = new google.maps.StreetViewCoverageLayer();
      couverture.setMap(carte);
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    }
  });
  onDestroy(() => {
    annulation?.abort();
    marqueurs.forEach((m) => m.setMap(null));
    effacerLignes();
    couverture?.setMap(null);
  });

  function basculerCouverture() {
    couvertureVisible = !couvertureVisible;
    couverture?.setMap(couvertureVisible ? carte : null);
  }

  function effacerLignes() {
    lignes.forEach((l) => l.setMap(null));
    lignes = [];
  }
  function tracer(path: LatLng[], couleur: string, epaisseur: number, z = 1, pointille = false) {
    lignes.push(
      new google.maps.Polyline({
        path,
        map: carte,
        strokeColor: couleur,
        strokeWeight: epaisseur,
        strokeOpacity: pointille ? 0 : 1,
        zIndex: z,
        clickable: false,
        icons: pointille ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: couleur, scale: epaisseur / 1.4 }, offset: '0', repeat: '12px' }] : undefined
      })
    );
  }
  /** Le tracé, coloré par type de route si OpenStreetMap a répondu, sinon d'une seule couleur. */
  function dessinerTrace() {
    effacerLignes();
    if (!trace.length) return;
    if (routes) {
      for (const t of routes.troncons) tracer(t.points, COULEURS_ROUTES[t.type], 6, 2, t.type === 'chemin');
    } else tracer(trace, '#e8912d', 5, 2);
    if (resultat) {
      const pts = resultat.points;
      for (const tr of trousDeCouverture(resultat)) {
        tracer(pts.filter((p) => p.d >= tr.de && p.d <= tr.a), '#d0473f', 9, 3);
      }
    }
  }
  const ordreRoutes: TypeRoute[] = ['petite', 'grande', 'chemin'];

  function ajouter(p: LatLng) {
    if (attente) return;
    if (passages.length >= PASSAGES_MAX) {
      erreur = '10 étapes au plus.';
      return;
    }
    erreur = null;
    passages = passages.length < 2 ? [...passages, p] : insererEtape(passages, p);
    majCarte();
  }

  function enlever(i: number) {
    passages = passages.filter((_, j) => j !== i);
    majCarte();
  }

  function effacer() {
    passages = [];
    idBalade = null;
    nomModifie = false;
    nom = '';
    majCarte();
  }

  function etiquette(i: number, n: number): string {
    if (i === 0) return 'D';
    if (i === n - 1 && n > 1) return 'A';
    return String(i);
  }

  async function majCarte() {
    marqueurs.forEach((m) => m.setMap(null));
    marqueurs = passages.map((p, i) => {
      const m = new google.maps.Marker({
        position: p,
        map: carte,
        label: { text: etiquette(i, passages.length), color: '#fff', fontWeight: '700' },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 14,
          fillColor: i === 0 ? '#3fa564' : i === passages.length - 1 ? '#d0473f' : '#3a86c8',
          fillOpacity: 1,
          strokeColor: '#fff',
          strokeWeight: 2
        }
      });
      m.addListener('click', () => enlever(i));
      return m;
    });
    effacerLignes();
    routes = null;
    trace = [];
    profil = [];
    denivele = null;
    longueur = 0;
    if (passages.length < 2) return;

    const n = ++calcul;
    try {
      attente = 'Calcul de l’itinéraire…';
      const t = await calculerTrace(passages, 'velo');
      if (n !== calcul) return;
      trace = t;
      dessinerTrace();
      // Types de routes, sans bloquer le reste (spec 0.8, § 7.1)
      routesEnCours = true;
      typesDeRoutes(t)
        .then((r) => {
          if (n !== calcul) return;
          routes = r;
          dessinerTrace();
        })
        .finally(() => {
          if (n === calcul) routesEnCours = false;
        });
      const ech = reechantillonner(t, 400);
      longueur = ech[ech.length - 1]?.d ?? 0;
      if (longueur > LONGUEUR_MAX_M) erreur = `La balade fait ${km(longueur)} km : 80 km au plus.`;
      attente = null;
      if (!nomModifie) {
        const [a, b] = await Promise.all([nomDuLieu(passages[0]), nomDuLieu(passages[passages.length - 1])]);
        if (n === calcul && !nomModifie) nom = a === b ? `Autour de ${a}` : `${a} → ${b}`;
      }
      const alt = await altitudesDe(ech.map((e) => e.p));
      if (n !== calcul) return;
      profil = ech.map((e, i) => ({ d: e.d, alt: alt[i] }));
      let dp = 0;
      for (let i = 1; i < alt.length; i++) dp += Math.max(0, alt[i] - alt[i - 1]);
      denivele = Math.round(dp);
    } catch (e) {
      if (n === calcul) erreur = e instanceof Error ? e.message : String(e);
    } finally {
      if (n === calcul) attente = null;
    }
  }

  async function chercher() {
    erreur = null;
    try {
      lieux = await chercherLieu(texte);
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    }
  }

  function centrer(l: Lieu) {
    carte?.setCenter(l);
    carte?.setZoom(12);
    lieux = null;
  }

  async function preparer() {
    erreur = null;
    idBalade ??= `balade-${Date.now()}`;
    annulation = new AbortController();
    const signal = annulation.signal;
    generation = { fait: 0, total: 1, debut: Date.now(), etape: 'Itinéraire' };
    const pas = $state.snapshot(passages);
    const region = regionDe(pas[0]);
    try {
      const p = await preparerParcours(
        { id: idBalade, nom: nom.trim() || 'Ma balade', type: 'balade', passages: pas },
        CLE_GOOGLE,
        (etape, fait, total) => {
          if (generation) generation = { ...generation, fait, total, etape };
        },
        signal
      );
      await donnees.enregistrerParcours(p, await region);
      resultat = p;
      sansPhotoM = trousDeCouverture(p).reduce((s, t) => s + (t.a - t.de), 0);
      marqueurs.forEach((m) => m.setMap(null));
      dessinerTrace();
    } catch (e) {
      if (!signal.aborted) erreur = e instanceof Error ? e.message : String(e);
    } finally {
      generation = null;
      annulation = null;
    }
  }

  /** Modifier le tracé : retour à l'édition, la balade sera remplacée (même identifiant). */
  function modifier() {
    resultat = null;
    majCarte();
  }

  function rouler() {
    if (!resultat) return;
    if (!app.reglages.simulation && app.etatCapteur !== 'connecte') {
      erreur = 'Connecte d’abord le capteur (sur la carte), ou active le mode simulation dans les réglages.';
      return;
    }
    pleinEcran();
    onRouler(resultat);
  }

  let consigne = $derived(
    passages.length === 0
      ? 'Touche la carte pour poser le départ.'
      : passages.length === 1
        ? 'Touche la carte pour poser l’arrivée.'
        : 'Touche la carte pour ajouter une étape, ou un point pour l’enlever.'
  );
</script>

<main>
  <div class="carte" bind:this={conteneur}></div>

  <div class="haut">
    <button class="bouton secondaire" onclick={onRetour} disabled={!!generation}>Retour</button>
    <form class="recherche" onsubmit={(e) => { e.preventDefault(); chercher(); }}>
      <input bind:value={texte} placeholder="Centrer sur une ville : Menton, Annecy…" aria-label="Ville" autocomplete="off" />
      <button class="bouton" type="submit" disabled={!texte.trim()}>Chercher</button>
    </form>
    {#if lieux}
      <ul class="lieux">
        {#each lieux as l (l.lat + ',' + l.lng)}
          <li><button onclick={() => centrer(l)}><strong>{l.nom}</strong> <span>{l.detail}</span></button></li>
        {:else}
          <li class="vide">Aucun lieu trouvé.</li>
        {/each}
      </ul>
    {/if}
  </div>

  <button class="couverture" class:actif={couvertureVisible} onclick={basculerCouverture}>Routes avec photos</button>

  <div class="panneau">
    {#if generation}
      <Generation fait={generation.fait} total={generation.total} debut={generation.debut} etape={generation.etape} onAnnuler={() => annulation?.abort()} />
    {:else if resultat}
      <p class="consigne">{resultat.nom}</p>
      <p class="chiffres">
        {km(resultat.longueur_m)} km · {resultat.denivele_positif_m} m de montée · environ {dureeTexte(tempsEstime(resultat, app.reglages, 60))}
      </p>
      {#if sansPhotoM >= 100}<p class="sans-photo">{km(sansPhotoM)} km sans photo (en rouge)</p>{:else}<p class="petit">Des photos sur tout le parcours.</p>{/if}
      {#if erreur}<p class="erreur">{erreur}</p>{/if}
      <div class="boutons">
        <button class="bouton secondaire" onclick={onRetour}>Retour</button>
        <button class="bouton secondaire" onclick={modifier}>Modifier le tracé</button>
        <button class="bouton" onclick={rouler}>Rouler</button>
      </div>
    {:else}
      <p class="consigne">{consigne}</p>
      {#if erreur}<p class="erreur">{erreur}</p>{/if}
      {#if attente}<p class="attente">{attente}</p>{/if}
      {#if trace.length}
        <p class="chiffres">{km(longueur)} km{denivele !== null ? ` · ${denivele} m de montée` : ''}</p>
        {#if routes}
          <div class="legende">
            {#each ordreRoutes.filter((t) => routes!.metres[t] >= 50) as t (t)}
              <span><i class="trait" class:pointille={t === 'chemin'} style:--c={COULEURS_ROUTES[t]}></i>{km(routes.metres[t])} km de {NOMS_ROUTES[t]}</span>
            {/each}
          </div>
        {:else if routesEnCours}
          <p class="petit">Types de routes…</p>
        {/if}
        {#if profil.length}<Profil points={profil} hauteur={70} />{/if}
        <label>
          Nom du parcours
          <input bind:value={nom} oninput={() => (nomModifie = true)} maxlength="60" />
        </label>
        <div class="boutons">
          <button class="bouton secondaire" onclick={effacer} disabled={!!attente}>Effacer</button>
          <button class="bouton" onclick={preparer} disabled={!!attente || longueur > LONGUEUR_MAX_M}>{idBalade ? 'Relancer la génération' : 'Générer'}</button>
        </div>
      {:else if passages.length}
        <div class="boutons"><button class="bouton secondaire" onclick={effacer}>Effacer</button></div>
      {/if}
    {/if}
  </div>
</main>

<style>
  main { position: fixed; inset: 0; }
  .carte { position: absolute; inset: 0; background: #24303b; }
  .haut { position: absolute; top: 16px; left: 16px; right: 16px; display: flex; gap: 12px; align-items: flex-start; flex-wrap: wrap; z-index: 2; }
  .recherche { display: flex; gap: 10px; flex: 1; max-width: 620px; }
  input { flex: 1; font: inherit; font-size: 20px; padding: 12px 14px; border-radius: 12px; border: 1px solid #3a4a58; background: var(--carte); color: var(--texte); min-width: 0; }
  .lieux { position: absolute; top: 64px; left: 120px; width: min(560px, 80vw); list-style: none; margin: 0; padding: 6px; background: var(--carte); border-radius: 14px; box-shadow: 0 6px 24px rgba(0,0,0,0.5); }
  .lieux button { width: 100%; text-align: left; background: none; padding: 12px; font-size: 19px; border-radius: 10px; }
  .lieux span { color: var(--doux); font-size: 15px; }
  .vide { padding: 12px; color: var(--doux); }
  .panneau {
    position: absolute; right: 16px; bottom: 16px; width: min(400px, 90vw); z-index: 2;
    background: rgba(16, 22, 28, 0.92); border-radius: 18px; padding: 18px; display: flex; flex-direction: column; gap: 10px;
  }
  .consigne { margin: 0; font-size: 19px; font-weight: 600; }
  .chiffres { margin: 0; font-size: 20px; font-weight: 700; }
  .erreur { color: #ffb3ad; margin: 0; font-size: 17px; }
  .attente { color: #7db8ea; margin: 0; font-size: 17px; }
  label { display: flex; flex-direction: column; gap: 6px; font-size: 15px; color: var(--doux); }
  .boutons { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
  .petit { color: var(--doux); margin: 0; font-size: 15px; }
  .sans-photo { color: #ff8a80; margin: 0; font-size: 17px; font-weight: 700; }
  .legende { display: flex; flex-direction: column; gap: 4px; font-size: 16px; }
  .legende span { display: flex; align-items: center; gap: 8px; }
  .trait { display: inline-block; width: 28px; height: 6px; border-radius: 3px; background: var(--c); }
  .trait.pointille { background: repeating-linear-gradient(90deg, var(--c) 0 6px, transparent 6px 10px); }
  .couverture {
    position: absolute; left: 16px; bottom: 16px; z-index: 2; background: rgba(16, 22, 28, 0.92); border-radius: 14px;
    padding: 12px 16px; font-size: 17px; border: 2px solid transparent;
  }
  .couverture.actif { border-color: #3a86c8; color: #9cc9f0; }
</style>
