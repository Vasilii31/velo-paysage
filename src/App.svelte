<script lang="ts">
  import { onMount } from 'svelte';
  import Accueil from './ecrans/Accueil.svelte';
  import Seance from './ecrans/Seance.svelte';
  import ReglagesEcran from './ecrans/Reglages.svelte';
  import Calibrage from './ecrans/Calibrage.svelte';
  import Col from './ecrans/Col.svelte';
  import Balade from './ecrans/Balade.svelte';
  import type { Parcours } from './lib/parcours';
  import { app } from './etat.svelte';
  import { demanderStockagePersistant } from './lib/stockage';

  type Ecran = 'accueil' | 'seance' | 'reglages' | 'calibrage' | 'col' | 'balade';
  let ecran = $state<Ecran>('accueil');
  let parcours = $state<Parcours | null>(null);

  onMount(() => {
    demanderStockagePersistant();
    if (!app.reglages.simulation) app.retrouverCapteur();
  });

  const accueil = () => (ecran = 'accueil');
</script>

{#if ecran === 'seance' && parcours}
  <Seance {parcours} onQuitter={accueil} />
{:else if ecran === 'reglages'}
  <ReglagesEcran onRetour={accueil} onCalibrer={() => (ecran = 'calibrage')} />
{:else if ecran === 'calibrage'}
  <Calibrage onRetour={() => (ecran = 'reglages')} />
{:else if ecran === 'col'}
  <Col onRetour={accueil} />
{:else if ecran === 'balade'}
  <Balade onRetour={accueil} />
{:else}
  <Accueil
    onDemarrer={(p) => {
      parcours = p;
      ecran = 'seance';
    }}
    onReglages={() => (ecran = 'reglages')}
    onCol={() => (ecran = 'col')}
    onBalade={() => (ecran = 'balade')}
  />
{/if}
