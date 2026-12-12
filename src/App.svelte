<script lang="ts">
  import { onMount } from 'svelte';
  import Accueil from './ecrans/Accueil.svelte';
  import Seance from './ecrans/Seance.svelte';
  import ReglagesEcran from './ecrans/Reglages.svelte';
  import type { Parcours } from './lib/parcours';
  import { app } from './etat.svelte';
  import { demanderStockagePersistant } from './lib/stockage';

  let ecran = $state<'accueil' | 'seance' | 'reglages'>('accueil');
  let parcours = $state<Parcours | null>(null);

  onMount(() => {
    demanderStockagePersistant();
    if (!app.reglages.simulation) app.retrouverCapteur();
  });
</script>

{#if ecran === 'seance' && parcours}
  <Seance {parcours} onQuitter={() => (ecran = 'accueil')} />
{:else if ecran === 'reglages'}
  <ReglagesEcran onRetour={() => (ecran = 'accueil')} />
{:else}
  <Accueil
    onDemarrer={(p) => {
      parcours = p;
      ecran = 'seance';
    }}
    onReglages={() => (ecran = 'reglages')}
  />
{/if}
