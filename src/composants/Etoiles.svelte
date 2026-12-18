<script lang="ts">
  // Étoiles de l'objectif de la semaine (spec 0.8, § 5.5) : une par séance, dorées au-delà de l'objectif.
  // `anime` : rang (0…) de l'étoile qui se remplit en s'animant (écran de fin de séance).
  let { n, objectif, anime = null, taille = 26 }: { n: number; objectif: number; anime?: number | null; taille?: number } = $props();
  let cases = $derived(Array.from({ length: Math.max(objectif, n) }, (_, i) => i));
  let atteint = $derived(n >= objectif);
</script>

<span class="etoiles" class:atteint aria-label="{n} séance{n > 1 ? 's' : ''} sur {objectif} cette semaine">
  {#each cases as i (i)}
    <svg
      width={taille}
      height={taille}
      viewBox="0 0 24 24"
      class:pleine={i < n}
      class:bonus={i >= objectif}
      class:anime={anime === i}
      aria-hidden="true"
    >
      <path d="M12 2.5l2.9 6.2 6.8.7-5.1 4.6 1.5 6.7L12 17.3l-6.1 3.4 1.5-6.7-5.1-4.6 6.8-.7z" />
    </svg>
  {/each}
</span>

<style>
  .etoiles { display: inline-flex; gap: 4px; align-items: center; }
  svg { fill: none; stroke: #6c7a86; stroke-width: 1.6; stroke-linejoin: round; }
  svg.pleine { fill: #f2c230; stroke: #f2c230; }
  svg.bonus.pleine { fill: #ffb020; stroke: #fff3c4; filter: drop-shadow(0 0 4px rgba(255, 190, 40, 0.8)); }
  .atteint svg.pleine { filter: drop-shadow(0 0 5px rgba(242, 194, 48, 0.75)); }
  svg.anime { animation: remplir 1.1s ease-out both; transform-origin: 50% 50%; }
  @keyframes remplir {
    0% { fill: transparent; stroke: #6c7a86; transform: scale(0.6) rotate(-30deg); }
    55% { fill: #f2c230; stroke: #f2c230; transform: scale(1.45) rotate(8deg); }
    100% { transform: scale(1) rotate(0); }
  }
</style>
