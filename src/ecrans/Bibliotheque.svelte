<script lang="ts">
  // Bibliothèque de cols en liste, filtrable par pays, difficulté et longueur (spec 0.4, § 3).
  import { onMount } from 'svelte';
  import { chargerIndex, normaliser } from '../lib/biblio';
  import { classeDifficulte, COULEURS_DIFFICULTE, type ClasseDifficulte, type ColBiblio } from '../lib/bibliotheque';
  import { app } from '../etat.svelte';

  let { onRetour, onOuvrir }: { onRetour: () => void; onOuvrir: (c: ColBiblio) => void } = $props();

  let cols = $state<ColBiblio[] | null>(null);
  let pays = $state('');
  let difficulte = $state<'' | ClasseDifficulte>('');
  let longueurMax = $state(0);
  let texte = $state('');
  let limite = $state(100);
  const CLASSES: ClasseDifficulte[] = ['Facile', 'Moyen', 'Difficile', 'Très difficile'];

  onMount(async () => {
    cols = (await chargerIndex()).cols;
  });

  let listePays = $derived([...new Set((cols ?? []).map((c) => c.pays))].sort());
  let filtres = $derived(
    (cols ?? [])
      .filter((c) => !pays || c.pays === pays)
      .filter((c) => !difficulte || classeDifficulte(c.difficulte) === difficulte)
      .filter((c) => !longueurMax || (c.longueur_max_m > 0 && c.longueur_max_m <= longueurMax * 1000))
      .filter((c) => !texte.trim() || normaliser(c.nom).includes(normaliser(texte)))
      .sort((a, b) => b.alt - a.alt)
  );
  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>← Carte</button>
    <h1>Bibliothèque</h1>
  </header>
  <div class="filtres">
    <input placeholder="Nom du col" bind:value={texte} />
    <select bind:value={pays} aria-label="Pays">
      <option value="">Tous les pays</option>
      {#each listePays as p (p)}<option value={p}>{p}</option>{/each}
    </select>
    <select bind:value={difficulte} aria-label="Difficulté">
      <option value="">Toutes difficultés</option>
      {#each CLASSES as c (c)}<option value={c}>{c}</option>{/each}
    </select>
    <select bind:value={longueurMax} aria-label="Longueur de montée">
      <option value={0}>Toutes longueurs</option>
      {#each [5, 10, 15, 20, 30] as l (l)}<option value={l}>Montée de {l} km au plus</option>{/each}
    </select>
  </div>
  {#if cols === null}
    <p class="info">Chargement…</p>
  {:else if !cols.length}
    <p class="info">La bibliothèque est en cours de construction. Reviens un peu plus tard.</p>
  {:else}
    <p class="info">{filtres.length} col(s)</p>
    <ul>
      {#each filtres.slice(0, limite) as c (c.id)}
        {@const classe = classeDifficulte(c.difficulte)}
        <li>
          <button onclick={() => onOuvrir(c)}>
            <span class="pastille" style:background={COULEURS_DIFFICULTE[classe]}></span>
            <span class="nom">
              {#if app.marques.favoris.includes(c.id)}<span class="etoile">★</span>{/if}
              {c.nom}
            </span>
            <span class="detail">{c.alt} m · {c.pays} · {c.versants} versant(s){c.longueur_max_m ? ` · jusqu'à ${km(c.longueur_max_m)} km` : ''} · {classe}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if filtres.length > limite}
      <button class="bouton secondaire" onclick={() => (limite += 100)}>Afficher plus</button>
    {/if}
  {/if}
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 32px; max-width: 1000px; margin: 0 auto; box-sizing: border-box; }
  header { display: flex; gap: 18px; align-items: center; }
  h1 { margin: 0; font-size: 32px; }
  .filtres { display: flex; gap: 10px; flex-wrap: wrap; margin: 18px 0 8px; }
  .filtres input, .filtres select { font: inherit; font-size: 18px; padding: 10px 12px; border-radius: 10px; border: 1px solid #3a4a58; background: #10161c; color: var(--texte); }
  .filtres input { flex: 1; min-width: 200px; }
  .info { color: var(--doux); font-size: 16px; }
  ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  li button { width: 100%; display: grid; grid-template-columns: 18px 1fr; column-gap: 12px; row-gap: 2px; align-items: center; text-align: left; background: var(--carte); border-radius: 14px; padding: 12px 16px; }
  .pastille { width: 14px; height: 14px; border-radius: 50%; grid-row: span 2; }
  .nom { font-size: 20px; font-weight: 700; }
  .detail { font-size: 15px; color: var(--doux); grid-column: 2; }
  .etoile { color: #f2c230; }
  .bouton { margin-top: 14px; }
</style>
