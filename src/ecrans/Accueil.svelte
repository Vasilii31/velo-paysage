<script lang="ts">
  import { onMount } from 'svelte';
  import { CATALOGUE, type EntreeCatalogue } from '../data/catalogue';
  import type { Parcours } from '../lib/parcours';
  import { chargerParcours, ecrireParcoursLocal } from '../lib/stockage';
  import { preparerParcours, trousDeCouverture } from '../lib/preparation';
  import { bluetoothDisponible } from '../lib/cadence';
  import { CLE_GOOGLE, pleinEcran } from '../lib/appareil';
  import { app } from '../etat.svelte';

  let { onDemarrer, onReglages }: { onDemarrer: (p: Parcours) => void; onReglages: () => void } = $props();

  let prets = $state<Record<string, Parcours | null>>({});
  let enPreparation = $state<string | null>(null);
  let progression = $state('');
  let erreur = $state<string | null>(null);

  onMount(async () => {
    for (const e of CATALOGUE) prets[e.id] = await chargerParcours(e.id);
  });

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });

  async function preparer(e: EntreeCatalogue) {
    erreur = null;
    enPreparation = e.id;
    try {
      const p = await preparerParcours(e, CLE_GOOGLE, (etape, fait, total) => {
        progression = total > 1 ? `${etape} : ${Math.round((fait / total) * 100)} %` : `${etape}…`;
      });
      await ecrireParcoursLocal(p);
      prets[e.id] = p;
    } catch (err) {
      erreur = err instanceof Error ? err.message : String(err);
    } finally {
      enPreparation = null;
      progression = '';
    }
  }

  function telecharger(p: Parcours) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(p)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  function choisir(e: EntreeCatalogue) {
    const p = prets[e.id];
    if (!p || !sourcePrete) return;
    pleinEcran();
    onDemarrer(p);
  }
</script>

<main>
  <header>
    <h1>Où pédale-t-on aujourd'hui ?</h1>
    <button class="bouton secondaire" onclick={onReglages}>Réglages</button>
  </header>

  <section class="capteur">
    {#if app.reglages.simulation}
      <span class="pastille vert"></span> Mode simulation (sans capteur)
    {:else if app.etatCapteur === 'connecte'}
      <span class="pastille vert"></span> Capteur connecté : {app.capteur?.nom}
    {:else if app.etatCapteur === 'connexion'}
      <span class="pastille orange"></span> Recherche du capteur… donne un coup de pédale
    {:else if !bluetoothDisponible()}
      <span class="pastille rouge"></span> Bluetooth indisponible sur ce navigateur (utiliser Chrome sur Android)
    {:else}
      <span class="pastille rouge"></span> Donne un coup de pédale, puis
      <button class="bouton" onclick={() => app.connecterCapteur()}>Connecter le capteur</button>
    {/if}
    {#if app.erreurCapteur}<p class="erreur">{app.erreurCapteur}</p>{/if}
  </section>

  {#if !CLE_GOOGLE}
    <p class="erreur">Clé Google absente : l'app ne peut pas afficher Street View (voir le guide de mise en place).</p>
  {/if}
  {#if erreur}<p class="erreur">{erreur}</p>{/if}

  <section class="cartes">
    {#each CATALOGUE as e (e.id)}
      {@const p = prets[e.id]}
      <article style:--teinte={e.couleur}>
        <button class="zone" disabled={!p || !sourcePrete} onclick={() => choisir(e)}>
          <h2>{e.nom}</h2>
          <p class="lieu">{e.lieu}</p>
          <p>{e.description}</p>
          {#if p}
            <p class="chiffres">{km(p.longueur_m)} km · {p.denivele_positif_m} m de montée</p>
          {/if}
        </button>
        {#if !p}
          <div class="actions">
            {#if enPreparation === e.id}
              <span>{progression || 'Préparation…'}</span>
            {:else}
              <button class="bouton secondaire" disabled={!!enPreparation || !CLE_GOOGLE} onclick={() => preparer(e)}>
                Préparer ce parcours
              </button>
            {/if}
          </div>
        {:else}
          {@const trous = trousDeCouverture(p)}
          <div class="actions petit">
            {#if trous.length}<span>{trous.length} passage(s) sans images Street View</span>{/if}
            <button class="lien" onclick={() => telecharger(p)}>Télécharger le fichier</button>
          </div>
        {/if}
      </article>
    {/each}
  </section>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 32px; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  h1 { font-size: 34px; margin: 0; }
  .capteur { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 20px; margin: 18px 0; }
  .pastille { width: 16px; height: 16px; border-radius: 50%; display: inline-block; }
  .vert { background: var(--vert); }
  .orange { background: var(--orange); }
  .rouge { background: var(--rouge); }
  .erreur { color: #ffb3ad; font-size: 18px; width: 100%; }
  .cartes { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }
  article {
    background: linear-gradient(160deg, var(--teinte), var(--carte) 70%);
    border-radius: 20px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .zone { text-align: left; background: none; padding: 22px; flex: 1; }
  .zone:disabled { cursor: default; }
  h2 { font-size: 30px; margin: 0 0 6px; }
  .lieu { color: var(--doux); font-size: 18px; margin: 0 0 12px; }
  .zone p { font-size: 19px; line-height: 1.35; }
  .chiffres { font-weight: 600; }
  .actions { padding: 0 22px 20px; font-size: 18px; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .petit { font-size: 15px; color: var(--doux); }
  .lien { background: none; text-decoration: underline; color: var(--doux); font-size: 15px; padding: 0; }
</style>
