<script lang="ts">
  // Accueil en carte (spec 0.4, § 3) : cols de la bibliothèque, menu, et création d'une sortie autour
  // d'un col en 4 étapes (spec 0.7, § 1 à 3) : le col, un versant, le versant de descente, le résumé.
  import { onDestroy, onMount } from 'svelte';
  import { MarkerClusterer } from '@googlemaps/markerclusterer';
  import type { Parcours } from '../lib/parcours';
  import { CLE_GOOGLE, chargerGoogleMaps, pleinEcran } from '../lib/appareil';
  import { bluetoothDisponible } from '../lib/cadence';
  import { app } from '../etat.svelte';
  import { chargerIndex, chercherDansBiblio, entreeDe, monteeEnVersant, profilVersant, traceVersant, tracesCompletes } from '../lib/biblio';
  import { classeDifficulte, COULEURS_DIFFICULTE, decoderPolyligne, type ColBiblio, type VersantBiblio } from '../lib/bibliotheque';
  import { colsFaits, MARQUES_VIDES } from '../lib/cols';
  import { dureeTexte, sortieDeVersants } from '../lib/composition';
  import { nomsVersants } from '../lib/departs';
  import { distance } from '../lib/geo';
  import { chercherCol, proposerMontees, type Lieu } from '../lib/recherche';
  import { preparerDepuisVersants, type TronconVersant } from '../lib/preparation';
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
  const MARGE_VUE = 0.2; // les cols de la zone affichée, élargie de 20 % (spec 0.7, § 1.1)
  const MAX_ETIQUETTES = 15; // noms affichés s'il reste 15 cols ou moins à l'écran (§ 1.3)
  const RAYON_RATTACHEMENT_M = 300; // parcours ancien rattaché au col le plus proche de son point le plus haut (§ 1.4)
  const BLEU_PARCOURS = '#3a86c8';
  let conteneur: HTMLDivElement;
  let carte: google.maps.Map | null = null;
  let grappes: MarkerClusterer | null = null;
  const marqueurs = new Map<string, google.maps.Marker>();
  const avecEtiquette = new Set<string>();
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

  // --- Création de sortie (spec 0.7, § 2)
  type Etape = 'col' | 'versant' | 'descente' | 'resume';
  let col = $state<ColBiblio | null>(null);
  let versants = $state<VersantBiblio[] | null>(null);
  let etape = $state<Etape>('col');
  let montee = $state<number | null>(null);
  let descente = $state<number | null>(null);
  let attente = $state<string | null>(null);
  let erreur = $state<string | null>(null);
  let pret = $state<Parcours | null>(null);
  let generation = $state<{ fait: number; total: number; debut: number } | null>(null);
  let annulation: AbortController | null = null;
  let noms = $derived(nomsVersants((versants ?? []).map((v) => v.depart)));
  let sortie = $derived(
    col && versants && montee !== null && etape === 'resume'
      ? sortieDeVersants(col.nom, versants, noms, montee, descente, app.reglages)
      : null
  );

  /** Col de chaque parcours : celui enregistré, sinon le col le plus proche de son point le plus haut. */
  let colDesParcours = $derived.by(() => {
    const m = new Map<string, Parcours[]>();
    for (const p of siens) {
      let id = p.colId;
      if (!id && p.points?.length) {
        const haut = p.points.reduce((a, b) => (b.alt > a.alt ? b : a));
        let dMin = RAYON_RATTACHEMENT_M;
        for (const c of cols) {
          if (Math.abs(c.lat - haut.lat) > 0.01 || Math.abs(c.lng - haut.lng) > 0.01) continue;
          const d = distance(c, haut);
          if (d <= dMin) {
            dMin = d;
            id = c.id;
          }
        }
      }
      if (id) m.set(id, [...(m.get(id) ?? []), p]);
    }
    return m;
  });
  let parcoursDuCol = $derived(col ? (colDesParcours.get(col.id) ?? []) : []);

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
    const avecParcours = colDesParcours.has(c.id);
    const couleur = fav ? '#f2c230' : fait ? '#3fa564' : COULEURS_DIFFICULTE[classeDifficulte(c.difficulte)];
    const anneau = avecParcours ? `<circle cx="16" cy="16" r="14" fill="none" stroke="${BLEU_PARCOURS}" stroke-width="4"/>` : '';
    const dessin = fav
      ? anneau + '<path d="M16 3l3.9 8.2 8.6.9-6.5 5.8 1.9 8.6L16 22.1 8.1 26.5 10 17.9 3.5 12.1l8.6-.9z" fill="#f2c230" stroke="#10161c" stroke-width="1.5"/>'
      : anneau +
        `<circle cx="16" cy="16" r="${avecParcours ? 9 : 10}" fill="${couleur}" stroke="#fff" stroke-width="${avecParcours ? 2 : 3}"/>` +
        (fait ? '<path d="M11 16.5l3.5 3.5 6.5-7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>' : '');
    return {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">${dessin}</svg>`),
      scaledSize: new google.maps.Size(30, 30),
      anchor: new google.maps.Point(15, 15),
      labelOrigin: new google.maps.Point(15, -10)
    };
  }

  const etiquette = (c: ColBiblio): google.maps.MarkerLabel => ({
    text: `${c.nom} · ${c.alt.toLocaleString('fr-FR')} m`,
    className: 'etiquette-col',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: '700'
  });

  function marqueurDe(c: ColBiblio): google.maps.Marker {
    let m = marqueurs.get(c.id);
    if (!m) {
      m = new google.maps.Marker({ position: c, icon: icone(c), title: `${c.nom} (${c.alt} m)` });
      m.addListener('click', () => ouvrirCol(c));
      marqueurs.set(c.id, m);
    }
    return m;
  }

  /** Seuls les cols de la zone affichée existent sur la carte (spec 0.7, § 1.1 à 1.3). */
  function dessinerCols() {
    if (!carte) return;
    if (col) {
      grappes?.clearMarkers();
      return;
    }
    const b = carte.getBounds();
    if (!b) return;
    const ne = b.getNorthEast();
    const so = b.getSouthWest();
    const dLat = (ne.lat() - so.lat()) * MARGE_VUE;
    const dLng = (ne.lng() - so.lng()) * MARGE_VUE;
    const dans = (c: ColBiblio, m: number) =>
      c.lat >= so.lat() - dLat * m && c.lat <= ne.lat() + dLat * m && c.lng >= so.lng() - dLng * m && c.lng <= ne.lng() + dLng * m;
    const visibles = cols.filter((c) => dans(c, 1));
    const aLEcran = visibles.filter((c) => dans(c, 0));
    const nommer = new Set(aLEcran.length <= MAX_ETIQUETTES ? aLEcran.map((c) => c.id) : []);
    for (const id of [...avecEtiquette]) {
      if (!nommer.has(id)) {
        marqueurs.get(id)?.setLabel(null);
        avecEtiquette.delete(id);
      }
    }
    const liste = visibles.map((c) => {
      const m = marqueurDe(c);
      if (nommer.has(c.id) && !avecEtiquette.has(c.id)) {
        m.setLabel(etiquette(c));
        avecEtiquette.add(c.id);
      }
      return m;
    });
    if (!grappes) grappes = new MarkerClusterer({ map: carte, markers: [] });
    grappes.clearMarkers(true);
    grappes.addMarkers(liste);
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
    majIcones();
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
      carte.addListener('idle', () => {
        const c = carte!.getCenter();
        if (c && !col) localStorage.setItem(CLE_VUE, JSON.stringify({ lat: c.lat(), lng: c.lng(), zoom: carte!.getZoom() }));
        dessinerCols();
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
    } catch (e) {
      erreurCarte = e instanceof Error ? e.message : String(e);
    }
    // Sans carte (clé absente, réseau), les cols restent cherchables par leur nom.
    await recharger();
    if (colAOuvrir) {
      ouvrirCol(colAOuvrir);
      onColOuvert?.();
    }
  });

  onDestroy(() => {
    annulation?.abort();
    grappes?.clearMarkers();
    effacerCalques();
  });

  // Favoris, cols faits et parcours prêts : icônes à jour
  $effect(() => {
    void app.marques.favoris.length;
    void faits;
    void colDesParcours;
    if (carte) majIcones();
  });

  // --- Calques de la sortie (versants, départ, arrivée)
  function effacerCalques() {
    calques.forEach((c) => c.setMap(null));
    calques = [];
  }
  function ligne(path: google.maps.LatLngLiteral[], couleur: string, epaisseur: number, z = 1, pointille = false, clic?: () => void) {
    const l = new google.maps.Polyline({
      path,
      map: carte,
      strokeColor: couleur,
      strokeWeight: epaisseur,
      strokeOpacity: pointille ? 0 : 0.95,
      zIndex: z,
      clickable: !!clic,
      icons: pointille ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: couleur, scale: epaisseur / 1.5 }, offset: '0', repeat: '16px' }] : undefined
    });
    if (clic) l.addListener('click', clic);
    calques.push(l);
  }
  function repere(position: google.maps.LatLngLiteral, dessin: string, taille: number, z: number, label?: google.maps.MarkerLabel, clic?: () => void) {
    const m = new google.maps.Marker({
      position,
      map: carte,
      zIndex: z,
      clickable: !!clic,
      label,
      icon: {
        url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${taille}" height="${taille}">${dessin}</svg>`),
        scaledSize: new google.maps.Size(taille, taille),
        anchor: new google.maps.Point(taille / 2, taille / 2),
        labelOrigin: new google.maps.Point(taille / 2, taille + 12)
      }
    });
    if (clic) m.addListener('click', clic);
    calques.push(m);
  }
  function cadrer(points: google.maps.LatLngLiteral[]) {
    if (!carte || !points.length) return;
    const b = new google.maps.LatLngBounds();
    points.forEach((p) => b.extend(p));
    const bas = Math.round(window.innerHeight * (window.innerHeight < 900 ? 0.4 : 0.5));
    carte.fitBounds(b, { top: 90, left: 40, right: 40, bottom: bas });
  }

  const couleurVersant = (v: VersantBiblio) => COULEURS_DIFFICULTE[classeDifficulte(v.fiets)];
  const etiquetteVersant = (i: number, v: VersantBiblio): google.maps.MarkerLabel => ({
    text: `Versant de ${noms[i]} · ${Math.round(v.longueur_m / 1000)} km · ${Math.round(v.pente_moyenne)} %`,
    className: 'etiquette-versant',
    color: '#ffffff',
    fontSize: '14px',
    fontWeight: '700'
  });
  const pointPied = (couleur: string) => `<circle cx="9" cy="9" r="6" fill="${couleur}" stroke="#10161c" stroke-width="3"/>`;

  /** Ce que montre la carte à chaque étape (spec 0.7, § 2). */
  function dessinerSelection() {
    if (!carte) return;
    effacerCalques();
    if (!col || !versants) return;
    repere(col, '<circle cx="11" cy="11" r="8" fill="#f4f6f8" stroke="#10161c" stroke-width="3"/>', 22, 3000);
    if (etape === 'resume' && sortie) {
      const vm = versants[sortie.montee];
      ligne(traceVersant(vm), couleurVersant(vm), 7, 2);
      let arrivee = vm.pied;
      if (sortie.descente !== null) {
        const vd = versants[sortie.descente];
        ligne(traceVersant(vd), couleurVersant(vd), 7, 2);
        arrivee = vd.pied;
      } else arrivee = col;
      repere(vm.pied, '<circle cx="12" cy="12" r="9" fill="#3fa564" stroke="#fff" stroke-width="3"/>', 24, 2500, {
        text: 'Départ', className: 'etiquette-versant', color: '#ffffff', fontSize: '13px', fontWeight: '700'
      });
      if (sortie.descente !== null) {
        repere(arrivee, '<rect x="3" y="3" width="18" height="18" rx="4" fill="#f4f6f8" stroke="#10161c" stroke-width="3"/>', 24, 2500, {
          text: 'Arrivée', className: 'etiquette-versant', color: '#ffffff', fontSize: '13px', fontWeight: '700'
        });
      }
      return;
    }
    versants.forEach((v, i) => {
      const estMontee = i === montee;
      if (etape === 'versant' && !estMontee) return;
      const pointille = etape === 'descente' && !estMontee;
      const choisir = etape === 'col' ? () => choisirVersant(i) : etape === 'descente' && !estMontee ? () => choisirDescente(i) : undefined;
      ligne(traceVersant(v), couleurVersant(v), estMontee ? 8 : 6, estMontee ? 2 : 1, pointille, choisir);
      const label = etape === 'descente' && estMontee
        ? { text: `Montée : ${noms[i]}`, className: 'etiquette-versant', color: '#ffffff', fontSize: '13px', fontWeight: '700' }
        : etiquetteVersant(i, v);
      repere(v.pied, pointPied(couleurVersant(v)), 18, 2000, label, choisir);
    });
  }
  $effect(() => {
    void [col, versants, etape, montee, descente, sortie, noms];
    dessinerSelection();
  });

  // --- Étape 1 : la fiche du col
  function fermerFiche() {
    annulation?.abort();
    col = null;
    versants = null;
    etape = 'col';
    montee = null;
    descente = null;
    pret = null;
    erreur = null;
    generation = null;
    effacerCalques();
    dessinerCols();
  }

  function ouvrirCol(c: ColBiblio) {
    fermerFiche();
    texte = '';
    resultatsAilleurs = null;
    col = c;
    dessinerCols(); // les autres cols disparaissent
    tache('Chargement du col…', async () => {
      const e = await entreeDe(c);
      versants = e.v;
      cadrerCol();
    });
  }

  function cadrerCol() {
    if (!col) return;
    const pts = [col as google.maps.LatLngLiteral, ...(versants ?? []).flatMap((x) => traceVersant(x))];
    if (pts.length > 1) cadrer(pts);
    else carte?.panTo(col);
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
    dessinerCols();
    carte?.panTo(c);
    carte?.setZoom(11);
    tache('Calcul des versants…', async () => {
      const montees = await proposerMontees(l, (et, fait, total) => {
        attente = total > 1 ? `${et} ${fait}/${total}…` : `${et}…`;
      });
      versants = montees.map(monteeEnVersant);
      if (col && versants.length) col = { ...col, alt: col.alt || Math.max(...montees.map((m) => m.sommet.altitude ?? 0)) };
      cadrerCol();
    });
  }

  const chercherAilleurs = () =>
    tache('Recherche du col…', async () => {
      resultatsAilleurs = await chercherCol(texte);
    });

  // --- Étapes 2 à 4
  function choisirVersant(i: number) {
    montee = i;
    descente = null;
    etape = 'versant';
    erreur = null;
    cadrer(traceVersant(versants![i]));
  }
  function faireLaMontee() {
    descente = null;
    etape = 'resume';
    cadrer(traceVersant(versants![montee!]));
  }
  function redescendre() {
    descente = null;
    etape = 'descente';
    cadrerCol();
  }
  function choisirDescente(i: number) {
    if (i === montee) return;
    descente = i;
    etape = 'resume';
    cadrer([...traceVersant(versants![montee!]), ...traceVersant(versants![i])]);
  }
  function retour() {
    erreur = null;
    if (etape === 'resume') {
      if (descente !== null) {
        descente = null;
        etape = 'descente';
        cadrerCol();
      } else {
        etape = 'versant';
        cadrer(traceVersant(versants![montee!]));
      }
    } else if (etape === 'descente') {
      etape = 'versant';
      cadrer(traceVersant(versants![montee!]));
    } else {
      etape = 'col';
      montee = null;
      cadrerCol();
    }
  }

  // --- Génération (spec 0.7, § 3)
  async function generer() {
    if (!col || !versants || !sortie) return;
    const s = sortie;
    const c = $state.snapshot(col);
    const vs = $state.snapshot(versants);
    erreur = null;
    annulation = new AbortController();
    const signal = annulation.signal;
    generation = { fait: 0, total: 1, debut: Date.now() };
    try {
      const completes = (await tracesCompletes(c)) ?? vs.map((v) => v.trace);
      const troncon = (i: number, sens: 'montee' | 'descente'): TronconVersant => ({
        trace: decoderPolyligne(completes[i] ?? vs[i].trace),
        profil: [...vs[i].profil],
        sens
      });
      const troncons = [troncon(s.montee, 'montee'), ...(s.descente !== null ? [troncon(s.descente, 'descente')] : [])];
      const p = await preparerDepuisVersants(
        { id: `col-${Date.now()}`, nom: c.nom, sous_titre: s.sous_titre },
        troncons,
        CLE_GOOGLE,
        (_et, fait, total) => {
          if (generation) generation = { ...generation, fait, total };
        },
        signal
      );
      const complet: Parcours = { ...p, colId: c.id, aller_retour: false };
      await ecrireParcoursLocal(complet);
      pret = complet;
      await recharger();
    } catch (e) {
      if (!signal.aborted) erreur = e instanceof Error ? e.message : String(e);
    } finally {
      generation = null;
      annulation = null;
    }
  }
  function annulerGeneration() {
    annulation?.abort();
  }
  let restant = $derived.by(() => {
    if (!generation || generation.fait < 40) return 'calcul du temps restant…';
    const ecoule = (Date.now() - generation.debut) / 1000;
    const s = (ecoule / generation.fait) * (generation.total - generation.fait);
    return s < 60 ? 'moins d’une minute' : `environ ${Math.ceil(s / 60)} min`;
  });

  function rouler(p: Parcours) {
    if (!sourcePrete) {
      erreur = 'Connecte d’abord le capteur (en haut), ou active le mode simulation dans les réglages.';
      return;
    }
    pleinEcran();
    onDemarrer(p);
  }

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
            déjà monté
          </label>
          <button class="fermer" aria-label="Fermer" onclick={fermerFiche}>✕</button>
        </div>
      </div>

      {#if attente}<p class="attente">{attente}</p>{/if}
      {#if erreur}<p class="erreur">{erreur}</p>{/if}

      {#if generation}
        <div class="generation">
          <p><strong>Génération du parcours</strong> · {restant}</p>
          <div class="barre" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round((generation.fait / generation.total) * 100)}>
            <span style:width="{(generation.fait / generation.total) * 100}%"></span>
          </div>
          <p class="petit">Photos Street View : {generation.fait} / {generation.total}</p>
          <div class="boutons"><button class="bouton secondaire" onclick={annulerGeneration}>Annuler</button></div>
        </div>
      {:else if pret}
        <div class="pret">
          <p><strong>{pret.nom}</strong>, {pret.sous_titre}, est prêt : {km(pret.longueur_m)} km, {pret.denivele_positif_m} m de montée.</p>
          {#each pret.avertissements ?? [] as a (a)}<p class="petit">{a}</p>{/each}
          <div class="boutons">
            <button class="bouton" onclick={() => rouler(pret!)}>Rouler maintenant</button>
            <button class="bouton secondaire" onclick={fermerFiche}>Plus tard</button>
          </div>
        </div>
      {:else if versants && etape === 'resume' && sortie}
        <button class="lien" onclick={retour}>← Retour</button>
        <h3>{sortie.titre}</h3>
        <p class="synthese">
          <strong>{km(sortie.distance_m)} km</strong> · {sortie.denivele_m} m de montée{sortie.duree_s ? ` · environ ${dureeTexte(sortie.duree_s)}` : ''}
        </p>
        <div class="boutons">
          <button class="bouton secondaire" onclick={retour}>← Retour</button>
          <button class="bouton" disabled={!!attente || !CLE_GOOGLE} onclick={generer}>Générer le parcours</button>
        </div>
      {:else if versants && etape === 'descente' && montee !== null}
        <button class="lien" onclick={retour}>← Retour</button>
        <h3>Redescendre par…</h3>
        <p class="petit">Montée par {noms[montee]}. Touche le versant de descente sur la carte ou ci-dessous.</p>
        <div class="liste">
          {#each versants as v, i (v.trace)}
            {#if i !== montee}
              <button class="ligne-choix" onclick={() => choisirDescente(i)}>
                <span class="pastille-couleur" style:background={couleurVersant(v)}></span>
                <span class="texte"><strong>Versant de {noms[i]}</strong><small>{km(v.longueur_m)} km de descente</small></span>
              </button>
            {/if}
          {/each}
        </div>
      {:else if versants && etape === 'versant' && montee !== null}
        {@const v = versants[montee]}
        <button class="lien" onclick={retour}>← Retour</button>
        <h3>Versant de {noms[montee]}</h3>
        <p class="petit">{km(v.longueur_m)} km · {v.denivele_m} m de montée · {pct(v.pente_moyenne)} % de moyenne · {pct(v.pente_max)} % max · {classeDifficulte(v.fiets).toLowerCase()}</p>
        <div class="profil-versant"><Profil points={profilVersant(v)} hauteur={50} /></div>
        <div class="boutons">
          <button class="bouton" onclick={faireLaMontee}>Faire la montée</button>
          {#if versants.length > 1}<button class="bouton secondaire" onclick={redescendre}>Redescendre par un autre versant</button>{/if}
        </div>
      {:else if versants}
        {#if parcoursDuCol.length}
          <h3>Parcours prêts</h3>
          <div class="liste">
            {#each parcoursDuCol as p (p.id)}
              <div class="ligne-choix">
                <span class="pastille-couleur" style:background={BLEU_PARCOURS}></span>
                <span class="texte"><strong>{p.sous_titre || p.nom}</strong><small>{km(p.longueur_m)} km · {p.denivele_positif_m} m de montée</small></span>
                <button class="bouton petit-bouton" onclick={() => rouler(p)}>Rouler</button>
              </div>
            {/each}
          </div>
        {/if}
        {#if !versants.length}
          <p class="petit">Aucun versant goudronné d'au moins 3 km et 150 m de dénivelé n'a été trouvé.</p>
        {:else}
          <p class="petit">Touche un versant sur la carte{parcoursDuCol.length ? ' pour créer un autre parcours' : ''}.</p>
          <div class="liste">
            {#each versants as v, i (v.trace)}
              <button class="ligne-choix" onclick={() => choisirVersant(i)}>
                <span class="pastille-couleur" style:background={couleurVersant(v)}></span>
                <span class="texte">
                  <strong>Versant de {noms[i]}</strong>
                  <small>{km(v.longueur_m)} km · {pct(v.pente_moyenne)} % · {classeDifficulte(v.fiets).toLowerCase()}</small>
                </span>
              </button>
            {/each}
          </div>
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
  .petit-bouton { min-height: 48px; padding: 0 14px; font-size: 16px; }
  .synthese { font-size: 18px; margin: 6px 0 0; }
  .boutons { display: flex; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
  .attente { color: #7db8ea; font-size: 17px; margin: 10px 0 0; }
  .erreur { color: #ffb3ad; font-size: 17px; margin: 10px 0 0; }
  .petit { color: var(--doux); font-size: 15px; margin: 8px 0 0; }
  .pret p { font-size: 18px; }
  .lien { background: none; text-decoration: underline; color: var(--doux); font-size: 15px; padding: 10px 0 0; }
  :global(.etiquette-versant) { background: rgba(16, 22, 28, 0.88); padding: 3px 8px; border-radius: 8px; white-space: nowrap; }
  .profil-versant { margin-top: 6px; }
  .generation { margin-top: 10px; }
  .generation p { margin: 0 0 8px; font-size: 17px; }
  .barre { height: 12px; border-radius: 6px; background: #26313b; overflow: hidden; }
  .barre span { display: block; height: 100%; background: #3a86c8; transition: width 0.4s; }
  /* Téléphone : la fiche tient sur un tiers de l'écran (spec 0.7, § 2) */
  @media (max-height: 900px) and (max-width: 700px), (max-height: 500px) {
    .panneau { max-height: 36vh; padding: 12px 16px; left: 8px; right: 8px; bottom: 8px; }
    .entete h2 { font-size: 21px; }
    .entete p { font-size: 14px; }
    .etoile { font-size: 26px; }
    .fait { font-size: 14px; }
    h3 { margin: 8px 0 4px; font-size: 18px; }
    .ligne-choix { padding: 8px 10px; }
    .ligne-choix strong { font-size: 16px; }
    .ligne-choix small { font-size: 14px; }
    .synthese { font-size: 16px; }
    .boutons { margin-top: 8px; gap: 8px; }
    .boutons .bouton { padding: 10px 14px; font-size: 16px; min-height: 44px; }
    .profil-versant :global(svg) { height: 34px !important; }
  }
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
