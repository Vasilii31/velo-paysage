<script lang="ts">
  import { onMount } from 'svelte';
  import type { Parcours } from '../lib/parcours';
  import { listerSorties } from '../lib/stockage';
  import { classement, dureeTexte, type Sortie } from '../lib/sorties';
  import { pleinEcran } from '../lib/appareil';
  import { trousDeCouverture } from '../lib/preparation';
  import { app } from '../etat.svelte';
  import Profil from '../composants/Profil.svelte';

  let { parcours, onRetour, onRouler }: { parcours: Parcours; onRetour: () => void; onRouler: (p: Parcours) => void } =
    $props();

  let toutes = $state<Sortie[]>([]);
  onMount(async () => {
    toutes = (await listerSorties().catch(() => [])).filter((s) => s.parcoursId === parcours.id);
  });
  let classees = $derived(classement(toutes, parcours.id));
  let arretees = $derived(toutes.filter((s) => !s.termine));
  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>Retour</button>
    <h1>{parcours.nom}</h1>
    <button
      class="bouton"
      disabled={!sourcePrete}
      onclick={() => {
        pleinEcran();
        onRouler(parcours);
      }}>Rouler</button
    >
  </header>
  <p class="chiffres">{km(parcours.longueur_m)} km · {parcours.denivele_positif_m} m de montée</p>
  <Profil points={parcours.points} trous={trousDeCouverture(parcours)} hauteur={100} />

  <h2>Sorties terminées</h2>
  {#if !classees.length}<p class="info">Pas encore de sortie terminée sur ce parcours.</p>{/if}
  <ol>
    {#each classees as s, i (s.id)}
      <li class:meilleure={i === 0}>
        <span class="rang">{i + 1}</span>
        <span class="temps">{dureeTexte(s.duree_s)}</span>
        {#if i === 0}<span class="medaille"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l4 6 4-6"></path><circle cx="12" cy="15" r="6"></circle></svg>Record</span>{/if}
        <span>{date(s.date)}{#if s.fictive}<em class="fictive"> fictive</em>{/if}</span>
        <span>{s.vitesseMoyenne_kmh.toLocaleString('fr-FR')} km/h · {s.cadenceMoyenne} tr/min · niveau {s.niveauMoyen.toLocaleString('fr-FR')}</span>
      </li>
    {/each}
  </ol>

  {#if arretees.length}
    <h2>Sorties arrêtées en route</h2>
    <ul>
      {#each arretees as s (s.id)}
        <li>
          <span>{date(s.date)}</span>
          <span>{km(s.distance_m)} km sur {km(s.parcoursLongueur_m)} en {dureeTexte(s.duree_s)}</span>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 14px; max-width: 1000px; margin: 0 auto; }
  header { display: flex; align-items: center; gap: 20px; }
  h1 { font-size: 30px; margin: 0; flex: 1; }
  h2 { font-size: 22px; margin: 10px 0 0; }
  .chiffres { font-size: 20px; font-weight: 600; margin: 0; }
  .info { color: var(--doux); font-size: 18px; margin: 0; }
  ol, ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li { background: var(--carte); border-radius: 14px; padding: 12px 18px; display: flex; gap: 20px; align-items: center; font-size: 18px; flex-wrap: wrap; }
  .rang { font-weight: 800; color: var(--doux); width: 24px; }
  .temps { font-size: 22px; font-weight: 700; min-width: 100px; }
  .meilleure { background: #1f3b2a; border: 2px solid var(--vert); }
  .meilleure .temps { color: #8ee0a8; }
</style>
