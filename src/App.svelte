<script lang="ts">
  import { onMount } from 'svelte';
  import Accueil from './ecrans/Accueil.svelte';
  import MesParcours from './ecrans/MesParcours.svelte';
  import Seance from './ecrans/Seance.svelte';
  import ReglagesEcran from './ecrans/Reglages.svelte';
  import Calibrage from './ecrans/Calibrage.svelte';
  import Balade from './ecrans/Balade.svelte';
  import Sorties from './ecrans/Sorties.svelte';
  import FicheParcours from './ecrans/FicheParcours.svelte';
  import Bibliotheque from './ecrans/Bibliotheque.svelte';
  import Favoris from './ecrans/Favoris.svelte';
  import type { Parcours } from './lib/parcours';
  import type { ColBiblio } from './lib/bibliotheque';
  import { app } from './etat.svelte';
  import { demanderStockagePersistant, importerParcoursLivres } from './lib/stockage';

  type Ecran =
    | 'accueil'
    | 'parcours'
    | 'bibliotheque'
    | 'favoris'
    | 'seance'
    | 'reglages'
    | 'calibrage'
    | 'balade'
    | 'sorties'
    | 'fiche';
  let ecran = $state<Ecran>('accueil');
  let parcours = $state<Parcours | null>(null);
  let annonceAccueil = $state<string | null>(null);
  let colAOuvrir = $state<ColBiblio | null>(null);
  let retourFiche = $state<Ecran>('parcours');
  let cleAccueil = $state(0); // parcours livrés copiés au premier lancement : la carte se recharge (spec 0.7, § 6)

  onMount(() => {
    demanderStockagePersistant();
    importerParcoursLivres().then((n) => {
      if (n > 0) cleAccueil++;
    });
    if (!app.reglages.simulation) app.retrouverCapteur();
  });

  const accueil = () => (ecran = 'accueil');
  const demarrer = (p: Parcours) => {
    parcours = p;
    ecran = 'seance';
  };
  const ouvrirCol = (c: ColBiblio) => {
    colAOuvrir = c;
    ecran = 'accueil';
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
{:else if ecran === 'parcours'}
  <MesParcours
    onRetour={accueil}
    onDemarrer={demarrer}
    onFiche={(p) => {
      parcours = p;
      retourFiche = 'parcours';
      ecran = 'fiche';
    }}
  />
{:else if ecran === 'bibliotheque'}
  <Bibliotheque onRetour={accueil} onOuvrir={ouvrirCol} />
{:else if ecran === 'favoris'}
  <Favoris onRetour={accueil} onOuvrir={ouvrirCol} />
{:else if ecran === 'sorties'}
  <Sorties onRetour={accueil} />
{:else if ecran === 'fiche' && parcours}
  <FicheParcours {parcours} onRetour={() => (ecran = retourFiche)} onRouler={demarrer} />
{:else if ecran === 'reglages'}
  <ReglagesEcran onRetour={accueil} onCalibrer={() => (ecran = 'calibrage')} />
{:else if ecran === 'calibrage'}
  <Calibrage onRetour={() => (ecran = 'reglages')} />
{:else if ecran === 'balade'}
  <Balade onRetour={accueil} />
{:else}
  {#key cleAccueil}
    <Accueil
      annonce={annonceAccueil}
      onAnnonceVue={() => (annonceAccueil = null)}
      onDemarrer={demarrer}
      onAller={(d) => (ecran = d === 'sorties' ? 'sorties' : d)}
      {colAOuvrir}
      onColOuvert={() => (colAOuvrir = null)}
    />
  {/key}
{/if}
