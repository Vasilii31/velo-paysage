<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { Parcours } from '../lib/parcours';
  import { indexA } from '../lib/parcours';
  import { Annonceur, vitesse } from '../lib/effort';
  import { Nettete, nombreAvance, occurrences, planifier, rangA, zoomDe, AVANCE_MAX } from '../lib/photos';
  import { trousDeCouverture, TROU_M } from '../lib/preparation';
  import { SourceSimulee } from '../lib/cadence';
  import { bip, chargerGoogleMaps, garderEcranAllume, libererEcran } from '../lib/appareil';
  import { Compteur, comparer, ecartTexte, estEnregistrable, dureeTexte, type Sortie } from '../lib/sorties';
  import { ecrireSorties, listerSorties } from '../lib/stockage';
  import { app } from '../etat.svelte';

  let { parcours, onQuitter }: { parcours: Parcours; onQuitter: (message?: string) => void } = $props();

  // La séance porte sur un seul parcours : on lit sa valeur initiale volontairement.
  // svelte-ignore state_referenced_locally
  const P = parcours;
  const pts = P.points;
  const reglages = app.reglages;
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
  let echelles = $state(Array.from({ length: nbEmplacements }, () => 1));
  let enFondu = $state(false);
  let ancien = -1; // emplacement qui s'efface pendant le fondu
  let pretes = $state(0); // photos nettes d'avance (indicateur de simulation)
  let sautees = $state(0);
  const fondu = reglages.dureeFondu;
  const zoomMax = reglages.zoomPhotos / 100;

  let d = $state(0);
  let v = $state(0);
  let cadence = $state(0);
  let niveau = $state(reglages.niveauPlat);
  let pente = $state(0);
  let annonce = $state<{ niveau: number; resteS: number; puis: number[] } | null>(null);
  let enPause = $state(true);
  let capteurPerdu = $state(false);
  let termine = $state(false);
  let erreur = $state<string | null>(null);
  let cadenceSimulee = $state(0);
  let trou = $state<{ de: number; a: number } | null>(null);

  // --- Mini-carte (spec 0.2, Q4)
  let miniVisible = $state(reglages.miniCarte);
  let conteneurCarte = $state<HTMLDivElement | null>(null);
  let carte: google.maps.Map | null = null;
  let faite: google.maps.Polyline | null = null;
  let point: google.maps.Marker | null = null;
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
      sautees += plan.sautees;
      basculer(plan.afficher);
    }
    for (const c of plan.charger) charger(c.emplacement, c.rang);
    const vr = emp[visible].rang ?? -1;
    pretes = emp.filter((e, k) => k !== visible && e.rang !== null && e.rang > vr && estNette(e, t)).length;

    // Zoom avant continu ; pendant le fondu, l'ancienne photo continue de zoomer, la nouvelle part de 1.
    echelles = emp.map((e, k) => (k === visible || k === ancien ? zoomDe(occ, e.rang, d, zoomMax) : 1));
  }

  function majCarte(force = false) {
    if (!carte || !faite || !point) return;
    const maintenant = performance.now();
    if (!force && maintenant - derniereMajCarte < 1000) return;
    derniereMajCarte = maintenant;
    const i = indexA(pts, d);
    faite.setPath(pts.slice(0, i + 1).filter((_, j) => j % 3 === 0 || j === i));
    point.setPosition(pts[i]);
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
    point = new google.maps.Marker({
      position: pts[0],
      map: carte,
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 7,
        fillColor: '#3a86c8',
        fillOpacity: 1,
        strokeColor: '#fff',
        strokeWeight: 2
      }
    });
    majCarte(true);
  }

  function basculerMiniCarte() {
    miniVisible = !miniVisible;
    app.majReglages({ ...app.reglages, miniCarte: miniVisible });
  }

  $effect(() => {
    if ((miniVisible || trou) && conteneurCarte) creerCarte().catch(() => {});
  });

  function tic() {
    const maintenant = performance.now();
    const dt = Math.min(0.5, (maintenant - precedentMs) / 1000);
    precedentMs = maintenant;
    const t = (maintenant - debutMs) / 1000;

    if (simulee) simulee.valeur = cadenceSimulee;
    capteurPerdu = !simulee && source?.etat() !== 'connecte';
    cadence = source ? source.cadence(maintenant) : 0;
    pente = pts[indexA(pts, d)].pente;
    v = vitesse(cadence, pente, reglages);
    enPause = v === 0;

    if (!termine && v > 0) {
      const avant = pts[indexA(pts, d)].alt;
      const dAvant = d;
      d = Math.min(total, d + v * dt);
      const apres = pts[indexA(pts, d)].alt;
      compteur.ajouter(dt, d - dAvant, apres - avant, cadence, niveau);
      if (d >= total) {
        termine = true;
        terminer();
      }
    }
    majPanorama();
    majCarte();
    trou = trous.find((x) => d >= x.de && d < x.a) ?? null;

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
    window.addEventListener('keydown', clavier);
  });

  onDestroy(() => {
    if (minuterie) clearInterval(minuterie);
    arreterObservation();
    window.removeEventListener('keydown', clavier);
    libererEcran();
  });

  /** Enregistre la sortie (pas en simulation) ; renvoie le texte du résultat. */
  async function enregistrer(fini: boolean): Promise<Sortie | null> {
    if (enregistree || simulee || !estEnregistrable(compteur.distance, compteur.duree)) return null;
    enregistree = true;
    const s = compteur.sortie(P, fini);
    try {
      await ecrireSorties([s]);
    } catch {
      return null;
    }
    return s;
  }

  async function terminer() {
    const precedentes = simulee ? [] : await listerSorties().catch(() => []);
    const s = await enregistrer(true);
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
    onQuitter(s ? `${km(s.distance_m)} km en ${dureeTexte(s.duree_s)}, enregistré` : undefined);
  }

  // Simulation : se placer n'importe où sur le parcours (spec 0.3)
  function allerA(dist: number) {
    if (!simulee) return;
    d = Math.max(0, Math.min(total - 1, dist));
    termine = false;
    annonceur = new Annonceur(pts, reglages); // niveau recalculé pour ce point, sans annonce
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
  const suite = (puis: number[]) =>
    puis.length === 1 ? `, puis ${puis[0]}` : `, puis ${puis.slice(0, -1).join(', ')} et ${puis[puis.length - 1]}`;
</script>

<div class="seance">
  {#each emp as _, k (k)}
    <div
      class="panorama"
      class:visible={visible === k}
      style:transform="scale({echelles[k]})"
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

  <div class="niveau" style:background={couleur(niveau)}>
    <span class="etiquette">Niveau</span>
    <span class="chiffre">{niveau}</span>
  </div>
  {#if annonce}
    <div class="annonce">
      Dans {annonce.resteS} s : niveau {annonce.niveau}{#if annonce.puis.length}<span class="puis">{suite(annonce.puis)}</span>{/if}
    </div>
  {/if}

  {#if erreur}
    <div class="message">{erreur}</div>
  {:else if termine}
    <div class="message bravo">
      <h2>Bravo !</h2>
      <p>
        {km(compteur.distance)} km · {duree(compteur.duree)} · {Math.round(compteur.montee)} m de montée ·
        {Math.round((compteur.distance / Math.max(1, compteur.duree)) * 3.6)} km/h de moyenne
      </p>
      {#if bravo}<p class="record">{bravo}</p>{/if}
      <button class="bouton" onclick={() => onQuitter()}>Retour</button>
    </div>
  {:else if capteurPerdu}
    <div class="message">Capteur déconnecté – reconnexion…</div>
  {:else if enPause}
    <div class="message">{d === 0 ? 'Pédale pour démarrer' : 'En pause – pédale pour repartir'}</div>
  {/if}

  <div class="mini" class:cachee={!miniVisible && !trou} class:grande={!!trou}>
    <div class="fond-carte" bind:this={conteneurCarte}></div>
    {#if trou}
      <div class="trou">Pas de photo ici, encore {Math.max(10, Math.round((trou.a - d) / 10) * 10)} m</div>
    {/if}
    <button class="voile-carte" aria-label="Masquer la mini-carte" onclick={basculerMiniCarte}></button>
  </div>
  {#if !miniVisible && !trou}
    <button class="ouvrir-carte" onclick={basculerMiniCarte}>Carte</button>
  {/if}

  <div class="bandeau">
    <div class="valeurs">
      <div><span>{km(total - d)}</span><small>km restants</small></div>
      <div><span>{Math.round(v * 3.6)}</span><small>km/h</small></div>
      <div><span>{Math.round(cadence)}</span><small>tours/min</small></div>
      <div><span>{pente > 0 ? '+' : ''}{pente.toFixed(0)} %</span><small>pente</small></div>
    </div>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <svg class="profil" class:cliquable={!!simulee} viewBox="0 0 {L} {H}" preserveAspectRatio="none" aria-label="Profil du parcours" onclick={toucherProfil}>
      {#each trous as tr (tr.de)}
        <rect x={xProfil(tr.de)} width={xProfil(tr.a - tr.de)} y="0" height={H} fill="rgba(160,170,180,0.18)" />
      {/each}
      <path d={cheminProfil} fill="rgba(255,255,255,0.25)" />
      <rect x="0" y="0" width={xProfil(d)} height={H} fill="rgba(63,165,100,0.25)" />
      <line x1={xProfil(d)} x2={xProfil(d)} y1="0" y2={H} stroke="white" stroke-width="4" vector-effect="non-scaling-stroke" />
    </svg>
    {#if simulee}
      <label class="simulation">
        Cadence simulée : {cadenceSimulee}
        <input type="range" min="0" max="100" step="5" bind:value={cadenceSimulee} />
        <button class="saut" onclick={() => allerA(d - 1000)}>−1 km</button>
        <button class="saut" onclick={() => allerA(d + 1000)}>+1 km</button>
      </label>
      <div class="indicateur">Photos prêtes d'avance : {pretes} · sautées : {sautees}</div>
    {/if}
  </div>
</div>

<style>
  .seance { position: fixed; inset: 0; background: #000; overflow: hidden; }
  .panorama {
    position: absolute; inset: 0; opacity: 0; transition: opacity 0.4s ease; transform-origin: 50% 45%;
    pointer-events: none;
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
    position: absolute; right: 16px; bottom: calc(9vh + max(32px, 5vh) + max(15px, 2.2vh) + 64px); z-index: 2;
    width: 25vh; height: 25vh; border-radius: 16px; overflow: hidden; border: 2px solid rgba(255, 255, 255, 0.6);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); transition: all 0.5s ease;
  }
  .mini.cachee { opacity: 0; pointer-events: none; }
  .mini.grande { right: 50%; bottom: 50%; transform: translate(50%, 50%); width: 60vh; height: 45vh; }
  .fond-carte { position: absolute; inset: 0; background: #24303b; }
  .voile-carte { position: absolute; inset: 0; background: transparent; }
  .trou {
    position: absolute; left: 0; right: 0; top: 0; z-index: 1; pointer-events: none;
    background: rgba(0, 0, 0, 0.7); padding: 10px 14px; font-size: 3vh; font-weight: 700; text-align: center;
  }
  .ouvrir-carte {
    position: absolute; right: 16px; bottom: calc(9vh + max(32px, 5vh) + max(15px, 2.2vh) + 64px); z-index: 2;
    background: rgba(0, 0, 0, 0.6); border-radius: 12px; padding: 10px 16px; font-size: 18px;
  }
  .bandeau {
    position: absolute; left: 0; right: 0; bottom: 0; z-index: 2;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.75) 30%);
    padding: 28px 24px 12px;
  }
  .valeurs { display: flex; gap: 4vw; }
  .valeurs div { display: flex; flex-direction: column; }
  .valeurs span { font-size: max(32px, 5vh); font-weight: 700; }
  .valeurs small { font-size: max(15px, 2.2vh); color: var(--doux); }
  .profil { width: 100%; height: 9vh; margin-top: 6px; display: block; }
  .simulation { display: flex; gap: 12px; align-items: center; font-size: 16px; color: var(--doux); }
  .simulation input { flex: 1; }
  .saut { background: rgba(255, 255, 255, 0.15); border-radius: 10px; padding: 8px 14px; font-size: 16px; }
  .cliquable { cursor: pointer; }
  .indicateur { font-size: 13px; color: var(--doux); opacity: 0.8; margin-top: 4px; }
  .record { font-size: 4vh; font-weight: 700; color: #8ee0a8; }
</style>
