<script lang="ts">
  import { onMount } from 'svelte';
  import { listerSorties } from '../lib/stockage';
  import { classement, debutMois, debutSemaine, dureeTexte, totauxDepuis, type Sortie } from '../lib/sorties';

  let { onRetour }: { onRetour: () => void } = $props();

  let sorties = $state<Sortie[] | null>(null);
  onMount(async () => {
    sorties = await listerSorties().catch(() => []);
  });

  const maintenant = new Date();
  let semaine = $derived(totauxDepuis(sorties ?? [], debutSemaine(maintenant)));
  let mois = $derived(totauxDepuis(sorties ?? [], debutMois(maintenant)));
  // Meilleure sortie terminée de chaque parcours : elle porte la médaille (spec 0.5, R8).
  let records = $derived(
    new Set([...new Set((sorties ?? []).map((s) => s.parcoursId))].map((id) => classement(sorties ?? [], id)[0]?.id).filter(Boolean))
  );
  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>Retour</button>
    <h1>Mes sorties</h1>
  </header>

  <section class="totaux">
    {#each [{ titre: 'Cette semaine', t: semaine }, { titre: 'Ce mois-ci', t: mois }] as b (b.titre)}
      <div class="bloc">
        <h2>{b.titre}</h2>
        <p><strong>{b.t.sorties}</strong> sortie{b.t.sorties > 1 ? 's' : ''}</p>
        <p><strong>{km(b.t.distance_m)}</strong> km · <strong>{b.t.montee_m}</strong> m de montée</p>
      </div>
    {/each}
  </section>

  {#if sorties && sorties.length === 0}
    <p class="info">Pas encore de sortie enregistrée. Une sortie compte à partir de 1 km et 3 minutes de pédalage.</p>
  {/if}
  <ul>
    {#each sorties ?? [] as s (s.id)}
      <li>
        <div>
          <strong>{s.parcoursNom}</strong>
          <span class="date">{date(s.date)}{#if s.fictive}<em class="fictive"> fictive</em>{/if}</span>
          {#if records.has(s.id)}<span class="medaille"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2l4 6 4-6"></path><circle cx="12" cy="15" r="6"></circle></svg>Record</span>{/if}
        </div>
        <div class="chiffres">
          {#if s.termine}<span class="fini">Terminé</span>{:else}<span>{km(s.distance_m)} km sur {km(s.parcoursLongueur_m)}</span>{/if}
          <span>{dureeTexte(s.duree_s)}</span>
          <span>{km(s.distance_m)} km</span>
          <span>{s.montee_m} m</span>
        </div>
      </li>
    {/each}
  </ul>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 18px; max-width: 1000px; margin: 0 auto; }
  header { display: flex; align-items: center; gap: 20px; }
  h1 { font-size: 32px; margin: 0; }
  .totaux { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
  .bloc { background: var(--carte); border-radius: 18px; padding: 18px 22px; }
  .bloc h2 { margin: 0 0 8px; font-size: 20px; color: var(--doux); font-weight: 600; }
  .bloc p { margin: 4px 0; font-size: 20px; }
  .bloc strong { font-size: 28px; }
  .info { color: var(--doux); font-size: 18px; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li { background: var(--carte); border-radius: 14px; padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
  li strong { font-size: 20px; display: block; }
  .date { color: var(--doux); font-size: 16px; }
  .chiffres { display: flex; gap: 18px; font-size: 18px; flex-wrap: wrap; }
  .fini { color: #8ee0a8; font-weight: 700; }
</style>
