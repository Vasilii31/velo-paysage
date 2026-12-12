<script lang="ts">
  import { REGLAGES_DEFAUT, type Reglages } from '../lib/reglages';
  import { app } from '../etat.svelte';

  let { onRetour }: { onRetour: () => void } = $props();

  type CleNum = 'nombreNiveaux' | 'niveauPlat' | 'pasPente' | 'niveauMax' | 'vitesseA60' | 'delaiAnnonce';
  const lignes: { cle: CleNum; nom: string; aide: string; pas: number; unite: string }[] = [
    { cle: 'nombreNiveaux', nom: 'Niveaux du vélo', aide: 'Nombre de niveaux de résistance (boutons UP / DOWN de la console)', pas: 1, unite: '' },
    { cle: 'niveauPlat', nom: 'Niveau sur le plat', aide: 'Le niveau confortable quand la route est plate', pas: 1, unite: '' },
    { cle: 'pasPente', nom: 'Pente pour +1 niveau', aide: 'Plus ce chiffre est grand, plus les côtes sont douces', pas: 0.5, unite: ' %' },
    { cle: 'niveauMax', nom: 'Niveau maximal', aide: "L'app ne conseille jamais plus que ce niveau", pas: 1, unite: '' },
    { cle: 'vitesseA60', nom: 'Vitesse à 60 tours/min', aide: 'Vitesse du paysage sur le plat', pas: 1, unite: ' km/h' },
    { cle: 'delaiAnnonce', nom: 'Annonce avant changement', aide: 'Temps pour régler la résistance sur la console', pas: 1, unite: ' s' }
  ];

  function changer(cle: CleNum, delta: number) {
    const r: Reglages = { ...app.reglages, [cle]: app.reglages[cle] + delta };
    app.majReglages(r);
  }
  function basculer(cle: 'son' | 'simulation') {
    app.majReglages({ ...app.reglages, [cle]: !app.reglages[cle] });
  }
  const affiche = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
</script>

<main>
  <header>
    <h1>Réglages</h1>
    <button class="bouton" onclick={onRetour}>Terminé</button>
  </header>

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
    <div class="texte"><strong>Son des annonces</strong><small>Un bip doux au changement de niveau</small></div>
    <button class="bouton" class:secondaire={!app.reglages.son} onclick={() => basculer('son')}>
      {app.reglages.son ? 'Activé' : 'Coupé'}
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

  <p>
    <button class="bouton secondaire" onclick={() => app.majReglages({ ...REGLAGES_DEFAUT })}>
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
  .valeur { min-width: 110px; text-align: center; font-size: 28px; font-weight: 700; }
</style>
