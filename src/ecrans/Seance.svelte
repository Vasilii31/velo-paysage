<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { Parcours } from '../lib/parcours';
  import { indexA } from '../lib/parcours';
  import { Annonceur, vitesse } from '../lib/effort';
  import { Nettete, nombreAvance, occurrences, planifier, rangA, zoomDe, AVANCE_MAX } from '../lib/photos';
  import { trousDeCouverture, TROU_M } from '../lib/preparation';
  import { SourceSimulee } from '../lib/cadence';
  import { bip, chargerGoogleMaps, garderEcranAllume, libererEcran } from '../lib/appareil';
  import { Compteur, comparer, ecartCourse, ecartTexte, estEnregistrable, dureeTexte, positionA, reference, tempsA, type Sortie } from '../lib/sorties';
  import { etoilesSemaine } from '../lib/sorties';
  import { colsGravis } from '../lib/cols';
  import { chargerIndex } from '../lib/biblio';
  import type { ColBiblio } from '../lib/bibliotheque';
  import { distance } from '../lib/geo';
  import { app } from '../etat.svelte';
  import { donnees } from '../donnees.svelte';
  import Etoiles from '../composants/Etoiles.svelte';

  /** fantome : undefined = meilleur temps du compte (par défaut), null = personne (spec 0.8, § 2.3). */
  let { parcours, fantome: fantomeChoisi = undefined, onQuitter }: { parcours: Parcours; fantome?: Sortie | null; onQuitter: (message?: string) => void } =
    $props();

  // La séance porte sur un seul parcours : on lit sa valeur initiale volontairement.
  // svelte-ignore state_referenced_locally
  const P = parcours;
  const pts = P.points;
  const reglages = app.reglages;
  const NIVEAU_ECHAUFFEMENT_INITIAL = 3;
  const source = app.source();
  const simulee = source instanceof SourceSimulee ? source : null;
  let annonceur = new Annonceur(pts, reglages);
  const compteur = new Compteur();
  let bravo = $state<string | null>(null);
  let enregistree = false;
  const total = P.longueur_m;
  const trous = trousDeCouverture(P, TROU_M);

  // --- Photos (spec 0.4, § 1) : un panorama visible et jusqu'à 3 cachés qui préchargent les suivantes.
  // Chaque passage devant une photo a son rang (une même photo peut revenir en aller-retour).
  const occ = occurrences(pts);
  const nbEmplacements = 1 + (reglages.photosAvance > 0 ? reglages.photosAvance : AVANCE_MAX);
  interface Emplacement {
    div: HTMLDivElement | null;
    pano: google.maps.StreetViewPanorama | null;
    rang: number | null;
    trouveeA: number | null; // instant où Google a trouvé la photo (null : en cours)
    demandeeA: number;
  }
  const emp: Emplacement[] = Array.from({ length: nbEmplacements }, () => ({
    div: null,
    pano: null,
    rang: null,
    trouveeA: null,
    demandeeA: 0
  }));
  const nettete = new Nettete();
  let arreterObservation = () => {};
  let visible = $state(0);
  let enFondu = $state(false);
  let ancien = -1; // emplacement qui s'efface pendant le fondu
  let montrees = $state(0); // indicateur de simulation (spec 0.5, R6) : photos montrées en roulant
  let manquees = $state(0); // photos passées sans être montrées en roulant
  let apresSaut = false; // la bascule qui suit un saut de simulation ne compte pas
  const fondu = reglages.dureeFondu;
  const zoomMax = reglages.zoomPhotos / 100;

  let d = $state(0);
  let v = $state(0);
  let cadence = $state(0);
  let niveau = $state(reglages.echauffement ? NIVEAU_ECHAUFFEMENT_INITIAL : reglages.niveauPlat);
  let pente = $state(0);
  let annonce = $state<{ niveau: number; ecart: number; resteS: number } | null>(null);
  let enPause = $state(true);
  let capteurPerdu = $state(false);
  let termine = $state(false);
  let erreur = $state<string | null>(null);
  let cadenceSimulee = $state(0);
  let trou = $state<{ de: number; a: number } | null>(null);

  // --- Échauffement (spec 0.8, § 5.1) : 5 min au niveau 3 avant le départ, temps de pédalage.
  const DUREE_ECHAUFFEMENT_S = 300;
  const NIVEAU_ECHAUFFEMENT = 3;
  const ZOOM_ECHAUFFEMENT = 0.12; // la première photo s'approche doucement pendant l'échauffement
  let echauffement = $state(!!reglages.echauffement);
  let echauffe = $state(0); // secondes pédalées pendant l'échauffement
  let finEchauffementMs = 0; // le zoom de l'échauffement se résorbe en 3 s après le départ
  let zoomEchauffementFin = 0;
  function passerEchauffement() {
    if (!echauffement) return;
    echauffement = false;
    finEchauffementMs = performance.now();
    zoomEchauffementFin = ZOOM_ECHAUFFEMENT * Math.min(1, echauffe / DUREE_ECHAUFFEMENT_S);
    annonceur = new Annonceur(pts, reglages);
    // Le niveau du début est annoncé comme un changement habituel.
    const debut = annonceur.maj(0, 0, 0).niveau;
    if (debut !== niveau) {
      montrerRepere(`C'est parti : niveau ${debut}`);
      if (reglages.son) bip();
    } else montrerRepere("C'est parti !");
    niveau = debut;
  }
  function zoomEchauffement(maintenant: number): number {
    if (echauffement) return ZOOM_ECHAUFFEMENT * Math.min(1, echauffe / DUREE_ECHAUFFEMENT_S);
    if (!zoomEchauffementFin) return 0;
    const f = Math.min(1, (maintenant - finEchauffementMs) / 3000);
    return zoomEchauffementFin * (1 - f * f * (3 - 2 * f));
  }
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // --- Capteur (spec 0.8, § 5.4) : messages si aucune mesure n'arrive au début de la séance.
  let premiereMesure = false;
  let messageCapteur = $state<0 | 1 | 2>(0);
  async function reessayerCapteur() {
    debutMs = performance.now();
    messageCapteur = 0;
    await app.connecterCapteur();
  }

  // --- Fin de séance (spec 0.8, § 5.5)
  let etoilesAvant = $state(0);
  let etoilesApres = $state(0);
  let nouveauxCols = $state<string[]>([]);
  let colsBiblio: ColBiblio[] = [];

  // --- Repères de progression et compte à rebours (spec 0.5, R7)
  let repere = $state<string | null>(null);
  let finRepere = 0;
  const reperes: { d: number; texte: string }[] = [
    { d: total / 4, texte: 'Un quart du parcours' },
    { d: total / 2, texte: 'Mi-parcours' },
    { d: (total * 3) / 4, texte: 'Trois quarts du parcours' }
  ];
  if (total > 1500) reperes.push({ d: total - 1000, texte: 'Arrivée dans 1 km' });
  // Sommet du col avant la fin (aller-retour, boucle) : il a ses propres annonces.
  const iSommet = pts.reduce((m, p, i) => (p.alt > pts[m].alt ? i : m), 0);
  const dSommet = pts[iSommet].d;
  if (P.colId && dSommet < total - 1000 && dSommet > 1500) {
    reperes.push({ d: dSommet - 1000, texte: 'Sommet dans 1 km' }, { d: dSommet, texte: 'Sommet !' });
  }
  reperes.sort((a, b) => a.d - b.d);
  let prochainRepere = 0;
  function montrerRepere(texte: string) {
    repere = texte;
    finRepere = performance.now() + 5000;
  }
  let rebours = $derived(total - d <= 1000 && !termine ? Math.max(100, Math.ceil((total - d) / 100) * 100) : null);

  // --- Course contre son meilleur temps (spec 0.5, R8)
  const CLE_COURSE = 'velo.course.v1';
  let ref = $state<Sortie | null>(null);
  let courseCochee = $state(localStorage.getItem(CLE_COURSE) !== 'non');
  let courseActive = $state(false);
  let demarre = $state(false);
  let decalage = 0; // simulation : après un saut, l'écart repart de zéro
  let ecart = $state(0);
  let dFantome = $state(0);
  let devant: boolean | null = null;
  function cocherCourse(ev: Event) {
    courseCochee = (ev.currentTarget as HTMLInputElement).checked;
    localStorage.setItem(CLE_COURSE, courseCochee ? 'oui' : 'non');
  }

  // --- Téléphone (spec 0.7, § 4) : mode compact, éléments repliables, outils de test dans un menu
  const CLE_REPLIS = 'velo.replis.v1';
  let hauteurEcran = $state(window.innerHeight);
  let compact = $derived(hauteurEcran < 500);
  let replis = $state<{ valeurs: boolean; profil: boolean }>(lireReplis());
  let outilsOuverts = $state(false);
  function lireReplis(): { valeurs: boolean; profil: boolean } {
    try {
      const r = JSON.parse(localStorage.getItem(CLE_REPLIS) ?? 'null');
      if (r && typeof r === 'object') return { valeurs: !!r.valeurs, profil: !!r.profil };
    } catch {
      /* rien */
    }
    return { valeurs: false, profil: false };
  }
  function replier(quoi: 'valeurs' | 'profil', etat: boolean) {
    replis = { ...replis, [quoi]: etat };
    localStorage.setItem(CLE_REPLIS, JSON.stringify(replis));
  }

  // --- Mini-carte (spec 0.2, Q4)
  let miniVisible = $state(reglages.miniCarte);
  let conteneurCarte = $state<HTMLDivElement | null>(null);
  let carte: google.maps.Map | null = null;
  let faite: google.maps.Polyline | null = null;
  let point: google.maps.Marker | null = null;
  let fantome: google.maps.Marker | null = null;

  /** Icône de cycliste pour la mini-carte (rond de couleur, vélo blanc). */
  function iconeCycliste(couleur: string): google.maps.Icon {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">` +
      `<circle cx="20" cy="20" r="18" fill="${couleur}" stroke="#fff" stroke-width="2.5"/>` +
      `<g fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">` +
      `<circle cx="12.5" cy="24.5" r="4.5"/><circle cx="27.5" cy="24.5" r="4.5"/>` +
      `<path d="M12.5 24.5l5-8h7l3 8M17.5 16.5l3.5 8h-8.5M23 13h3"/></g>` +
      `<circle cx="21" cy="11" r="2" fill="#fff"/></svg>`;
    return {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
      scaledSize: new google.maps.Size(34, 34),
      anchor: new google.maps.Point(17, 17)
    };
  }
  let derniereMajCarte = 0;

  let minuterie: ReturnType<typeof setInterval> | null = null;
  let precedentMs = 0;
  let debutMs = 0;

  const altMin = Math.min(...pts.map((p) => p.alt));
  const altMax = Math.max(...pts.map((p) => p.alt));
  const L = 1000;
  const H = 120;
  const xProfil = (dist: number) => (dist / total) * L;
  const yProfil = (alt: number) => H - 6 - ((alt - altMin) / Math.max(10, altMax - altMin)) * (H - 12);
  const cheminProfil =
    `M0 ${H} ` + pts.filter((_, i) => i % 5 === 0).map((p) => `L${xProfil(p.d).toFixed(1)} ${yProfil(p.alt).toFixed(1)}`).join(' ') + ` L${L} ${H} Z`;

  function couleur(n: number): string {
    if (n > reglages.niveauPlat) return 'var(--orange)';
    if (n < reglages.niveauPlat) return 'var(--bleu)';
    return 'var(--vert)';
  }

  function charger(k: number, rang: number) {
    const e = emp[k];
    if (!e.pano || !occ[rang]) return;
    e.rang = rang;
    e.trouveeA = null;
    e.demandeeA = performance.now();
    e.pano.setPano(occ[rang].pano);
    e.pano.setPov({ heading: occ[rang].cap, pitch: 0 });
  }

  function basculer(k: number) {
    enFondu = true;
    ancien = visible;
    visible = k;
    setTimeout(() => {
      enFondu = false;
      ancien = -1;
    }, fondu * 1000 + 50);
  }

  function estNette(e: Emplacement, t: number): boolean {
    if (e.rang === null) return false;
    // Photo introuvable ou réseau muet : au bout de 5 s on la considère comme chargée.
    if (e.trouveeA === null) return t - e.demandeeA > 5000;
    return nettete.nette(occ[e.rang].pano, e.trouveeA, t);
  }

  function majPanorama() {
    if (!occ.length || emp.some((e) => !e.pano)) return;
    const t = performance.now();
    const cible = rangA(occ, d);
    const avance = nombreAvance(v, reglages.photosAvance, occ, cible);
    const etats = emp.map((e) => ({ rang: e.rang, nette: estNette(e, t) }));
    const plan = planifier(etats, visible, ancien >= 0 ? [ancien] : [], enFondu, cible, avance, occ.length);
    if (plan.afficher !== null) {
      if (apresSaut) apresSaut = false;
      else {
        montrees += 1;
        manquees += plan.sautees;
      }
      basculer(plan.afficher);
    }
    for (const c of plan.charger) charger(c.emplacement, c.rang);
  }

  // Zoom avant continu, animé à chaque image de l'écran (spec 0.7, § 4.6) : entre deux calculs de la
  // séance (toutes les 100 ms), la distance est prolongée d'après la vitesse, sans transition CSS.
  // Pendant le fondu, l'ancienne photo continue de zoomer, la nouvelle part de 1.
  let image = 0;
  let dernierTic = 0;
  const echellesAffichees = new Array<number>(nbEmplacements).fill(-1);
  function animerZoom() {
    image = requestAnimationFrame(animerZoom);
    const maintenant = performance.now();
    const dAffiche = termine ? d : Math.min(total, d + v * Math.min(0.25, (maintenant - dernierTic) / 1000));
    const extra = zoomEchauffement(maintenant);
    emp.forEach((e, k) => {
      const base = zoomMax && (k === visible || k === ancien) ? zoomDe(occ, e.rang, dAffiche, zoomMax) : 1;
      const ech = k === visible ? base * (1 + extra) : base;
      if (!e.div || Math.abs(ech - echellesAffichees[k]) < 0.0001) return;
      echellesAffichees[k] = ech;
      // Couche graphique à part, agrandie par la carte graphique sans recalage au pixel (spec 0.8, § 5.2).
      e.div.style.transform = `translate3d(0, 0, 0) scale3d(${ech.toFixed(5)}, ${ech.toFixed(5)}, 1)`;
    });
  }

  function majCarte(force = false) {
    if (!carte || !faite || !point) return;
    const maintenant = performance.now();
    if (!force && maintenant - derniereMajCarte < 1000) return;
    derniereMajCarte = maintenant;
    const i = indexA(pts, d);
    faite.setPath(pts.slice(0, i + 1).filter((_, j) => j % 3 === 0 || j === i));
    point.setPosition(pts[i]);
    if (courseActive) {
      if (!fantome) fantome = new google.maps.Marker({ map: carte, icon: iconeCycliste('#9aa6b2'), zIndex: 1 });
      fantome.setPosition(pts[indexA(pts, dFantome)]);
    }
  }

  async function creerCarte() {
    if (carte || !conteneurCarte) return;
    await chargerGoogleMaps();
    carte = new google.maps.Map(conteneurCarte, {
      mapTypeId: 'terrain',
      disableDefaultUI: true,
      gestureHandling: 'none',
      keyboardShortcuts: false,
      clickableIcons: false
    });
    const b = new google.maps.LatLngBounds();
    pts.forEach((p, i) => i % 10 === 0 && b.extend(p));
    b.extend(pts[pts.length - 1]);
    carte.fitBounds(b, 12);
    new google.maps.Polyline({
      path: pts.filter((_, i) => i % 3 === 0),
      map: carte,
      strokeColor: '#ffffff',
      strokeWeight: 4
    });
    faite = new google.maps.Polyline({ path: [], map: carte, strokeColor: '#3fa564', strokeWeight: 5 });
    if (courseActive) {
      fantome = new google.maps.Marker({ position: pts[0], map: carte, icon: iconeCycliste('#9aa6b2'), zIndex: 1 });
    }
    point = new google.maps.Marker({ position: pts[0], map: carte, icon: iconeCycliste('#3a86c8'), zIndex: 2 });
    majCarte(true);
  }

  function basculerMiniCarte() {
    miniVisible = !miniVisible;
    app.majReglages({ ...app.reglages, miniCarte: miniVisible });
  }

  $effect(() => {
    if (miniVisible && conteneurCarte) creerCarte().catch(() => {});
  });

  function tic() {
    const maintenant = performance.now();
    const dt = Math.min(0.5, (maintenant - precedentMs) / 1000);
    precedentMs = maintenant;
    dernierTic = maintenant;
    const t = (maintenant - debutMs) / 1000;

    if (simulee) simulee.valeur = cadenceSimulee;
    capteurPerdu = !simulee && source?.etat() !== 'connecte';
    cadence = source ? source.cadence(maintenant) : 0;
    if (cadence > 0) premiereMesure = true;
    messageCapteur = simulee || premiereMesure || capteurPerdu ? 0 : t > 30 ? 2 : t > 10 ? 1 : 0;
    pente = pts[indexA(pts, d)].pente;

    if (echauffement) {
      v = 0;
      enPause = cadence === 0;
      niveau = NIVEAU_ECHAUFFEMENT;
      if (cadence > 0) echauffe += dt;
      if (echauffe >= DUREE_ECHAUFFEMENT_S) passerEchauffement();
      return;
    }
    v = vitesse(cadence, pente, reglages);
    enPause = v === 0;

    if (!demarre && v > 0) {
      demarre = true;
      courseActive = !!ref && courseCochee;
    }
    if (!termine && v > 0) {
      const avant = pts[indexA(pts, d)].alt;
      const dAvant = d;
      d = Math.min(total, d + v * dt);
      const apres = pts[indexA(pts, d)].alt;
      compteur.ajouter(dt, d - dAvant, apres - avant, cadence, niveau);
      compteur.passer(d);
      if (d >= total) {
        termine = true;
        terminer();
      }
    }
    majPanorama();
    majCarte();
    trou = trous.find((x) => d >= x.de && d < x.a) ?? null;

    // Repères : un bandeau de 5 s à chaque étape franchie.
    while (prochainRepere < reperes.length && d >= reperes[prochainRepere].d) {
      if (!termine) montrerRepere(reperes[prochainRepere].texte);
      prochainRepere++;
    }
    if (repere && maintenant > finRepere) repere = null;

    // Course : position du fantôme, écart, et bandeau quand on passe devant ou derrière.
    if (courseActive && ref) {
      const tc = compteur.duree + decalage;
      dFantome = positionA(ref, tc);
      ecart = ecartCourse(ref, d, tc);
      if (Math.abs(ecart) >= 1 && d > 0) {
        const maintenantDevant = ecart > 0;
        if (devant !== null && maintenantDevant !== devant && !termine) {
          montrerRepere(maintenantDevant ? 'Tu passes devant ton record !' : 'Ton record repasse devant');
        }
        devant = maintenantDevant;
      }
    }

    if (termine) {
      annonce = null; // plus d'annonce une fois arrivé
      return;
    }
    const e = annonceur.maj(d, v, t);
    niveau = e.niveau;
    annonce = e.annonce;
    if (e.vientDeChanger && reglages.son) bip();
  }

  onMount(async () => {
    garderEcranAllume();
    ref = fantomeChoisi === undefined ? reference(donnees.sorties, P.id, !!simulee) : fantomeChoisi;
    chargerIndex()
      .then((i) => (colsBiblio = i.cols))
      .catch(() => {});
    try {
      await chargerGoogleMaps();
      arreterObservation = nettete.observer();
      emp.forEach((e, k) => {
        e.pano = new google.maps.StreetViewPanorama(e.div!, {
          pano: k === 0 && occ[0] ? occ[0].pano : undefined,
          pov: { heading: occ[0]?.cap ?? 0, pitch: 0 },
          disableDefaultUI: true,
          clickToGo: false,
          linksControl: false,
          panControl: false,
          zoomControl: false,
          addressControl: false,
          fullscreenControl: false,
          motionTracking: false,
          motionTrackingControl: false,
          showRoadLabels: false,
          scrollwheel: false,
          disableDoubleClickZoom: true
        });
        if (k === 0 && occ[0]) {
          e.rang = 0;
          e.demandeeA = performance.now();
        }
        // Une fois la photo trouvée, on remet l'orientation (Google remet parfois la sienne).
        e.pano.addListener('status_changed', () => {
          if (e.pano?.getStatus() !== google.maps.StreetViewStatus.OK) return;
          const rang = e.rang;
          setTimeout(() => {
            if (e.rang !== rang || rang === null) return;
            e.pano?.setPov({ heading: occ[rang].cap, pitch: 0 });
            e.trouveeA = performance.now();
          }, 150);
        });
      });
    } catch (err) {
      erreur = err instanceof Error ? err.message : String(err);
    }
    precedentMs = debutMs = performance.now();
    minuterie = setInterval(tic, 100);
    image = requestAnimationFrame(animerZoom);
    window.addEventListener('keydown', clavier);
  });

  onDestroy(() => {
    if (minuterie) clearInterval(minuterie);
    cancelAnimationFrame(image);
    arreterObservation();
    window.removeEventListener('keydown', clavier);
    libererEcran();
  });

  /** Enregistre la sortie (pas en simulation) ; renvoie le texte du résultat. */
  /** Cols gravis pendant la sortie (spec 0.8, § 6.1) : sommet atteint, ou balade passée à moins de 100 m. */
  function colsDeLaSortie(): string[] {
    if (P.colId) return d >= dSommet - 30 ? [P.colId] : [];
    const res = new Set<string>();
    const fin = indexA(pts, d);
    const proches = colsBiblio.filter((c) => pts.some((p, i) => i <= fin && i % 5 === 0 && Math.abs(p.lat - c.lat) < 0.002 && Math.abs(p.lng - c.lng) < 0.003));
    for (const c of proches) {
      for (let i = 0; i <= fin; i++) {
        if (distance(pts[i], c) <= 100) {
          res.add(c.id);
          break;
        }
      }
    }
    return [...res];
  }

  async function enregistrer(fini: boolean): Promise<Sortie | null> {
    const total15 = compteur.duree + echauffe >= 15 * 60;
    if (enregistree || simulee || !(estEnregistrable(compteur.distance, compteur.duree) || total15)) return null;
    enregistree = true;
    const s: Sortie = { ...compteur.sortie(P, fini), echauffement_s: Math.round(echauffe), cols: colsDeLaSortie() };
    const avant = colsGravis(donnees.sorties, new Map(donnees.catalogue.filter((r) => r.colId).map((r) => [r.id, r.colId!])));
    etoilesAvant = etoilesSemaine(donnees.sorties);
    try {
      await donnees.enregistrerSortie(s);
    } catch {
      return null;
    }
    etoilesApres = etoilesSemaine(donnees.sorties);
    const noms = new Map(colsBiblio.map((c) => [c.id, c.nom]));
    nouveauxCols = (s.cols ?? []).filter((id) => !avant.has(id)).map((id) => noms.get(id) ?? (P.colId === id ? P.nom : 'un col'));
    return s;
  }

  async function terminer() {
    const precedentes = simulee ? [] : donnees.sorties.slice();
    const s = await enregistrer(true);
    if (courseActive && ref) {
      const gain = ref.duree_s - (compteur.duree + decalage);
      bravo = gain > 0 ? `Nouveau record ! ${ecartTexte(gain)} de mieux` : `${ecartTexte(-gain)} de plus que ton record`;
      if (simulee) bravo += ' (simulation, non enregistrée)';
      return;
    }
    if (!s) {
      bravo = simulee ? 'Mode simulation : sortie non enregistrée.' : null;
      return;
    }
    const c = comparer(s, precedentes);
    bravo =
      c.type === 'record'
        ? `Nouveau record ! ${ecartTexte(c.gain_s)} de mieux qu'avant.`
        : c.type === 'premier'
          ? 'Premier passage sur ce parcours.'
          : 'Sortie enregistrée.';
  }

  async function quitter() {
    if (termine) return onQuitter();
    const s = await enregistrer(false);
    if (s && etoilesApres > etoilesAvant) {
      // Séance arrêtée en route mais assez longue : l'étoile de la semaine s'affiche quand même.
      termine = true;
      arretee = true;
      return;
    }
    onQuitter(s ? `${km(s.distance_m)} km en ${dureeTexte(s.duree_s)}, enregistré` : undefined);
  }
  let arretee = $state(false);

  // Simulation : se placer n'importe où sur le parcours (spec 0.3)
  function allerA(dist: number) {
    if (!simulee) return;
    d = Math.max(0, Math.min(total - 1, dist));
    termine = false;
    annonceur = new Annonceur(pts, reglages); // niveau recalculé pour ce point, sans annonce
    // Compteur de photos et course repartent de zéro (spec 0.5, R6 et R8).
    montrees = 0;
    manquees = 0;
    apresSaut = true;
    if (ref) decalage = tempsA(ref, d) - compteur.duree;
    devant = null;
    prochainRepere = reperes.findIndex((r) => r.d > d);
    if (prochainRepere < 0) prochainRepere = reperes.length;
    repere = null;
  }
  function toucherProfil(ev: MouseEvent) {
    const r = (ev.currentTarget as SVGElement).getBoundingClientRect();
    allerA(((ev.clientX - r.left) / r.width) * total);
  }

  // Simulation au clavier : flèche haut / bas = ± 5 tr/min
  function clavier(ev: KeyboardEvent) {
    if (!simulee) return;
    if (ev.key === 'ArrowUp') cadenceSimulee = Math.min(100, cadenceSimulee + 5);
    if (ev.key === 'ArrowDown') cadenceSimulee = Math.max(0, cadenceSimulee - 5);
  }

  // « Quitter » : appui long de 1 s
  let appuiQuitter: ReturnType<typeof setTimeout> | null = null;
  let quitterEnCours = $state(false);
  function debutQuitter() {
    quitterEnCours = true;
    appuiQuitter = setTimeout(quitter, 1000);
  }
  function finQuitter() {
    quitterEnCours = false;
    if (appuiQuitter) clearTimeout(appuiQuitter);
  }

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const duree = (s: number) => `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, '0')} s`;
  const appuis = (e: number) => (e > 0 ? `+${e}` : `−${-e}`);
  const ecartCourt = (s: number) => {
    const a = Math.round(Math.abs(s));
    return a >= 60 ? `${Math.floor(a / 60)} min ${String(a % 60).padStart(2, '0')} s` : `${a} s`;
  };
</script>

{#snippet velo()}
  <svg viewBox="0 0 40 40" aria-hidden="true">
    <circle cx="20" cy="20" r="18" fill="currentColor" stroke="#fff" stroke-width="2.5" />
    <g fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12.5" cy="24.5" r="4.5" /><circle cx="27.5" cy="24.5" r="4.5" />
      <path d="M12.5 24.5l5-8h7l3 8M17.5 16.5l3.5 8h-8.5M23 13h3" />
    </g>
    <circle cx="21" cy="11" r="2" fill="#fff" />
  </svg>
{/snippet}

<svelte:window onresize={() => (hauteurEcran = window.innerHeight)} />

<div class="seance" class:compact>
  {#each emp as _, k (k)}
    <div
      class="panorama"
      class:visible={visible === k}
      style:transition="opacity {fondu}s ease"
      bind:this={emp[k].div}
    ></div>
  {/each}

  <button
    class="quitter"
    class:actif={quitterEnCours}
    onpointerdown={debutQuitter}
    onpointerup={finQuitter}
    onpointerleave={finQuitter}
    onpointercancel={finQuitter}
    oncontextmenu={(e) => e.preventDefault()}
  >
    Quitter <small>(rester appuyé)</small>
  </button>
  {#if simulee}
    <button class="outils" aria-label="Outils de test" aria-expanded={outilsOuverts} onclick={() => (outilsOuverts = !outilsOuverts)}>⋯</button>
    {#if outilsOuverts}
      <div class="menu-outils">
        <label class="simulation">
          Cadence simulée : {cadenceSimulee}
          <input type="range" min="0" max="100" step="5" bind:value={cadenceSimulee} />
        </label>
        <div class="sauts">
          <button class="saut" onclick={() => allerA(d - 1000)}>−1 km</button>
          <button class="saut" onclick={() => allerA(d + 1000)}>+1 km</button>
          <button class="saut" onclick={() => (outilsOuverts = false)}>Fermer</button>
        </div>
        <div class="indicateur">Photos montrées : {montrees} · manquées : {manquees}</div>
      </div>
    {/if}
  {/if}

  <div class="niveau" style:background={couleur(niveau)}>
    <span class="etiquette">Niveau</span>
    <span class="chiffre">{niveau}</span>
  </div>
  {#if annonce}
    <div class="annonce">
      Dans {annonce.resteS} s : niveau {annonce.niveau} <span class="puis">({appuis(annonce.ecart)})</span>
    </div>
  {/if}

  {#if courseActive && demarre && !termine}
    <div class="course" class:avance={ecart >= 0}>{ecart >= 0 ? `${ecartCourt(ecart)} d'avance` : `${ecartCourt(ecart)} de retard`}</div>
  {/if}
  {#if rebours !== null}
    <div class="rebours">Arrivée dans {rebours} m</div>
  {/if}
  {#if repere}
    <div class="repere">{repere}</div>
  {/if}

  {#if echauffement && !erreur}
    <div class="echauffement">
      <span>Échauffement · {mmss(Math.max(0, DUREE_ECHAUFFEMENT_S - echauffe))}</span>
      <button class="passer" onclick={passerEchauffement}>Passer</button>
    </div>
  {/if}
  {#if trou && !termine}
    <div class="trou">Pas de photo ici, encore {Math.max(10, Math.round((trou.a - d) / 10) * 10)} m</div>
  {/if}

  {#if erreur}
    <div class="message">{erreur}</div>
  {:else if termine}
    <div class="message bravo">
      <h2>{arretee ? 'Belle séance !' : 'Bravo !'}</h2>
      <p>
        {km(compteur.distance)} km · {duree(compteur.duree + echauffe)} · {Math.round(compteur.montee)} m de montée ·
        {Math.round(compteur.cadenceMoyenne())} tr/min de moyenne
      </p>
      {#if bravo && !arretee}<p class="record">{bravo}</p>{/if}
      {#each nouveauxCols as c (c)}<p class="nouveau-col">Nouveau col dans ta collection : {c}</p>{/each}
      {#if etoilesApres}
        <div class="etoiles-fin">
          <span>Cette semaine</span>
          <Etoiles n={etoilesApres} objectif={reglages.objectifSemaine} anime={etoilesApres > etoilesAvant ? etoilesApres - 1 : null} taille={44} />
        </div>
        {#if etoilesApres > etoilesAvant && etoilesApres === reglages.objectifSemaine}
          <p class="objectif">Objectif de la semaine atteint !</p>
        {:else if etoilesApres > etoilesAvant && etoilesApres > reglages.objectifSemaine}
          <p class="objectif">Étoile bonus !</p>
        {/if}
      {/if}
      <button class="bouton" onclick={() => onQuitter()}>Retour</button>
    </div>
  {:else if messageCapteur && !echauffement}
    <div class="message">
      {#if messageCapteur === 1}
        Pédale quelques tours pour réveiller le capteur
      {:else}
        Capteur introuvable : vérifie qu’il est bien fixé sur la manivelle
        <div><button class="bouton" onclick={reessayerCapteur}>Réessayer</button></div>
      {/if}
    </div>
  {:else if messageCapteur && echauffement}
    <div class="message">
      {messageCapteur === 1 ? 'Pédale quelques tours pour réveiller le capteur' : 'Capteur introuvable : vérifie qu’il est bien fixé sur la manivelle'}
      {#if messageCapteur === 2}<div><button class="bouton" onclick={reessayerCapteur}>Réessayer</button></div>{/if}
    </div>
  {:else if echauffement}
    {#if enPause}<div class="message">Pédale pour commencer l’échauffement</div>{/if}
  {:else if capteurPerdu}
    <div class="message">Capteur déconnecté – reconnexion…</div>
  {:else if enPause}
    <div class="message">
      {d === 0 && !demarre ? 'Pédale pour démarrer' : 'En pause – pédale pour repartir'}
      {#if ref && !demarre}
        <label class="choix-course">
          <input type="checkbox" checked={courseCochee} onchange={cocherCourse} />
          Course contre mon record ({dureeTexte(ref.duree_s)})
        </label>
      {/if}
    </div>
  {/if}

  <div class="mini" class:cachee={!miniVisible}>
    <div class="fond-carte" bind:this={conteneurCarte}></div>
    <button class="voile-carte" aria-label="Masquer la mini-carte" onclick={basculerMiniCarte}></button>
  </div>
  {#if !miniVisible}
    <button class="ouvrir-carte" onclick={basculerMiniCarte}>Carte</button>
  {/if}

  <div class="bandeau" class:replie={replis.valeurs && replis.profil}>
    {#if replis.valeurs || replis.profil}
      <div class="pastilles">
        {#if replis.valeurs}
          <button class="pastille-repli" onclick={() => replier('valeurs', false)}>{km(total - d)} km · {pente > 0 ? '+' : ''}{pente.toFixed(0)} %</button>
        {/if}
        {#if replis.profil}
          <button class="pastille-repli" onclick={() => replier('profil', false)}>Profil</button>
        {/if}
      </div>
    {/if}
    {#if !replis.valeurs}
      <button class="valeurs" aria-label="Replier les valeurs" onclick={() => replier('valeurs', true)}>
        <span class="valeur"><span>{km(total - d)}</span><small>km restants</small></span>
        {#if !compact}<span class="valeur"><span>{Math.round(v * 3.6)}</span><small>km/h</small></span>{/if}
        <span class="valeur"><span>{Math.round(cadence)}</span><small>tours/min</small></span>
        <span class="valeur"><span>{pente > 0 ? '+' : ''}{pente.toFixed(0)} %</span><small>pente</small></span>
      </button>
    {/if}
    {#if !replis.profil}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="cadre-profil">
    <svg class="profil" class:cliquable={!!simulee} viewBox="0 0 {L} {H}" preserveAspectRatio="none" aria-label="Profil du parcours" onclick={(ev) => (simulee ? toucherProfil(ev) : replier('profil', true))}>
      {#each trous as tr (tr.de)}
        <rect x={xProfil(tr.de)} width={xProfil(tr.a - tr.de)} y="0" height={H} fill="rgba(160,170,180,0.18)" />
      {/each}
      <path d={cheminProfil} fill="rgba(255,255,255,0.25)" />
      <rect x="0" y="0" width={xProfil(d)} height={H} fill="rgba(63,165,100,0.25)" />
      <line x1={xProfil(d)} x2={xProfil(d)} y1="0" y2={H} stroke="white" stroke-width="2" vector-effect="non-scaling-stroke" opacity="0.6" />
    </svg>
    {#if courseActive}
      <span class="cycliste fantome" style:left="{(dFantome / total) * 100}%" style:top="{(yProfil(pts[indexA(pts, dFantome)].alt) / H) * 100}%">{@render velo()}</span>
    {/if}
    <span class="cycliste" style:left="{(d / total) * 100}%" style:top="{(yProfil(pts[indexA(pts, d)].alt) / H) * 100}%">{@render velo()}</span>
    {#if simulee}<button class="replier-profil" aria-label="Replier le profil" onclick={() => replier('profil', true)}>▾</button>{/if}
    </div>
    {/if}
  </div>
</div>

<style>
  .seance { position: fixed; inset: 0; background: #000; overflow: hidden; }
  .panorama {
    position: absolute; inset: 0; opacity: 0; transition: opacity 0.4s ease; transform-origin: 50% 45%;
    pointer-events: none; will-change: transform, opacity; backface-visibility: hidden; transform: translate3d(0, 0, 0);
  }
  .panorama.visible { opacity: 1; }
  .quitter {
    position: absolute; top: 16px; left: 16px; z-index: 3;
    background: rgba(0, 0, 0, 0.55); border-radius: 12px; padding: 10px 16px; font-size: 18px;
    user-select: none; -webkit-user-select: none; touch-action: none; -webkit-touch-callout: none;
  }
  .quitter.actif { background: var(--rouge); transition: background 1s; }
  .quitter small { opacity: 0.7; }
  .niveau {
    position: absolute; top: 16px; right: 16px; z-index: 3;
    min-width: 18vh; padding: 1vh 3vh 2vh; border-radius: 24px; text-align: center;
    box-shadow: 0 4px 24px rgba(0, 0, 0, 0.4); transition: background 0.4s;
  }
  .etiquette { display: block; font-size: 3vh; font-weight: 600; }
  .chiffre { display: block; font-size: 16vh; font-weight: 800; line-height: 1; }
  .annonce {
    position: absolute; top: calc(16px + 24vh); right: 16px; z-index: 3; max-width: 60vw; text-align: right;
    background: rgba(0, 0, 0, 0.7); border-radius: 14px; padding: 10px 18px; font-size: 4vh; font-weight: 700;
  }
  .puis { font-weight: 500; opacity: 0.85; }
  .message {
    position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); z-index: 3;
    background: rgba(0, 0, 0, 0.7); border-radius: 18px; padding: 18px 28px; font-size: 5vh; text-align: center;
  }
  .bravo h2 { margin: 0 0 8px; font-size: 7vh; }
  .bravo p { margin: 0 0 16px; font-size: 4vh; }
  .mini {
    position: absolute; right: 16px; bottom: calc(9vh + max(32px, 5vh) + max(15px, 2.2vh) + 64px); z-index: 4;
    width: 25vh; height: 25vh; border-radius: 16px; overflow: hidden; border: 2px solid rgba(255, 255, 255, 0.6);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); transition: all 0.5s ease;
  }
  .mini.cachee { opacity: 0; pointer-events: none; }
  .fond-carte { position: absolute; inset: 0; background: #24303b; }
  .voile-carte { position: absolute; inset: 0; background: transparent; }
  .trou {
    position: absolute; top: 16px; left: 50%; transform: translateX(-50%); z-index: 3; pointer-events: none;
    background: rgba(0, 0, 0, 0.6); border-radius: 12px; padding: 6px 16px; font-size: 2.6vh; font-weight: 600; white-space: nowrap;
  }
  .echauffement {
    position: absolute; top: calc(16px + 8vh); left: 50%; transform: translateX(-50%); z-index: 3;
    display: flex; align-items: center; gap: 16px; background: rgba(232, 145, 45, 0.92); color: #10161c;
    border-radius: 16px; padding: 10px 14px 10px 24px; font-size: 4.5vh; font-weight: 800; white-space: nowrap;
  }
  .passer { background: rgba(16, 22, 28, 0.85); color: #fff; border-radius: 12px; padding: 8px 18px; font-size: 2.8vh; font-weight: 700; }
  .etoiles-fin { display: flex; align-items: center; justify-content: center; gap: 16px; font-size: 3vh; margin: 8px 0 12px; }
  .objectif { font-size: 4vh; font-weight: 800; color: #f2c230; }
  .nouveau-col { font-size: 3.4vh; font-weight: 700; color: #7db8ea; }
  .ouvrir-carte {
    /* au-dessus du bandeau du bas, sinon le toucher tombe sur le bandeau (spec 0.7, § 4.5) */
    position: absolute; right: 16px; bottom: calc(9vh + max(32px, 5vh) + max(15px, 2.2vh) + 64px); z-index: 4;
    background: rgba(0, 0, 0, 0.6); border-radius: 12px; padding: 10px 16px; font-size: 18px;
  }
  .bandeau {
    position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.75) 30%);
    padding: 28px 24px 12px;
  }
  .valeurs { display: flex; gap: 4vw; background: none; padding: 0; text-align: left; color: inherit; }
  .valeur { display: flex; flex-direction: column; }
  .valeur span { font-size: max(32px, 5vh); font-weight: 700; }
  .valeur small { font-size: max(15px, 2.2vh); color: var(--doux); }
  .pastilles { display: flex; gap: 8px; margin-bottom: 6px; }
  .pastille-repli { background: rgba(0, 0, 0, 0.6); border-radius: 16px; padding: 6px 12px; font-size: 15px; font-weight: 700; }
  .bandeau.replie { background: none; padding-top: 0; }
  .replier-profil { position: absolute; right: 0; top: -6px; z-index: 3; background: rgba(0, 0, 0, 0.5); border-radius: 8px; padding: 0 10px; font-size: 18px; }
  .outils {
    position: absolute; top: 16px; left: 200px; z-index: 3;
    background: rgba(0, 0, 0, 0.55); border-radius: 12px; padding: 10px 16px; font-size: 18px; font-weight: 800;
  }
  .menu-outils {
    position: absolute; top: 70px; left: 16px; z-index: 5; width: min(440px, 80vw);
    background: rgba(16, 22, 28, 0.92); border-radius: 14px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px;
  }
  .sauts { display: flex; gap: 8px; }
  .profil { width: 100%; height: 9vh; margin-top: 6px; display: block; }
  /* Mode compact : téléphone à l'horizontale, moins de 500 px de haut (spec 0.7, § 4.1 et 4.2) */
  .compact .niveau { top: 8px; right: 8px; min-width: 0; padding: 2px 12px 4px; border-radius: 14px; }
  .compact .etiquette { font-size: 11px; }
  .compact .chiffre { font-size: 40px; }
  .compact .quitter { top: 8px; left: 8px; padding: 6px 10px; font-size: 14px; }
  .compact .quitter small { display: none; }
  .compact .outils { top: 8px; left: 90px; padding: 6px 12px; font-size: 14px; }
  .compact .menu-outils { top: 48px; left: 8px; }
  .compact .annonce { top: 72px; right: 8px; font-size: 16px; padding: 6px 12px; }
  .compact .repere, .compact .rebours, .compact .course { font-size: 18px; padding: 6px 14px; }
  .compact .repere { top: 48px; }
  .compact .course { top: 48px; left: 8px; }
  .compact .message { font-size: 20px; padding: 12px 18px; }
  .compact .bandeau { padding: 6px 12px 6px; background: linear-gradient(transparent, rgba(0, 0, 0, 0.7) 40%); }
  .compact .valeurs { gap: 22px; align-items: baseline; }
  .compact .valeur { flex-direction: row; align-items: baseline; gap: 5px; }
  .compact .valeur span { font-size: 20px; }
  .compact .valeur small { font-size: 12px; }
  .compact .profil { height: 26px; margin-top: 2px; }
  .compact .cycliste { width: 22px; height: 22px; }
  .compact .mini { width: 110px; height: 110px; bottom: 72px; right: 8px; }
  .compact .echauffement { top: 48px; font-size: 18px; padding: 6px 8px 6px 14px; }
  .compact .passer { font-size: 14px; padding: 4px 10px; }
  .compact .trou { top: 8px; font-size: 13px; }
  .compact .ouvrir-carte { bottom: 72px; right: 8px; padding: 6px 12px; font-size: 14px; }
  .simulation { display: flex; gap: 12px; align-items: center; font-size: 16px; color: var(--doux); }
  .simulation input { flex: 1; }
  .saut { background: rgba(255, 255, 255, 0.15); border-radius: 10px; padding: 8px 14px; font-size: 16px; }
  .cliquable { cursor: pointer; }
  .indicateur { font-size: 13px; color: var(--doux); opacity: 0.8; margin-top: 4px; }
  .record { font-size: 4vh; font-weight: 700; color: #8ee0a8; }
  .cadre-profil { position: relative; }
  .cycliste {
    position: absolute; width: max(28px, 4.2vh); height: max(28px, 4.2vh); transform: translate(-50%, -85%);
    color: #3a86c8; pointer-events: none; z-index: 2;
  }
  .cycliste svg { width: 100%; height: 100%; display: block; }
  .cycliste.fantome { color: #9aa6b2; opacity: 0.85; z-index: 1; }
  .course {
    position: absolute; top: 76px; left: 16px; z-index: 3; border-radius: 14px; padding: 8px 16px;
    font-size: 3.6vh; font-weight: 800; background: rgba(232, 145, 45, 0.92); color: #10161c;
  }
  .course.avance { background: rgba(63, 165, 100, 0.92); color: #fff; }
  .rebours {
    position: absolute; top: 16px; left: 50%; transform: translateX(-50%); z-index: 3;
    background: rgba(0, 0, 0, 0.72); border-radius: 14px; padding: 8px 20px; font-size: 4vh; font-weight: 800;
  }
  .repere {
    position: absolute; top: calc(16px + 8vh); left: 50%; transform: translateX(-50%); z-index: 3;
    background: rgba(58, 134, 200, 0.92); border-radius: 16px; padding: 12px 26px; font-size: 4.5vh; font-weight: 800;
    white-space: nowrap;
  }
  .choix-course { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 14px; font-size: 3vh; }
  .choix-course input { width: 3.2vh; height: 3.2vh; }
</style>
