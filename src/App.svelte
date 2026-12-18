<script lang="ts">
  import { onMount } from 'svelte';
  import Accueil from './ecrans/Accueil.svelte';
  import ParcoursEcran from './ecrans/Parcours.svelte';
  import Seance from './ecrans/Seance.svelte';
  import ReglagesEcran from './ecrans/Reglages.svelte';
  import Calibrage from './ecrans/Calibrage.svelte';
  import Balade from './ecrans/Balade.svelte';
  import Sorties from './ecrans/Sorties.svelte';
  import FicheParcours from './ecrans/FicheParcours.svelte';
  import Bibliotheque from './ecrans/Bibliotheque.svelte';
  import Favoris from './ecrans/Favoris.svelte';
  import MesCols from './ecrans/MesCols.svelte';
  import type { Parcours } from './lib/parcours';
  import type { ColBiblio } from './lib/bibliotheque';
  import type { ParcoursResume } from './lib/partage';
  import type { Sortie } from './lib/sorties';
  import { app } from './etat.svelte';
  import { donnees } from './donnees.svelte';
  import { demanderStockagePersistant } from './lib/stockage';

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
    | 'cols'
    | 'fiche';
  let ecran = $state<Ecran>('accueil');
  let parcours = $state<Parcours | null>(null);
  let fantome = $state<Sortie | null | undefined>(undefined);
  let fiche = $state<ParcoursResume | null>(null);
  let annonceAccueil = $state<string | null>(null);
  let colAOuvrir = $state<ColBiblio | null>(null);
  let prenom = $state('');

  onMount(() => {
    demanderStockagePersistant();
    donnees.demarrer();
    if (!app.reglages.simulation) app.retrouverCapteur();
  });

  // Première connexion d'un compte : son prénom (spec 0.8, § 2.2)
  let demanderPrenom = $derived(donnees.etat === 'ok' && !!donnees.compte && !donnees.compte.prenom);

  const accueil = () => (ecran = 'accueil');
  /** fantome : undefined = meilleur temps du compte (choix par défaut), null = personne. */
  const demarrer = (p: Parcours, f?: Sortie | null) => {
    parcours = p;
    fantome = f;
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
    {fantome}
    onQuitter={(message) => {
      annonceAccueil = message ?? null;
      ecran = 'accueil';
    }}
  />
{:else if ecran === 'parcours'}
  <ParcoursEcran
    onRetour={accueil}
    onFiche={(r) => {
      fiche = r;
      ecran = 'fiche';
    }}
  />
{:else if ecran === 'bibliotheque'}
  <Bibliotheque onRetour={accueil} onOuvrir={ouvrirCol} />
{:else if ecran === 'favoris'}
  <Favoris onRetour={accueil} onOuvrir={ouvrirCol} />
{:else if ecran === 'sorties'}
  <Sorties onRetour={accueil} />
{:else if ecran === 'cols'}
  <MesCols onRetour={accueil} onOuvrir={ouvrirCol} />
{:else if ecran === 'fiche' && fiche}
  <FicheParcours resume={fiche} onRetour={() => (ecran = 'parcours')} onRouler={demarrer} />
{:else if ecran === 'reglages'}
  <ReglagesEcran onRetour={accueil} onCalibrer={() => (ecran = 'calibrage')} />
{:else if ecran === 'calibrage'}
  <Calibrage onRetour={() => (ecran = 'reglages')} />
{:else if ecran === 'balade'}
  <Balade onRetour={accueil} onRouler={demarrer} />
{:else}
  <Accueil
    annonce={annonceAccueil}
    onAnnonceVue={() => (annonceAccueil = null)}
    onDemarrer={demarrer}
    onAller={(d) => (ecran = d)}
    onFiche={(r) => {
      fiche = r;
      ecran = 'fiche';
    }}
    {colAOuvrir}
    onColOuvert={() => (colAOuvrir = null)}
  />
{/if}

{#if demanderPrenom}
  <div class="voile">
    <form
      class="boite"
      onsubmit={(e) => {
        e.preventDefault();
        if (prenom.trim()) donnees.changerPrenom(prenom.trim());
      }}
    >
      <h2>Bienvenue !</h2>
      <p>Comment t’appelles-tu ? Ton prénom s’affiche sur l’accueil et à côté des parcours que tu crées.</p>
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={prenom} maxlength="40" placeholder="Prénom" autofocus />
      <button class="bouton" type="submit" disabled={!prenom.trim()}>C’est parti</button>
    </form>
  </div>
{/if}

<style>
  .voile { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.7); display: flex; align-items: center; justify-content: center; z-index: 50; }
  .boite { background: var(--carte); border-radius: 20px; padding: 28px; width: min(480px, 92vw); display: flex; flex-direction: column; gap: 14px; }
  .boite h2 { margin: 0; font-size: 28px; }
  .boite p { margin: 0; color: var(--doux); font-size: 18px; }
  .boite input { font: inherit; font-size: 24px; padding: 14px; border-radius: 12px; border: 1px solid #3a4a58; background: #10161c; color: var(--texte); }
</style>
