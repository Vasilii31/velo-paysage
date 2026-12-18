<script lang="ts">
  // Écran de génération partagé par les cols et les balades (spec 0.8, § 7.2).
  let { fait, total, debut, etape = 'Photos Street View', onAnnuler }: { fait: number; total: number; debut: number; etape?: string; onAnnuler: () => void } =
    $props();
  let restant = $derived.by(() => {
    if (fait < 40) return 'calcul du temps restant…';
    const ecoule = (Date.now() - debut) / 1000;
    const s = (ecoule / fait) * (total - fait);
    return s < 60 ? 'moins d’une minute' : `environ ${Math.ceil(s / 60)} min`;
  });
  let pct = $derived(total > 0 ? Math.round((fait / total) * 100) : 0);
</script>

<div class="generation">
  <p><strong>Génération du parcours</strong> · {restant}</p>
  <div class="barre" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct}>
    <span style:width="{pct}%"></span>
  </div>
  <p class="petit">{etape} : {fait} / {total}</p>
  <div class="boutons"><button class="bouton secondaire" onclick={onAnnuler}>Annuler</button></div>
</div>

<style>
  .generation { margin-top: 10px; }
  .generation p { margin: 0 0 8px; font-size: 17px; }
  .petit { color: var(--doux); font-size: 15px; margin: 8px 0 0; }
  .barre { height: 12px; border-radius: 6px; background: #26313b; overflow: hidden; }
  .barre span { display: block; height: 100%; background: #3a86c8; transition: width 0.4s; }
  .boutons { display: flex; gap: 12px; margin-top: 14px; }
</style>
