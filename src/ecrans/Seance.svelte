<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { Parcours } from '../lib/parcours';
  import { indexA, panoA } from '../lib/parcours';
  import { Annonceur, vitesse } from '../lib/effort';
  import { cap } from '../lib/geo';
  import { SourceSimulee } from '../lib/cadence';
  import { bip, chargerGoogleMaps, garderEcranAllume, libererEcran } from '../lib/appareil';
  import { app } from '../etat.svelte';

  let { parcours, onQuitter }: { parcours: Parcours; onQuitter: () => void } = $props();

  // La séance porte sur un seul parcours : on lit sa valeur initiale volontairement.
  // svelte-ignore state_referenced_locally
  const pts = parcours.points;
  const reglages = app.reglages;
  const source = app.source();
  const simulee = source instanceof SourceSimulee ? source : null;
  const annonceur = new Annonceur(pts, reglages);

  let conteneur: HTMLDivElement;
  let panorama: google.maps.StreetViewPanorama | null = null;
  let panoActuel: string | null = null;

  let d = $state(0);
  let v = $state(0);
  let cadence = $state(0);
  let niveau = $state(reglages.niveauPlat);
  let pente = $state(0);
  let annonce = $state<{ niveau: number; resteS: number } | null>(null);
  let enPause = $state(true);
  let capteurPerdu = $state(false);
  let termine = $state(false);
  let erreur = $state<string | null>(null);
  let dureeActive = $state(0);
  let montee = $state(0);
  let cadenceSimulee = $state(0);

  let minuterie: ReturnType<typeof setInterval> | null = null;
  let precedentMs = 0;
  let debutMs = 0;

  // svelte-ignore state_referenced_locally
  const total = parcours.longueur_m;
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

  function orienter(dist: number) {
    const i = indexA(pts, dist);
    const j = indexA(pts, dist + 20);
    if (j > i && panorama) panorama.setPov({ heading: cap(pts[i], pts[j]), pitch: 0 });
  }

  function majPanorama() {
    const id = panoA(pts, d);
    if (!panorama || !id || id === panoActuel) return;
    panoActuel = id;
    panorama.setPano(id);
    orienter(d);
  }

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
      d = Math.min(total, d + v * dt);
      const apres = pts[indexA(pts, d)].alt;
      if (apres > avant) montee += apres - avant;
      dureeActive += dt;
      majPanorama();
      if (d >= total) termine = true;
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
      const premier = panoA(pts, 0);
      panorama = new google.maps.StreetViewPanorama(conteneur, {
        pano: premier ?? undefined,
        pov: { heading: 0, pitch: 0 },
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
      panoActuel = premier;
      orienter(0);
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    }
    precedentMs = debutMs = performance.now();
    minuterie = setInterval(tic, 100);
    window.addEventListener('keydown', clavier);
  });

  onDestroy(() => {
    if (minuterie) clearInterval(minuterie);
    window.removeEventListener('keydown', clavier);
    libererEcran();
  });

  // Simulation au clavier : flèche haut / bas = ± 5 tr/min
  function clavier(ev: KeyboardEvent) {
    if (!simulee) return;
    if (ev.key === 'ArrowUp') cadenceSimulee = Math.min(100, cadenceSimulee + 5);
    if (ev.key === 'ArrowDown') cadenceSimulee = Math.max(0, cadenceSimulee - 5);
  }

  // « Quitter » : appui long de 1 s (retour d'Olivier : 2 s, c'était trop long)
  let appuiQuitter: ReturnType<typeof setTimeout> | null = null;
  let quitterEnCours = $state(false);
  function debutQuitter() {
    quitterEnCours = true;
    appuiQuitter = setTimeout(onQuitter, 1000);
  }
  function finQuitter() {
    quitterEnCours = false;
    if (appuiQuitter) clearTimeout(appuiQuitter);
  }

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const duree = (s: number) => `${Math.floor(s / 60)} min ${String(Math.floor(s % 60)).padStart(2, '0')} s`;
</script>

<div class="seance">
  <div class="panorama" bind:this={conteneur}></div>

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
    <div class="annonce">Dans {annonce.resteS} s : niveau {annonce.niveau}</div>
  {/if}

  {#if erreur}
    <div class="message">{erreur}</div>
  {:else if termine}
    <div class="message bravo">
      <h2>Bravo !</h2>
      <p>{km(d)} km · {duree(dureeActive)} · {Math.round(montee)} m de montée</p>
      <button class="bouton" onclick={onQuitter}>Retour</button>
    </div>
  {:else if capteurPerdu}
    <div class="message">Capteur déconnecté – reconnexion…</div>
  {:else if enPause}
    <div class="message">{d === 0 ? 'Pédale pour démarrer' : 'En pause – pédale pour repartir'}</div>
  {/if}

  <div class="bandeau">
    <div class="valeurs">
      <div><span>{km(total - d)}</span><small>km restants</small></div>
      <div><span>{Math.round(v * 3.6)}</span><small>km/h</small></div>
      <div><span>{Math.round(cadence)}</span><small>tours/min</small></div>
      <div><span>{pente > 0 ? '+' : ''}{pente.toFixed(0)} %</span><small>pente</small></div>
    </div>
    <svg class="profil" viewBox="0 0 {L} {H}" preserveAspectRatio="none" aria-label="Profil du parcours">
      <path d={cheminProfil} fill="rgba(255,255,255,0.25)" />
      <rect x="0" y="0" width={xProfil(d)} height={H} fill="rgba(63,165,100,0.25)" />
      <line x1={xProfil(d)} x2={xProfil(d)} y1="0" y2={H} stroke="white" stroke-width="4" vector-effect="non-scaling-stroke" />
    </svg>
    {#if simulee}
      <label class="simulation">
        Cadence simulée : {cadenceSimulee}
        <input type="range" min="0" max="100" step="5" bind:value={cadenceSimulee} />
      </label>
    {/if}
  </div>
</div>

<style>
  .seance { position: fixed; inset: 0; background: #000; }
  .panorama { position: absolute; inset: 0; }
  .quitter {
    position: absolute; top: 16px; left: 16px; z-index: 2;
    background: rgba(0, 0, 0, 0.55); border-radius: 12px; padding: 10px 16px; font-size: 18px;
    user-select: none; -webkit-user-select: none; touch-action: none; -webkit-touch-callout: none;
  }
  .quitter.actif { background: var(--rouge); transition: background 1s; }
  .quitter small { opacity: 0.7; }
  .niveau {
    position: absolute; top: 16px; right: 16px; z-index: 2;
    min-width: 18vh; padding: 1vh 3vh 2vh; border-radius: 24px; text-align: center;
    box-shadow: 0 4px 24px rgba(0, 0, 0, 0.4); transition: background 0.4s;
  }
  .etiquette { display: block; font-size: 3vh; font-weight: 600; }
  .chiffre { display: block; font-size: 16vh; font-weight: 800; line-height: 1; }
  .annonce {
    position: absolute; top: calc(16px + 24vh); right: 16px; z-index: 2;
    background: rgba(0, 0, 0, 0.7); border-radius: 14px; padding: 10px 18px; font-size: 4vh; font-weight: 700;
  }
  .message {
    position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%); z-index: 2;
    background: rgba(0, 0, 0, 0.7); border-radius: 18px; padding: 18px 28px; font-size: 5vh; text-align: center;
  }
  .bravo h2 { margin: 0 0 8px; font-size: 7vh; }
  .bravo p { margin: 0 0 16px; font-size: 4vh; }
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
</style>
