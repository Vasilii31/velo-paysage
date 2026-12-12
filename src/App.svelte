<script lang="ts">
  import { onMount } from 'svelte';
  import Accueil from './ecrans/Accueil.svelte';
  import Seance from './ecrans/Seance.svelte';
  import ReglagesEcran from './ecrans/Reglages.svelte';
  import Calibrage from './ecrans/Calibrage.svelte';
  import Col from './ecrans/Col.svelte';
  import Balade from './ecrans/Balade.svelte';
  import Sorties from './ecrans/Sorties.svelte';
  import FicheParcours from './ecrans/FicheParcours.svelte';
  import type { Parcours } from './lib/parcours';
  import { app } from './etat.svelte';
  import { demanderStockagePersistant } from './lib/stockage';

  type Ecran = 'accueil' | 'seance' | 'reglages' | 'calibrage' | 'col' | 'balade' | 'sorties' | 'fiche';
  let ecran = $state<Ecran>('accueil');
  let parcours = $state<Parcours | null>(null);
  let annonceAccueil = $state<string | null>(null);

  onMount(() => {
    demanderStockagePersistant();
    if (!app.reglages.simulation) app.retrouverCapteur();
  });

  const accueil = () => (ecran = 'accueil');
  const demarrer = (p: Parcours) => {
    parcours = p;
    ecran = 'seance';
  };
</script>

{#if ecran === 'seance' && parcours}
  <Seance
    {parcours}
    onQuitter={(message) => {
      annonceAccueil = message ?? null;
      ecran = 'accueil';
    }}
  />
{:else if ecran === 'sorties'}
  <Sorties onRetour={accueil} />
{:else if ecran === 'fiche' && parcours}
  <FicheParcours {parcours} onRetour={accueil} onRouler={demarrer} />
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
    annonce={annonceAccueil}
    onAnnonceVue={() => (annonceAccueil = null)}
    onDemarrer={demarrer}
    onSorties={() => (ecran = 'sorties')}
    onFiche={(p) => {
      parcours = p;
      ecran = 'fiche';
    }}
    onReglages={() => (ecran = 'reglages')}
    onCol={() => (ecran = 'col')}
    onBalade={() => (ecran = 'balade')}
  />
{/if}
