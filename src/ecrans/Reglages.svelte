<script lang="ts">
  import { REGLAGES_DEFAUT, type Reglages } from '../lib/reglages';
  import { pourcentParNiveau } from '../lib/effort';
  import { app } from '../etat.svelte';
  import { construireSauvegarde, lireSauvegarde, nomFichier } from '../lib/sauvegarde';
  import {
    ecrireParcoursPlusieurs,
    ecrireSorties,
    listerParcoursLocaux,
    listerSorties,
    supprimerSortiesFictives,
    supprimerToutesLesSorties
  } from '../lib/stockage';
  import { genererFictives } from '../lib/sorties';

  let { onRetour, onCalibrer }: { onRetour: () => void; onCalibrer: () => void } = $props();

  type CleNum = 'nombreNiveaux' | 'niveauPlat' | 'niveauCote' | 'vitesseA60' | 'delaiAnnonce' | 'zoomPhotos' | 'dureeFondu';
  const lignes: { cle: CleNum; nom: string; aide: string; pas: number; unite: string }[] = [
    { cle: 'nombreNiveaux', nom: 'Niveaux du vélo', aide: 'Nombre de niveaux de résistance (boutons UP / DOWN de la console)', pas: 1, unite: '' },
    { cle: 'niveauPlat', nom: 'Niveau sur le plat', aide: 'Le niveau confortable quand la route est plate', pas: 1, unite: '' },
    { cle: 'niveauCote', nom: 'Niveau côte raide', aide: 'Le niveau conseillé dans une pente de 10 % (réglé par le calibrage)', pas: 1, unite: '' },
    { cle: 'vitesseA60', nom: 'Vitesse à 60 tours/min', aide: 'Vitesse du paysage sur le plat', pas: 1, unite: ' km/h' },
    { cle: 'delaiAnnonce', nom: 'Annonce avant changement', aide: 'Temps pour régler la résistance sur la console', pas: 1, unite: ' s' },
    { cle: 'zoomPhotos', nom: 'Zoom entre deux photos', aide: "Impression d'avancer vers ce qu'on voit (0 = pas de zoom)", pas: 5, unite: ' %' },
    { cle: 'dureeFondu', nom: 'Durée du fondu', aide: 'Passage en douceur d’une photo à la suivante', pas: 0.1, unite: ' s' }
  ];

  // --- Mes données
  let messageDonnees = $state<string | null>(null);
  let confirmerSuppression = $state<number | null>(null);
  let fichier: HTMLInputElement;

  async function sauvegarder() {
    const s = construireSauvegarde(
      $state.snapshot(app.reglages),
      await listerParcoursLocaux(),
      await listerSorties(),
      $state.snapshot(app.marques)
    );
    const url = URL.createObjectURL(new Blob([JSON.stringify(s)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nomFichier();
    a.click();
    URL.revokeObjectURL(url);
    messageDonnees = `Sauvegarde téléchargée : ${s.sorties.length} sortie(s), ${s.parcours.length} parcours.`;
  }

  async function restaurer(ev: Event) {
    const f = (ev.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const s = lireSauvegarde(await f.text());
      await ecrireParcoursPlusieurs(s.parcours);
      await ecrireSorties(s.sorties);
      app.majReglages(s.reglages);
      app.majMarques({
        favoris: [...new Set([...app.marques.favoris, ...s.cols.favoris])],
        faits: [...new Set([...app.marques.faits, ...s.cols.faits])]
      });
      messageDonnees = `Sauvegarde restaurée : ${s.sorties.length} sortie(s), ${s.parcours.length} parcours et les réglages.`;
    } catch (e) {
      messageDonnees = e instanceof Error ? e.message : String(e);
    } finally {
      fichier.value = '';
    }
  }

  async function demanderSuppression() {
    confirmerSuppression = (await listerSorties()).length;
  }
  async function supprimerPerfs() {
    await supprimerToutesLesSorties();
    messageDonnees = 'Toutes les performances ont été supprimées.';
    confirmerSuppression = null;
  }

  async function creerFictives() {
    const s = genererFictives(await listerParcoursLocaux(), $state.snapshot(app.reglages));
    await ecrireSorties(s);
    messageDonnees = s.length ? `${s.length} performances fictives créées.` : 'Aucun parcours préparé : rien à créer.';
  }
  async function effacerFictives() {
    const n = await supprimerSortiesFictives();
    messageDonnees = n ? `${n} performances fictives supprimées. Les vraies sont intactes.` : 'Aucune performance fictive.';
  }

  function changer(cle: CleNum, delta: number) {
    const r: Reglages = { ...app.reglages, [cle]: app.reglages[cle] + delta };
    app.majReglages(r);
  }
  function basculer(cle: 'son' | 'simulation' | 'miniCarte') {
    app.majReglages({ ...app.reglages, [cle]: !app.reglages[cle] });
  }
  const affiche = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<main>
  <header>
    <h1>Réglages</h1>
    <button class="bouton" onclick={onRetour}>Terminé</button>
  </header>

  <div class="ligne calibrage">
    <div class="texte">
      <strong>Calibrage de l'effort</strong>
      <small>
        {#if app.reglages.calibreLe}
          Fait le {date(app.reglages.calibreLe)} : côte raide au niveau {app.reglages.niveauCote}, un niveau tous
          les {affiche(pourcentParNiveau(app.reglages))} % environ.
        {:else}
          Pas encore fait. Environ 6 minutes avec le capteur, pour adapter les niveaux à ton effort.
        {/if}
      </small>
    </div>
    <button class="bouton" onclick={onCalibrer}>{app.reglages.calibreLe ? 'Refaire' : 'Calibrer'}</button>
  </div>

  {#each lignes as l (l.cle)}
    <div class="ligne">
      <div class="texte">
        <strong>{l.nom}</strong>
        <small>{l.aide}</small>
      </div>
      <div class="commande">
        <button class="rond" aria-label="Moins" onclick={() => changer(l.cle, -l.pas)}>−</button>
        <span class="valeur">{affiche(app.reglages[l.cle])}{l.unite}</span>
        <button class="rond" aria-label="Plus" onclick={() => changer(l.cle, l.pas)}>+</button>
      </div>
    </div>
  {/each}

  <div class="ligne">
    <div class="texte">
      <strong>Photos préchargées</strong>
      <small>Photos chargées d'avance pour qu'elles soient nettes. À baisser si l'appareil rame.</small>
    </div>
    <div class="commande">
      <button class="rond" aria-label="Moins" onclick={() => app.majReglages({ ...app.reglages, photosAvance: (app.reglages.photosAvance + 3) % 4 })}>−</button>
      <span class="valeur">{app.reglages.photosAvance === 0 ? 'Auto' : app.reglages.photosAvance}</span>
      <button class="rond" aria-label="Plus" onclick={() => app.majReglages({ ...app.reglages, photosAvance: (app.reglages.photosAvance + 1) % 4 })}>+</button>
    </div>
  </div>

  <div class="ligne">
    <div class="texte"><strong>Son des annonces</strong><small>Un bip doux au changement de niveau</small></div>
    <button class="bouton" class:secondaire={!app.reglages.son} onclick={() => basculer('son')}>
      {app.reglages.son ? 'Activé' : 'Coupé'}
    </button>
  </div>
  <div class="ligne">
    <div class="texte"><strong>Mini-carte en séance</strong><small>Aussi réglable en touchant la mini-carte</small></div>
    <button class="bouton" class:secondaire={!app.reglages.miniCarte} onclick={() => basculer('miniCarte')}>
      {app.reglages.miniCarte ? 'Affichée' : 'Masquée'}
    </button>
  </div>
  <div class="ligne">
    <div class="texte">
      <strong>Mode simulation</strong><small>Pour tester sans capteur : la cadence se règle avec un curseur</small>
    </div>
    <button class="bouton" class:secondaire={!app.reglages.simulation} onclick={() => basculer('simulation')}>
      {app.reglages.simulation ? 'Activé' : 'Coupé'}
    </button>
  </div>
  {#if app.reglages.simulation}
    <div class="ligne">
      <div class="texte">
        <strong>Performances fictives</strong>
        <small>6 sorties inventées par parcours, pour voir l'affichage. Marquées « fictive », jamais sauvegardées.</small>
      </div>
      <div class="donnees">
        <button class="bouton secondaire" onclick={creerFictives}>Générer</button>
        <button class="bouton secondaire" onclick={effacerFictives}>Supprimer les fictives</button>
      </div>
    </div>
  {/if}

  <h2>Mes données</h2>
  <p class="aide">Tes sorties et tes parcours sont gardés sur cet appareil. Une sauvegarde permet de les retrouver sur une autre tablette.</p>
  <div class="donnees">
    <button class="bouton" onclick={sauvegarder}>Sauvegarder mes données</button>
    <button class="bouton secondaire" onclick={() => fichier.click()}>Restaurer une sauvegarde</button>
    <input type="file" accept="application/json,.json" bind:this={fichier} onchange={restaurer} hidden />
    {#if confirmerSuppression === null}
      <button class="bouton secondaire" onclick={demanderSuppression}>Supprimer toutes les performances</button>
    {:else if confirmerSuppression === 0}
      <span class="aide">Aucune performance à supprimer.</span>
      <button class="bouton secondaire" onclick={() => (confirmerSuppression = null)}>OK</button>
    {:else}
      <span class="alerte">Supprimer les {confirmerSuppression} sorties ? Cette action est définitive.</span>
      <button class="bouton danger" onclick={supprimerPerfs}>Oui, supprimer</button>
      <button class="bouton secondaire" onclick={() => (confirmerSuppression = null)}>Annuler</button>
    {/if}
  </div>
  {#if messageDonnees}<p class="aide">{messageDonnees}</p>{/if}

  <p>
    <button class="bouton secondaire" onclick={() =>
        app.majReglages({
          ...REGLAGES_DEFAUT,
          niveauCote: app.reglages.calibreLe ? app.reglages.niveauCote : REGLAGES_DEFAUT.niveauCote,
          calibreLe: app.reglages.calibreLe,
          cadenceCroisiere: app.reglages.cadenceCroisiere
        })}>
      Remettre les valeurs par défaut
    </button>
  </p>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 32px; max-width: 900px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
  h1 { font-size: 34px; margin: 0; }
  .ligne {
    display: flex; justify-content: space-between; align-items: center; gap: 16px;
    padding: 16px 0; border-bottom: 1px solid #2c3843;
  }
  .texte { display: flex; flex-direction: column; gap: 4px; }
  strong { font-size: 22px; }
  small { color: var(--doux); font-size: 16px; }
  .commande { display: flex; align-items: center; gap: 14px; }
  .rond { width: 64px; height: 64px; border-radius: 50%; background: #2c3843; font-size: 34px; font-weight: 700; }
  h2 { font-size: 24px; margin: 26px 0 4px; }
  .aide { color: var(--doux); font-size: 16px; }
  .donnees { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
  .alerte { color: #ffb3ad; font-size: 17px; }
  .danger { background: var(--rouge); }
  .calibrage { background: var(--carte); border-radius: 16px; padding: 16px 18px; border-bottom: none; margin-bottom: 8px; }
  .valeur { min-width: 110px; text-align: center; font-size: 28px; font-weight: 700; }
</style>
