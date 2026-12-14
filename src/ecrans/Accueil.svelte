<script lang="ts">
  // Accueil en carte (spec 0.4, § 3 et § 4) : cols de la bibliothèque, parcours préparés, menu,
  // fiche d'un col et composition de la sortie (distance voulue, aller-retour, départs, itinéraires).
  import { onDestroy, onMount } from 'svelte';
  import { MarkerClusterer } from '@googlemaps/markerclusterer';
  import type { Parcours } from '../lib/parcours';
  import { CLE_GOOGLE, chargerGoogleMaps, pleinEcran } from '../lib/appareil';
  import { bluetoothDisponible } from '../lib/cadence';
  import { app } from '../etat.svelte';
  import { chargerIndex, chercherDansBiblio, entreeDe, monteeEnVersant, profilVersant, traceVersant } from '../lib/biblio';
  import { classeDifficulte, COULEURS_DIFFICULTE, decoderPolyligne, type ColBiblio, type VersantBiblio } from '../lib/bibliotheque';
  import { colsFaits, MARQUES_VIDES } from '../lib/cols';
  import { DISTANCE_MAX_KM, DISTANCE_MIN_KM, itineraireDepuis, itineraireMontee, type Itineraire } from '../lib/composition';
  import {
    calculerDepart,
    choixDepuis,
    deplier,
    distanceEtiquette,
    misEnAvant,
    nomsVersants,
    resume,
    type ChoixSortie,
    type Depart
  } from '../lib/departs';
  import { chercherCol, chercherLieu, proposerMontees, type Lieu } from '../lib/recherche';
  import { preparerParcours } from '../lib/preparation';
  import { ecrireParcoursLocal, listerParcoursLocaux, listerSorties } from '../lib/stockage';
  import Profil from '../composants/Profil.svelte';

  type Destination = 'bibliotheque' | 'parcours' | 'favoris' | 'sorties' | 'balade' | 'reglages';
  let {
    annonce = null,
    onAnnonceVue,
    onDemarrer,
    onAller,
    colAOuvrir = null,
    onColOuvert
  }: {
    annonce?: string | null;
    onAnnonceVue: () => void;
    onDemarrer: (p: Parcours) => void;
    onAller: (d: Destination) => void;
    colAOuvrir?: ColBiblio | null;
    onColOuvert?: () => void;
  } = $props();

  // --- Carte
  const CLE_VUE = 'velo.carte.v1';
  const CLE_SORTIE = 'velo.sortie.v1';
  let conteneur: HTMLDivElement;
  let carte: google.maps.Map | null = null;
  let grappes: MarkerClusterer | null = null;
  let marqueurs = new Map<string, google.maps.Marker>();
  let calques: (google.maps.Polyline | google.maps.Marker)[] = [];
  let erreurCarte = $state<string | null>(null);

  let cols = $state<ColBiblio[]>([]);
  let paysConstruits = $state<string[]>([]);
  let siens = $state<Parcours[]>([]);
  let faitsParSorties = $state<Set<string>>(new Set());
  let faits = $derived(new Set([...faitsParSorties, ...app.marques.faits]));
  let menuOuvert = $state(false);
  let toast = $state<string | null>(null);

  // --- Recherche
  let texte = $state('');
  let resultats = $derived(texte.trim().length >= 2 ? chercherDansBiblio(cols, texte, 8) : []);
  let resultatsAilleurs = $state<Lieu[] | null>(null);

  // --- Fiche du col, fiche du départ et sortie retenue (spec 0.6, § 3)
  let col = $state<ColBiblio | null>(null);
  let parcoursTouche = $state<Parcours | null>(null);
  let versants = $state<VersantBiblio[] | null>(null);
  let departs = $state<Depart[] | null>(null); // null : pas encore connus
  let departsAbsents = $state(false); // col pas encore traité par la bibliothèque 0.6
  const memo = lireSortie();
  let cibleKm = $state(memo.cible);
  let depart = $state<Depart | null>(null);
  let choix = $state<ChoixSortie | null>(null);
  let itineraire = $state<Itineraire | null>(null);
  let autreVillage = $state('');
  let villagesTrouves = $state<Lieu[] | null>(null);
  let attente = $state<string | null>(null);
  let erreur = $state<string | null>(null);
  let pret = $state<Parcours | null>(null);
  let noms = $derived(nomsVersants((versants ?? []).map((v) => v.depart)));
  let pourChoix = $derived((versants ?? []).map((v, i) => ({ nom: noms[i], longueur_m: v.longueur_m, denivele_m: v.denivele_m })));
  let choixDuDepart = $derived(depart && versants ? choixDepuis(depart, pourChoix, cibleKm * 1000) : null);
  let resumeDeparts = $derived(departs && versants ? resume(departs, pourChoix, cibleKm * 1000) : '');

  function lireSortie(): { cible: number } {
    try {
      const m = JSON.parse(localStorage.getItem(CLE_SORTIE) ?? 'null');
      if (m && typeof m.cible === 'number') return { cible: Math.min(DISTANCE_MAX_KM, Math.max(DISTANCE_MIN_KM, m.cible)) };
    } catch {
      /* rien */
    }
    return { cible: 40 };
  }
  $effect(() => localStorage.setItem(CLE_SORTIE, JSON.stringify({ cible: cibleKm })));

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const pct = (p: number) => p.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  async function tache(message: string, f: () => Promise<void>) {
    erreur = null;
    attente = message;
    try {
      await f();
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    } finally {
      attente = null;
    }
  }

  // --- Icônes des repères
  function icone(c: ColBiblio): google.maps.Icon {
    const fav = app.marques.favoris.includes(c.id);
    const fait = faits.has(c.id);
    const couleur = fav ? '#f2c230' : fait ? '#3fa564' : COULEURS_DIFFICULTE[classeDifficulte(c.difficulte)];
    const dessin = fav
      ? '<path d="M16 3l3.9 8.2 8.6.9-6.5 5.8 1.9 8.6L16 22.1 8.1 26.5 10 17.9 3.5 12.1l8.6-.9z" fill="#f2c230" stroke="#10161c" stroke-width="1.5"/>'
      : `<circle cx="16" cy="16" r="10" fill="${couleur}" stroke="#fff" stroke-width="3"/>` +
        (fait ? '<path d="M11 16.5l3.5 3.5 6.5-7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>' : '');
    return {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">${dessin}</svg>`),
      scaledSize: new google.maps.Size(30, 30),
      anchor: new google.maps.Point(15, 15),
      labelOrigin: new google.maps.Point(15, -10)
    };
  }

  // --- Noms des cols au-dessus des points, quand ils s'affichent un par un (spec 0.5, R9)
  const ZOOM_ETIQUETTES = 10;
  let etiquettesVisibles = false;
  const etiquette = (c: ColBiblio): google.maps.MarkerLabel => ({
    text: `${c.nom} · ${c.alt.toLocaleString('fr-FR')} m`,
    className: 'etiquette-col',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: '700'
  });
  function majEtiquettes(force = false) {
    if (!carte) return;
    const voulu = (carte.getZoom() ?? 0) >= ZOOM_ETIQUETTES;
    if (voulu === etiquettesVisibles && !force) return;
    etiquettesVisibles = voulu;
    for (const c of cols) marqueurs.get(c.id)?.setLabel(voulu ? etiquette(c) : null);
  }
  const ICONE_PARCOURS = () => ({
    url:
      'data:image/svg+xml;charset=UTF-8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect x="6" y="6" width="20" height="20" rx="5" fill="#3a86c8" stroke="#fff" stroke-width="3"/><path d="M12 11l9 5-9 5z" fill="#fff"/></svg>'
      ),
    scaledSize: new google.maps.Size(30, 30),
    anchor: new google.maps.Point(15, 15)
  });

  function dessinerCols() {
    if (!carte) return;
    grappes?.clearMarkers();
    marqueurs = new Map();
    const liste: google.maps.Marker[] = [];
    for (const c of cols) {
      const m = new google.maps.Marker({
        position: c,
        icon: icone(c),
        title: `${c.nom} (${c.alt} m)`,
        label: etiquettesVisibles ? etiquette(c) : undefined
      });
      m.addListener('click', () => ouvrirCol(c));
      marqueurs.set(c.id, m);
      liste.push(m);
    }
    for (const p of siens) {
      if (!p.points?.length) continue;
      const m = new google.maps.Marker({ position: p.points[0], icon: ICONE_PARCOURS(), title: p.nom, zIndex: 1000 });
      m.addListener('click', () => {
        fermerFiche();
        parcoursTouche = p;
      });
      liste.push(m);
    }
    try {
      grappes = new MarkerClusterer({ map: carte, markers: liste });
    } catch {
      liste.forEach((m) => m.setMap(carte)); // sans regroupement
    }
  }

  function majIcones() {
    for (const c of cols) marqueurs.get(c.id)?.setIcon(icone(c));
  }

  async function recharger() {
    const [idx, parcours, sorties] = await Promise.all([
      chargerIndex(),
      listerParcoursLocaux().catch(() => []),
      listerSorties().catch(() => [])
    ]);
    cols = idx.cols;
    paysConstruits = idx.pays;
    siens = parcours;
    faitsParSorties = colsFaits(MARQUES_VIDES, sorties, parcours);
    etiquettesVisibles = (carte?.getZoom() ?? 0) >= ZOOM_ETIQUETTES;
    dessinerCols();
  }

  function vueInitiale(): { lat: number; lng: number; zoom: number } | null {
    try {
      const v = JSON.parse(localStorage.getItem(CLE_VUE) ?? 'null');
      if (v && typeof v.lat === 'number') return v;
    } catch {
      /* rien */
    }
    return null;
  }

  onMount(async () => {
    if (annonce) {
      toast = annonce;
      setTimeout(() => {
        toast = null;
        onAnnonceVue();
      }, 3000);
    }
    try {
      await chargerGoogleMaps();
      const vue = vueInitiale();
      carte = new google.maps.Map(conteneur, {
        center: vue ?? { lat: 46.6, lng: 2.4 },
        zoom: vue?.zoom ?? 6,
        mapTypeId: 'terrain',
        disableDefaultUI: true,
        zoomControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false
      });
      carte.addListener('zoom_changed', () => majEtiquettes());
      carte.addListener('idle', () => {
        const c = carte!.getCenter();
        if (c) localStorage.setItem(CLE_VUE, JSON.stringify({ lat: c.lat(), lng: c.lng(), zoom: carte!.getZoom() }));
      });
      if (!vue && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            carte?.setCenter({ lat: pos.coords.latitude, lng: pos.coords.longitude });
            carte?.setZoom(9);
          },
          () => {},
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 3600_000 }
        );
      }
      await recharger();
      if (colAOuvrir) {
        ouvrirCol(colAOuvrir);
        onColOuvert?.();
      }
    } catch (e) {
      erreurCarte = e instanceof Error ? e.message : String(e);
    }
  });

  onDestroy(() => {
    grappes?.clearMarkers();
    effacerCalques();
  });

  // Favoris et cols faits : icônes à jour
  $effect(() => {
    void app.marques.favoris.length;
    void faits;
    if (carte) majIcones();
  });

  // --- Calques temporaires (versants, départs, sortie retenue)
  function effacerCalques() {
    calques.forEach((c) => c.setMap(null));
    calques = [];
  }
  function ligne(path: google.maps.LatLngLiteral[], couleur: string, epaisseur: number, z = 1, opacite = 0.9) {
    calques.push(new google.maps.Polyline({ path, map: carte, strokeColor: couleur, strokeWeight: epaisseur, strokeOpacity: opacite, zIndex: z }));
  }
  function cadrer(points: google.maps.LatLngLiteral[]) {
    if (!carte || !points.length) return;
    const b = new google.maps.LatLngBounds();
    points.forEach((p) => b.extend(p));
    carte.fitBounds(b, { top: 90, left: 40, right: 40, bottom: Math.round(window.innerHeight * 0.5) });
  }

  const nomDepart = (d: Depart) => (d.pied !== null ? `Pied du versant de ${noms[d.pied] ?? d.nom}` : d.nom);

  function iconeDepart(vif: boolean, choisi: boolean): google.maps.Icon {
    const couleur = choisi ? '#ffffff' : vif ? '#6fcf8f' : '#8b97a2';
    return {
      url:
        'data:image/svg+xml;charset=UTF-8,' +
        encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="6" fill="${couleur}" stroke="#10161c" stroke-width="3"/></svg>`),
      scaledSize: new google.maps.Size(20, 20),
      anchor: new google.maps.Point(10, 10),
      labelOrigin: new google.maps.Point(10, -8)
    };
  }

  function dessinerSelection() {
    if (!carte) return;
    effacerCalques();
    if (!versants) return;
    if (itineraire) {
      ligne(itineraire.trace, itineraire.couleur, 7, 3);
      if (depart) calques.push(new google.maps.Marker({ position: depart, map: carte, icon: iconeDepart(true, true), zIndex: 2000 }));
      return;
    }
    versants.forEach((v) => ligne(traceVersant(v), COULEURS_DIFFICULTE[classeDifficulte(v.fiets)], 6, 2, depart ? 0.5 : 0.9));
    const cible = cibleKm * 1000;
    for (const d of departs ?? []) {
      const km = distanceEtiquette(d, pourChoix);
      const vif = misEnAvant(d, pourChoix, cible);
      const choisi = d === depart;
      const m = new google.maps.Marker({
        position: d,
        map: carte,
        icon: iconeDepart(vif, choisi),
        zIndex: choisi ? 3000 : vif ? 2000 : 1000,
        title: nomDepart(d),
        label: {
          text: km === null ? nomDepart(d) : `${nomDepart(d)} · ${Math.round(km / 1000)} km`,
          className: choisi ? 'etiquette-depart choisi' : vif ? 'etiquette-depart vif' : 'etiquette-depart',
          color: choisi ? '#10161c' : vif ? '#ffffff' : '#c9d3dc',
          fontSize: '14px',
          fontWeight: vif || choisi ? '700' : '500'
        }
      });
      m.addListener('click', () => choisirDepart(d));
      calques.push(m);
    }
  }
  $effect(() => {
    void [versants, departs, depart, itineraire, cibleKm, noms];
    dessinerSelection();
  });

  // --- Fiche du col
  function fermerFiche() {
    col = null;
    versants = null;
    departs = null;
    departsAbsents = false;
    depart = null;
    choix = null;
    itineraire = null;
    villagesTrouves = null;
    pret = null;
    erreur = null;
    effacerCalques();
  }

  function ouvrirCol(c: ColBiblio) {
    fermerFiche();
    parcoursTouche = null;
    texte = '';
    resultatsAilleurs = null;
    col = c;
    tache('Chargement du col…', async () => {
      const e = await entreeDe(c);
      versants = e.v;
      if (e.d) departs = e.d.map(deplier);
      else await departsAuPied();
      cadrerCol();
    });
  }

  function cadrerCol() {
    if (!col) return;
    const pts = [col as google.maps.LatLngLiteral, ...(versants ?? []).flatMap((x) => traceVersant(x)), ...(departs ?? [])];
    if (pts.length > 1) cadrer(pts);
    else carte?.panTo(col);
  }

  /** Col sans départs préchargés (pas encore traité, ou hors bibliothèque) : les pieds des versants seuls. */
  async function departsAuPied() {
    departsAbsents = true;
    const vs = $state.snapshot(versants ?? []);
    const res: Depart[] = [];
    for (let i = 0; i < vs.length; i++) {
      attente = `Distances depuis les pieds des versants ${i + 1}/${vs.length}…`;
      const d = await calculerDepart(vs[i].depart, vs[i].pied, col!, vs.map((v) => v.pied));
      res.push({ ...d, pied: i, aller_m: d.aller_m.map((x, k) => (k === i ? 0 : x)), retour_m: d.retour_m.map((x, k) => (k === i ? 0 : x)) });
    }
    departs = res;
  }

  /** Col trouvé hors de la bibliothèque : versants calculés à la volée (méthode de la 0.2). */
  function ouvrirLieu(l: Lieu) {
    const c: ColBiblio = {
      id: `lieu:${l.lat.toFixed(4)},${l.lng.toFixed(4)}`,
      nom: l.nom,
      lat: l.lat,
      lng: l.lng,
      alt: l.altitude ?? 0,
      pays: l.detail,
      difficulte: 0,
      versants: 0,
      longueur_max_m: 0
    };
    fermerFiche();
    texte = '';
    resultatsAilleurs = null;
    col = c;
    carte?.panTo(c);
    carte?.setZoom(11);
    tache('Calcul des versants…', async () => {
      const montees = await proposerMontees(l, (etape, fait, total) => {
        attente = total > 1 ? `${etape} ${fait}/${total}…` : `${etape}…`;
      });
      versants = montees.map(monteeEnVersant);
      if (col && versants.length) col = { ...col, alt: col.alt || Math.max(...montees.map((m) => m.sommet.altitude ?? 0)) };
      if (versants.length) await departsAuPied();
      cadrerCol();
    });
  }

  const chercherAilleurs = () =>
    tache('Recherche du col…', async () => {
      resultatsAilleurs = await chercherCol(texte);
    });

  // --- Fiche du départ (spec 0.6, § 3.2)
  function choisirDepart(d: Depart) {
    depart = d;
    choix = null;
    itineraire = null;
    pret = null;
    erreur = null;
  }
  function retourAuCol() {
    depart = null;
    choix = null;
    itineraire = null;
    pret = null;
    erreur = null;
    cadrerCol();
  }

  const chercherVillage = () =>
    tache('Recherche du lieu…', async () => {
      villagesTrouves = await chercherLieu(autreVillage);
    });

  const depuisLieu = (l: Lieu) =>
    tache(`Distances depuis ${l.nom}…`, async () => {
      villagesTrouves = null;
      const vs = $state.snapshot(versants ?? []);
      const d = await calculerDepart(l.nom, l, col!, vs.map((v) => v.pied));
      departs = [...(departs ?? []).filter((x) => !(x.nom === d.nom && x.lat === d.lat)), d];
      autreVillage = '';
      choisirDepart(d);
    });

  // --- Sortie retenue (spec 0.6, § 3.4)
  const choisirSortie = (c: ChoixSortie) =>
    tache('Calcul de la sortie…', async () => {
      choix = c;
      pret = null;
      itineraire = await itineraireDepuis(col!.nom, col!, $state.snapshot(versants!), $state.snapshot(depart!), c);
      cadrer(itineraire.trace);
    });

  function faireMontee(i: number) {
    depart = null;
    choix = null;
    pret = null;
    erreur = null;
    itineraire = itineraireMontee(col!.nom, col!, $state.snapshot(versants![i]), noms[i]);
    cadrer(itineraire.trace);
  }

  function annulerSortie() {
    itineraire = null;
    choix = null;
    pret = null;
    if (depart) return;
    cadrerCol();
  }

  const preparer = () =>
    tache('Préparation…', async () => {
      const it = itineraire!;
      const p = await preparerParcours(
        {
          id: `col-${Date.now()}`,
          nom: it.titre,
          type: 'col',
          sous_titre: `${km(it.distance_m)} km`,
          passages: $state.snapshot(it.passages),
          // Les montées des versants du col ont déjà leur profil : pas besoin de redemander ces altitudes (0.5, R5).
          profilsConnus: (versants ?? []).map((v) => ({
            trace: decoderPolyligne(v.trace),
            altitudes: [...v.profil],
            pas_m: v.profil.length > 1 ? v.longueur_m / (v.profil.length - 1) : 200
          }))
        },
        CLE_GOOGLE,
        (etape, fait, total) => {
          attente = total > 1 ? `${etape} : ${Math.round((fait / total) * 100)} %` : `${etape}…`;
        }
      );
      const complet: Parcours = { ...p, colId: col!.id, aller_retour: it.type === 'aller-retour' };
      await ecrireParcoursLocal(complet);
      pret = complet;
      await recharger();
    });

  function rouler(p: Parcours) {
    if (!sourcePrete) {
      erreur = 'Connecte d’abord le capteur (en haut), ou active le mode simulation dans les réglages.';
      return;
    }
    pleinEcran();
    onDemarrer(p);
  }

  const ecartKm = (distance_m: number) => {
    const e = Math.round(distance_m / 1000 - cibleKm);
    return e === 0 ? 'pile ta distance' : `${e > 0 ? '+' : '−'}${Math.abs(e)} km`;
  };
  const dansLaCible = (distance_m: number) => Math.abs(distance_m - cibleKm * 1000) <= 0.1 * cibleKm * 1000;
  const couleurChoix = (c: ChoixSortie) => (c.montee === c.descente ? '#3a86c8' : '#b05cc8');

  // --- Menu (spec 0.5, R2) : croix, voile, Échap et bouton retour d'Android le referment.
  function ouvrirMenu() {
    menuOuvert = true;
    history.pushState({ menu: true }, '');
  }
  function fermerMenu() {
    if (!menuOuvert) return;
    menuOuvert = false;
    if (history.state?.menu) history.back();
  }
  function retourNavigateur() {
    if (menuOuvert) menuOuvert = false;
  }
  function toucheMenu(ev: KeyboardEvent) {
    if (ev.key === 'Escape' && menuOuvert) fermerMenu();
  }
  const aller = (d: Destination) => {
    fermerMenu();
    onAller(d);
  };
</script>

<svelte:window onpopstate={retourNavigateur} onkeydown={toucheMenu} />

<div class="ecran">
  <div class="carte" bind:this={conteneur}></div>
  {#if erreurCarte}<div class="erreur-carte">{erreurCarte}</div>{/if}

  <header>
    <button class="burger" aria-label="Menu" onclick={ouvrirMenu}>
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"></path></svg>
    </button>
    <div class="recherche">
      <input placeholder="Chercher un col" bind:value={texte} oninput={() => (resultatsAilleurs = null)} onkeydown={(e) => e.key === 'Enter' && !resultats.length && chercherAilleurs()} />
      {#if texte.trim().length >= 2}
        <div class="resultats">
          {#each resultats as c (c.id)}
            <button onclick={() => ouvrirCol(c)}>
              <strong>{c.nom}</strong> <span>{c.alt} m · {c.pays}</span>
            </button>
          {/each}
          {#each resultatsAilleurs ?? [] as l (l.lat + ',' + l.lng)}
            <button onclick={() => ouvrirLieu(l)}>
              <strong>{l.nom}</strong> <span>{l.detail} · hors bibliothèque</span>
            </button>
          {/each}
          {#if resultatsAilleurs && !resultatsAilleurs.length}<p>Aucun col trouvé.</p>{/if}
          {#if !resultatsAilleurs}
            <button class="ailleurs" onclick={chercherAilleurs}>{resultats.length ? 'Pas dans la liste ? Chercher partout' : 'Chercher partout'}</button>
          {/if}
        </div>
      {/if}
    </div>
    <div class="capteur">
      {#if app.reglages.simulation}
        <span class="pastille vert"></span> Simulation
      {:else if app.etatCapteur === 'connecte'}
        <span class="pastille vert"></span> Capteur connecté
      {:else if app.etatCapteur === 'connexion'}
        <span class="pastille orange"></span> Recherche du capteur…
      {:else if !bluetoothDisponible()}
        <span class="pastille rouge"></span> Bluetooth indisponible
      {:else}
        <span class="pastille rouge"></span>
        <button class="lien-fort" onclick={() => app.connecterCapteur()}>Connecter le capteur</button>
      {/if}
    </div>
  </header>
  {#if app.erreurCapteur}<p class="bandeau-erreur">{app.erreurCapteur}</p>{/if}
  {#if toast}<div class="toast">{toast}</div>{/if}
  {#if !cols.length && !erreurCarte}
    <div class="info-biblio">La bibliothèque de cols est en cours de construction. En attendant, cherche un col par son nom.</div>
  {/if}
  <div class="attribution">Cols © OpenStreetMap · Relief © Copernicus{paysConstruits.length ? ` · ${paysConstruits.length} pays` : ''}</div>

  {#if parcoursTouche}
    <section class="panneau">
      <div class="entete">
        <div>
          <h2>{parcoursTouche.nom}</h2>
          <p>{km(parcoursTouche.longueur_m)} km · {parcoursTouche.denivele_positif_m} m de montée</p>
        </div>
        <button class="fermer" aria-label="Fermer" onclick={() => (parcoursTouche = null)}>✕</button>
      </div>
      <div class="boutons">
        <button class="bouton" onclick={() => rouler(parcoursTouche!)}>Rouler</button>
        <button class="bouton secondaire" onclick={() => aller('parcours')}>Mes parcours</button>
      </div>
      {#if erreur}<p class="erreur">{erreur}</p>{/if}
    </section>
  {/if}

  {#if col}
    <section class="panneau">
      <div class="entete">
        <div>
          <h2>{col.nom}</h2>
          <p>
            {col.alt ? `${col.alt} m` : ''}{col.pays ? ` · ${col.pays}` : ''}{col.difficulte ? ` · jusqu'à ${classeDifficulte(col.difficulte).toLowerCase()}` : ''}
          </p>
        </div>
        <div class="marques">
          <button class="etoile" class:active={app.marques.favoris.includes(col.id)} aria-label="Favori" onclick={() => app.basculerFavori(col!.id)}>
            {app.marques.favoris.includes(col.id) ? '★' : '☆'}
          </button>
          <label class="fait">
            <input type="checkbox" checked={faits.has(col.id)} disabled={faitsParSorties.has(col.id) && !app.marques.faits.includes(col.id)} onchange={() => app.basculerFait(col!.id)} />
            Je l'ai déjà monté
          </label>
          <button class="fermer" aria-label="Fermer" onclick={fermerFiche}>✕</button>
        </div>
      </div>

      {#if attente}<p class="attente">{attente}</p>{/if}
      {#if erreur}<p class="erreur">{erreur}</p>{/if}

      {#if pret}
        <div class="pret">
          <p><strong>{pret.nom}</strong> est prêt : {km(pret.longueur_m)} km, {pret.denivele_positif_m} m de montée.</p>
          {#each pret.avertissements ?? [] as a (a)}<p class="petit">{a}</p>{/each}
          <div class="boutons">
            <button class="bouton" onclick={() => rouler(pret!)}>Rouler maintenant</button>
            <button class="bouton secondaire" onclick={fermerFiche}>Plus tard</button>
          </div>
        </div>
      {:else if itineraire}
        <h3>{itineraire.type === 'montee' ? itineraire.titre : (choix?.titre ?? itineraire.titre)}</h3>
        {#if depart}<p class="petit">Départ : {nomDepart(depart)}</p>{/if}
        <p class="synthese">
          <strong>{km(itineraire.distance_m)} km</strong> · {itineraire.denivele_m} m de montée{itineraire.type === 'traversee' ? ' (deux versants)' : ''} · pente max {pct(itineraire.pente_max)} %{itineraire.couverture !== null ? ` · photos ${Math.round(itineraire.couverture * 100)} %` : ''}
        </p>
        <div class="boutons">
          <button class="bouton" disabled={!!attente} onclick={preparer}>Préparer</button>
          <button class="bouton secondaire" onclick={annulerSortie}>{depart ? 'Autres choix' : 'Retour au col'}</button>
        </div>
      {:else if depart && choixDuDepart}
        <button class="lien" onclick={retourAuCol}>← Retour au col</button>
        <h3>Départ : {nomDepart(depart)}</h3>
        <div class="liste">
          {#each choixDuDepart.possibles as c (c.montee + '-' + c.descente)}
            <button class="ligne-choix" disabled={!!attente} onclick={() => choisirSortie(c)}>
              <span class="pastille-couleur" style:background={couleurChoix(c)}></span>
              <span class="texte">
                <span class="titre-itineraire">
                  <strong>{c.titre}</strong>
                  <strong class="distance">{km(c.distance_m)} km</strong>
                </span>
                <span class="titre-itineraire">
                  <small>{c.denivele_m} m de montée{c.montee !== c.descente ? ' (deux versants)' : ' au col'}</small>
                  <small class="ecart" class:pile={dansLaCible(c.distance_m)}>{ecartKm(c.distance_m)}</small>
                </span>
              </span>
            </button>
          {/each}
          {#if !choixDuDepart.possibles.length}<p class="petit">Aucune sortie possible depuis ce départ.</p>{/if}
          {#each choixDuDepart.impossibles as c (c.titre)}
            <div class="ligne-grise">
              <span class="pastille-couleur grise"></span>
              <span class="texte"><span>{c.titre}</span><small>{c.raison}</small></span>
            </div>
          {/each}
        </div>
      {:else if versants}
        <label class="curseur">
          <span>Distance voulue : <strong>{cibleKm} km</strong></span>
          <input type="range" min={DISTANCE_MIN_KM} max={DISTANCE_MAX_KM} step="5" bind:value={cibleKm} />
          {#if resumeDeparts}<small>{resumeDeparts}</small>{/if}
        </label>
        {#if departsAbsents && versants.length}
          <p class="petit">Les villages de ce col ne sont pas encore calculés : seuls les pieds des versants sont sur la carte. Tu peux aussi taper un village de départ.</p>
        {/if}
        {#if !versants.length}
          <p class="petit">Aucun versant goudronné d'au moins 3 km et 150 m de dénivelé n'a été trouvé.</p>
        {/if}
        <div class="liste">
          {#each versants as v, i (v.trace)}
            {@const classe = classeDifficulte(v.fiets)}
            <div class="ligne-choix versant">
              <span class="pastille-couleur" style:background={COULEURS_DIFFICULTE[classe]}></span>
              <span class="texte">
                <strong>Versant de {noms[i]}</strong>
                <small>{km(v.longueur_m)} km · {v.denivele_m} m · {pct(v.pente_moyenne)} % de moyenne · {pct(v.pente_max)} % max · {classe}</small>
              </span>
              <span class="mini-profil"><Profil points={profilVersant(v)} hauteur={44} /></span>
              <button class="bouton secondaire petit-bouton" onclick={() => faireMontee(i)}>Faire cette montée</button>
            </div>
          {/each}
        </div>
        {#if versants.length}
          <p class="petit">Chaque village affiche l'aller-retour par le versant le plus proche. Touche un village sur la carte pour voir toutes ses sorties.</p>
          <div class="autre">
            <input placeholder="Autre village de départ" bind:value={autreVillage} onkeydown={(e) => e.key === 'Enter' && autreVillage.trim().length >= 2 && chercherVillage()} />
            <button class="bouton secondaire" onclick={chercherVillage} disabled={autreVillage.trim().length < 2 || !!attente}>Chercher</button>
          </div>
          {#each villagesTrouves ?? [] as l (l.lat + ',' + l.lng)}
            <button class="ligne-choix" onclick={() => depuisLieu(l)}>
              <span class="texte"><strong>{l.nom}</strong><small>{l.detail}</small></span>
            </button>
          {/each}
          {#if villagesTrouves && !villagesTrouves.length}<p class="petit">Aucun lieu trouvé.</p>{/if}
        {/if}
      {/if}
    </section>
  {/if}

  {#if menuOuvert}
    <div class="voile" role="presentation" onclick={fermerMenu}>
      <div class="menu" role="dialog" aria-label="Menu" onclick={(e) => e.stopPropagation()} onkeydown={() => {}} tabindex="-1">
        <div class="tete-menu">
          <h2>Vélo Paysage</h2>
          <button class="fermer-menu" aria-label="Fermer le menu" onclick={fermerMenu}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg>
          </button>
        </div>
        <button onclick={() => aller('bibliotheque')}>Bibliothèque</button>
        <button onclick={() => aller('parcours')}>Mes parcours</button>
        <button onclick={() => aller('favoris')}>Favoris</button>
        <button onclick={() => aller('sorties')}>Performances</button>
        <button onclick={() => aller('balade')} disabled={!CLE_GOOGLE}>Tracer une balade</button>
        <button onclick={() => aller('reglages')}>Réglages</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .ecran { position: fixed; inset: 0; background: #10161c; }
  .carte { position: absolute; inset: 0; }
  .erreur-carte { position: absolute; top: 90px; left: 50%; transform: translateX(-50%); color: #ffb3ad; font-size: 18px; }
  header { position: absolute; top: 14px; left: 14px; right: 14px; display: flex; gap: 12px; align-items: flex-start; z-index: 3; pointer-events: none; }
  header > * { pointer-events: auto; }
  .burger { background: var(--carte); border-radius: 14px; width: 56px; height: 56px; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4); }
  .recherche { flex: 1; max-width: 520px; position: relative; }
  .recherche input { width: 100%; box-sizing: border-box; font: inherit; font-size: 20px; padding: 14px 18px; border-radius: 14px; border: none; background: var(--carte); color: var(--texte); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4); }
  .resultats { margin-top: 6px; background: var(--carte); border-radius: 14px; overflow: hidden; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); max-height: 50vh; overflow-y: auto; }
  .resultats button { display: block; width: 100%; text-align: left; background: none; padding: 12px 18px; border-bottom: 1px solid #2c3843; font-size: 18px; }
  .resultats span { color: var(--doux); font-size: 15px; }
  .resultats p { padding: 12px 18px; margin: 0; color: var(--doux); }
  .resultats .ailleurs { color: #7db8ea; font-weight: 600; }
  .capteur { margin-left: auto; display: flex; align-items: center; gap: 8px; background: var(--carte); border-radius: 14px; padding: 14px 16px; font-size: 16px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4); }
  .pastille { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
  .vert { background: var(--vert); }
  .orange { background: var(--orange); }
  .rouge { background: var(--rouge); }
  .lien-fort { background: none; color: var(--texte); font-size: 16px; font-weight: 700; text-decoration: underline; padding: 0; }
  .bandeau-erreur { position: absolute; top: 80px; right: 14px; z-index: 3; color: #ffb3ad; background: rgba(0, 0, 0, 0.7); padding: 8px 12px; border-radius: 10px; }
  .toast { position: absolute; top: 84px; left: 50%; transform: translateX(-50%); z-index: 4; background: rgba(0, 0, 0, 0.8); padding: 12px 20px; border-radius: 14px; font-size: 18px; }
  .info-biblio { position: absolute; bottom: 40px; left: 50%; transform: translateX(-50%); z-index: 2; background: rgba(0, 0, 0, 0.75); padding: 12px 18px; border-radius: 14px; font-size: 17px; max-width: 80vw; text-align: center; }
  .attribution { position: absolute; left: 8px; bottom: 26px; z-index: 1; font-size: 11px; color: #333; background: rgba(255, 255, 255, 0.7); padding: 2px 6px; border-radius: 4px; }
  .panneau {
    position: absolute; left: 14px; right: 14px; bottom: 14px; z-index: 3; max-height: 52vh; overflow-y: auto;
    background: var(--carte); border-radius: 20px; padding: 18px 22px; box-shadow: 0 4px 24px rgba(0, 0, 0, 0.5);
    max-width: 900px; margin: 0 auto;
  }
  .entete { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .entete h2 { margin: 0; font-size: 26px; }
  .entete p { margin: 4px 0 0; color: var(--doux); font-size: 16px; }
  .marques { display: flex; align-items: center; gap: 12px; }
  .etoile { background: none; font-size: 32px; color: #f2c230; padding: 0 4px; line-height: 1; }
  .fait { display: flex; align-items: center; gap: 6px; font-size: 16px; color: var(--doux); }
  .fait input { width: 22px; height: 22px; }
  .fermer { background: none; font-size: 24px; color: var(--doux); padding: 4px 8px; }
  h3 { margin: 14px 0 8px; font-size: 20px; }
  .liste { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
  .ligne-choix { display: flex; align-items: center; gap: 12px; text-align: left; background: #18212a; border-radius: 14px; padding: 12px 14px; border: 2px solid transparent; }
  .ligne-choix .texte { display: flex; flex-direction: column; gap: 3px; flex: 1; }
  .ligne-choix strong { font-size: 18px; }
  .ligne-choix small { font-size: 15px; color: var(--doux); }
  .pastille-couleur { width: 16px; height: 16px; border-radius: 50%; flex: none; }
  .titre-itineraire { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
  .titre-itineraire .distance { white-space: nowrap; }
  .ecart { white-space: nowrap; font-weight: 700; color: #f0b46a !important; }
  .ecart.pile { color: #6fcf8f !important; }
  .ligne-grise { display: flex; align-items: center; gap: 12px; background: #141b22; border: 1px dashed #2c3843; border-radius: 14px; padding: 10px 14px; color: #8b97a2; }
  .ligne-grise .texte { display: flex; flex-direction: column; gap: 2px; }
  .ligne-grise small { font-size: 14px; }
  .pastille-couleur.grise { background: #3a4550; }
  .ligne-choix.versant { flex-wrap: wrap; }
  .petit-bouton { min-height: 48px; padding: 0 14px; font-size: 16px; }
  .curseur { display: flex; flex-direction: column; gap: 4px; margin-top: 12px; font-size: 17px; }
  .curseur input[type='range'] { width: 100%; max-width: 420px; }
  .curseur small { color: var(--doux); font-size: 15px; }
  .synthese { font-size: 18px; margin: 6px 0 0; }
  :global(.etiquette-depart) { background: rgba(16, 22, 28, 0.6); padding: 3px 8px; border-radius: 8px; white-space: nowrap; }
  :global(.etiquette-depart.vif) { background: rgba(16, 22, 28, 0.9); border: 2px solid #6fcf8f; }
  :global(.etiquette-depart.choisi) { background: #f4f6f8; }
  .mini-profil { width: 140px; flex: none; }
  .autre { display: flex; gap: 10px; margin-top: 10px; }
  .autre input { flex: 1; font: inherit; font-size: 18px; padding: 10px 12px; border-radius: 10px; border: 1px solid #3a4a58; background: #10161c; color: var(--texte); }
  .boutons { display: flex; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
  .attente { color: #7db8ea; font-size: 17px; margin: 10px 0 0; }
  .erreur { color: #ffb3ad; font-size: 17px; margin: 10px 0 0; }
  .petit { color: var(--doux); font-size: 15px; margin: 8px 0 0; }
  .pret p { font-size: 18px; }
  .lien { background: none; text-decoration: underline; color: var(--doux); font-size: 15px; padding: 10px 0 0; }
  .voile { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 10; }
  .menu { position: absolute; top: 0; left: 0; bottom: 0; width: min(340px, 80vw); background: var(--carte); padding: 24px 18px; display: flex; flex-direction: column; gap: 6px; }
  .menu h2 { margin: 0; font-size: 26px; }
  .tete-menu { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
  .menu .fermer-menu { width: 52px; height: 52px; padding: 0; display: flex; align-items: center; justify-content: center; background: #18212a; }
  :global(.etiquette-col) {
    background: rgba(16, 22, 28, 0.82); padding: 3px 8px; border-radius: 8px; white-space: nowrap;
  }
  .menu button { text-align: left; background: none; font-size: 22px; padding: 14px 10px; border-radius: 12px; }
  .menu button:hover { background: #18212a; }
  .menu button:disabled { opacity: 0.4; }
</style>
