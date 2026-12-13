<script lang="ts">
  // Favoris et cols déjà faits (spec 0.4, § 5).
  import { onMount } from 'svelte';
  import { chargerIndex } from '../lib/biblio';
  import { classeDifficulte, type ColBiblio } from '../lib/bibliotheque';
  import { colsFaits } from '../lib/cols';
  import { listerParcoursLocaux, listerSorties } from '../lib/stockage';
  import { app } from '../etat.svelte';

  let { onRetour, onOuvrir }: { onRetour: () => void; onOuvrir: (c: ColBiblio) => void } = $props();

  let cols = $state<ColBiblio[]>([]);
  let faits = $state<Set<string>>(new Set());
  let pret = $state(false);

  onMount(async () => {
    const [idx, sorties, parcours] = await Promise.all([
      chargerIndex(),
      listerSorties().catch(() => []),
      listerParcoursLocaux().catch(() => [])
    ]);
    cols = idx.cols;
    faits = colsFaits(app.marques, sorties, parcours);
    pret = true;
  });

  let parId = $derived(new Map(cols.map((c) => [c.id, c])));
  let favoris = $derived(app.marques.favoris.map((id) => parId.get(id)).filter((c): c is ColBiblio => !!c));
  let dejaFaits = $derived([...faits].map((id) => parId.get(id)).filter((c): c is ColBiblio => !!c));
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>← Carte</button>
    <h1>Favoris</h1>
  </header>
  {#if pret}
    <h2>Mes cols favoris</h2>
    {#if !favoris.length}<p class="info">Touche l'étoile sur la fiche d'un col pour l'ajouter ici.</p>{/if}
    <ul>
      {#each favoris as c (c.id)}
        <li>
          <button onclick={() => onOuvrir(c)}>
            <span class="nom"><span class="etoile">★</span> {c.nom}</span>
            <span class="detail">{c.alt} m · {c.pays} · {classeDifficulte(c.difficulte)}{faits.has(c.id) ? ' · déjà monté' : ''}</span>
          </button>
        </li>
      {/each}
    </ul>
    <h2>Cols déjà montés</h2>
    {#if !dejaFaits.length}<p class="info">Un col s'ajoute ici quand tu termines une sortie qui y monte, ou quand tu coches « Je l'ai déjà monté ».</p>{/if}
    <ul>
      {#each dejaFaits as c (c.id)}
        <li>
          <button onclick={() => onOuvrir(c)}>
            <span class="nom"><span class="coche">✓</span> {c.nom}</span>
            <span class="detail">{c.alt} m · {c.pays} · {classeDifficulte(c.difficulte)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 32px; max-width: 900px; margin: 0 auto; box-sizing: border-box; }
  header { display: flex; gap: 18px; align-items: center; }
  h1 { margin: 0; font-size: 32px; }
  h2 { font-size: 22px; margin: 24px 0 10px; }
  .info { color: var(--doux); font-size: 16px; }
  ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  li button { width: 100%; display: flex; flex-direction: column; gap: 2px; text-align: left; background: var(--carte); border-radius: 14px; padding: 12px 16px; }
  .nom { font-size: 20px; font-weight: 700; }
  .detail { font-size: 15px; color: var(--doux); }
  .etoile { color: #f2c230; }
  .coche { color: var(--vert); }
</style>
