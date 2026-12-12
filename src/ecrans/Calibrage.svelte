<script lang="ts">
  import { onDestroy } from 'svelte';
  import { Calibrage, type EtatCalibrage } from '../lib/calibrage';
  import { SourceSimulee } from '../lib/cadence';
  import { PENTE_COTE } from '../lib/effort';
  import { bip, garderEcranAllume, libererEcran } from '../lib/appareil';
  import { app } from '../etat.svelte';

  let { onRetour }: { onRetour: () => void } = $props();

  const source = app.source();
  const simulee = source instanceof SourceSimulee ? source : null;
  let cadenceSimulee = $state(65);
  let cadence = $state(0);
  let etat = $state<EtatCalibrage | null>(null);
  let calib: Calibrage | null = null;
  let minuterie: ReturnType<typeof setInterval> | null = null;

  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  function commencer() {
    calib = new Calibrage(app.reglages.niveauPlat, app.reglages.nombreNiveaux);
    garderEcranAllume();
    if (app.reglages.son) bip();
    tic();
    minuterie = setInterval(tic, 250);
  }

  function tic() {
    if (!calib) return;
    if (simulee) simulee.valeur = cadenceSimulee;
    cadence = source ? source.cadence(performance.now()) : 0;
    etat = calib.maj(performance.now() / 1000, cadence);
    if (etat.vientDeMonter && app.reglages.son) bip();
    if (etat.phase === 'fini') arreter();
  }

  function dur() {
    if (!calib) return;
    etat = calib.dur(performance.now() / 1000);
    arreter();
  }

  function arreter() {
    if (minuterie) clearInterval(minuterie);
    minuterie = null;
    libererEcran();
  }

  function enregistrer() {
    if (!etat?.resultat) return;
    app.majReglages({
      ...app.reglages,
      niveauCote: etat.resultat,
      calibreLe: new Date().toISOString(),
      cadenceCroisiere: etat.croisiere
    });
    onRetour();
  }

  onDestroy(arreter);

  const pct = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  let parNiveau = $derived(
    etat?.resultat ? PENTE_COTE / Math.max(1, etat.resultat - app.reglages.niveauPlat) : 0
  );
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={() => { arreter(); onRetour(); }}>Retour</button>
    <h1>Calibrage de l'effort</h1>
  </header>

  {#if !etat}
    <section class="carte">
      <p>Environ 6 minutes. Le capteur doit être connecté.</p>
      <ol>
        <li>Mets la console au <strong>niveau {app.reglages.niveauPlat}</strong> et pédale à ton rythme pendant 2 minutes.</li>
        <li>Ensuite, à chaque bip (toutes les minutes), appuie <strong>une fois sur UP</strong>.</li>
        <li>Touche <strong>« C'est dur »</strong> quand tu sens que tu ne tiendrais pas plus d'une dizaine de minutes.</li>
      </ol>
      {#if !sourcePrete}
        <p class="erreur">Connecte d'abord le capteur depuis l'écran d'accueil.</p>
      {/if}
      <button class="bouton gros" onclick={commencer} disabled={!sourcePrete}>Commencer</button>
    </section>
  {:else if etat.phase !== 'fini'}
    <section class="encours">
      {#if etat.phase === 'plat'}
        <p class="consigne">Console au niveau {etat.niveau}, pédale à ton rythme</p>
      {:else}
        <p class="consigne">Console au niveau <span class="niveau">{etat.niveau}</span></p>
        {#if etat.resteS > 55}<p class="up">Appuie une fois sur UP</p>{/if}
      {/if}
      <p class="chiffres">{Math.round(cadence)} tours/min · encore {etat.resteS} s</p>
      {#if etat.croisiere}<p class="petit">Ton rythme sur le plat : {etat.croisiere} tours/min</p>{/if}
      {#if etat.phase === 'paliers'}
        <button class="bouton dur" onclick={dur}>C'est dur</button>
      {/if}
      {#if simulee}
        <label class="simulation">
          Cadence simulée : {cadenceSimulee}
          <input type="range" min="0" max="100" step="5" bind:value={cadenceSimulee} />
        </label>
      {/if}
    </section>
  {:else}
    <section class="carte">
      <h2>Côte raide : niveau {etat.resultat}</h2>
      <p>
        Une pente de 10 % te sera conseillée au niveau {etat.resultat}, soit un niveau de plus tous les
        {pct(parNiveau)} % environ. Le plat reste au niveau {app.reglages.niveauPlat}.
      </p>
      {#if etat.raison === 'cadence'}<p class="petit">Arrêté parce que ta cadence a nettement baissé.</p>{/if}
      {#if etat.raison === 'max'}<p class="petit">Tu as tenu jusqu'au dernier niveau du vélo, bravo !</p>{/if}
      <div class="boutons">
        <button class="bouton secondaire" onclick={() => (etat = null)}>Recommencer</button>
        <button class="bouton gros" onclick={enregistrer}>Enregistrer</button>
      </div>
    </section>
  {/if}
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 20px; max-width: 960px; margin: 0 auto; }
  header { display: flex; align-items: center; gap: 20px; }
  h1 { font-size: 32px; margin: 0; }
  h2 { font-size: 30px; margin: 0 0 8px; }
  .carte { background: var(--carte); border-radius: 20px; padding: 24px 28px; font-size: 20px; line-height: 1.5; }
  ol { padding-left: 24px; }
  li { margin-bottom: 8px; }
  .encours { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; padding-top: 4vh; }
  .consigne { font-size: 30px; font-weight: 700; margin: 0; }
  .niveau { display: inline-block; background: var(--orange); color: #10161c; border-radius: 14px; padding: 0 16px; font-size: 44px; }
  .up { font-size: 26px; color: #7db8ea; font-weight: 700; margin: 0; }
  .chiffres { font-size: 24px; margin: 0; }
  .petit { font-size: 17px; color: var(--doux); margin: 0; }
  .dur { background: var(--rouge); font-size: 30px; padding: 24px 48px; margin-top: 16px; }
  .gros { font-size: 24px; padding: 16px 32px; }
  .erreur { color: #ffb3ad; }
  .boutons { display: flex; gap: 14px; justify-content: flex-end; margin-top: 12px; }
  .simulation { display: flex; gap: 12px; align-items: center; width: min(600px, 90vw); color: var(--doux); font-size: 16px; margin-top: 20px; }
  .simulation input { flex: 1; }
</style>
