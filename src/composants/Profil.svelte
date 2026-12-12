<script lang="ts">
  // Petit profil d'altitude (SVG), avec les passages sans photo en gris.
  let {
    points,
    trous = [],
    hauteur = 90
  }: { points: { d: number; alt: number }[]; trous?: { de: number; a: number }[]; hauteur?: number } = $props();

  const L = 1000;
  const H = 100;
  let chemin = $derived.by(() => {
    if (points.length < 2) return '';
    const total = points[points.length - 1].d || 1;
    const min = Math.min(...points.map((p) => p.alt));
    const max = Math.max(...points.map((p) => p.alt));
    const ech = Math.max(30, max - min);
    const pas = Math.max(1, Math.floor(points.length / 300));
    const ligne = points
      .filter((_, i) => i % pas === 0 || i === points.length - 1)
      .map((p) => `L${((p.d / total) * L).toFixed(1)} ${(H - 4 - ((p.alt - min) / ech) * (H - 10)).toFixed(1)}`)
      .join(' ');
    return `M0 ${H} ${ligne} L${L} ${H} Z`;
  });
  let total = $derived(points.length ? points[points.length - 1].d || 1 : 1);
</script>

<svg viewBox="0 0 {L} {H}" preserveAspectRatio="none" style:height="{hauteur}px" role="img" aria-label="Profil d'altitude">
  {#each trous as t (t.de)}
    <rect x={(t.de / total) * L} width={((t.a - t.de) / total) * L} y="0" height={H} fill="rgba(160,170,180,0.25)" />
  {/each}
  <path d={chemin} fill="rgba(232,145,45,0.55)" stroke="#e8912d" stroke-width="2" vector-effect="non-scaling-stroke" />
</svg>

<style>
  svg { width: 100%; display: block; }
</style>
