<script lang="ts">
  // Mes sorties (spec 0.8, § 6.2) : calendrier des 8 dernières semaines, totaux, liste.
  // Olivier peut choisir un autre compte (sa mère) et voir ses sorties en lecture seule.
  import { onMount } from 'svelte';
  import { classement, debutMois, debutSemaine, dureeTexte, etoilesSemaine, jourLocal, joursRoules, totauxDepuis, type Sortie } from '../lib/sorties';
  import { app } from '../etat.svelte';
  import { donnees } from '../donnees.svelte';

  let { onRetour }: { onRetour: () => void } = $props();

  let comptes = $state<{ email: string; prenom: string | null }[]>([]);
  let compte = $state(''); // '' = moi
  let autres = $state<Sortie[] | null>(null);
  let erreur = $state<string | null>(null);

  onMount(async () => {
    if (donnees.admin) comptes = await donnees.comptes().catch(() => []);
  });
  async function choisir(email: string) {
    compte = email;
    erreur = null;
    autres = null;
    if (!email) return;
    try {
      autres = await donnees.sortiesDe(email);
    } catch {
      erreur = 'Sorties de ce compte indisponibles hors connexion.';
      autres = [];
    }
  }

  let sorties = $derived(compte ? (autres ?? []) : donnees.sorties);
  const maintenant = new Date();
  let semaine = $derived(totauxDepuis(sorties, debutSemaine(maintenant)));
  let mois = $derived(totauxDepuis(sorties, debutMois(maintenant)));
  let records = $derived(
    new Set([...new Set(sorties.map((s) => s.parcoursId))].map((id) => classement(sorties, id)[0]?.id).filter(Boolean))
  );

  // Calendrier : 8 semaines, du lundi au dimanche, la plus ancienne en haut.
  let jours = $derived(joursRoules(sorties));
  let semaines = $derived.by(() => {
    const lundi = debutSemaine(maintenant);
    return Array.from({ length: 8 }, (_, k) => {
      const debut = new Date(lundi);
      debut.setDate(debut.getDate() - (7 - k) * 7);
      const d7 = Array.from({ length: 7 }, (_, j) => {
        const d = new Date(debut);
        d.setDate(d.getDate() + j);
        return d;
      });
      return { debut, jours: d7, etoiles: etoilesSemaine(sorties, debut) };
    });
  });
  const objectif = $derived(app.reglages.objectifSemaine);
  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>Retour</button>
    <h1>{compte ? `Sorties de ${comptes.find((c) => c.email === compte)?.prenom ?? compte}` : 'Mes sorties'}</h1>
    {#if comptes.length > 1}
      <select value={compte} onchange={(e) => choisir((e.currentTarget as HTMLSelectElement).value)} aria-label="Compte">
        <option value="">Moi</option>
        {#each comptes.filter((c) => c.email !== donnees.compte?.email) as c (c.email)}
          <option value={c.email}>{c.prenom ?? c.email}</option>
        {/each}
      </select>
    {/if}
  </header>
  {#if erreur}<p class="info">{erreur}</p>{/if}

  <section class="calendrier" aria-label="8 dernières semaines">
    <div class="ligne-cal entete-cal">
      <span></span>
      {#each ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as j, i (i)}<span>{j}</span>{/each}
      <span></span>
    </div>
    {#each semaines as sem (sem.debut.getTime())}
      <div class="ligne-cal">
        <span class="date-sem">{sem.debut.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
        {#each sem.jours as d (d.getTime())}
          <span class="jour" class:roule={jours.has(jourLocal(d))} class:futur={d > maintenant}></span>
        {/each}
        <span class="etoile-sem">{sem.etoiles >= objectif ? '★' : ''}</span>
      </div>
    {/each}
  </section>

  <section class="totaux">
    {#each [{ titre: 'Cette semaine', t: semaine }, { titre: 'Ce mois-ci', t: mois }] as b (b.titre)}
      <div class="bloc">
        <h2>{b.titre}</h2>
        <p><strong>{b.t.sorties}</strong> sortie{b.t.sorties > 1 ? 's' : ''}</p>
        <p><strong>{km(b.t.distance_m)}</strong> km · <strong>{b.t.montee_m}</strong> m de montée</p>
      </div>
    {/each}
  </section>

  {#if sorties.length === 0}
    <p class="info">Pas encore de sortie enregistrée. Une sortie compte à partir de 1 km et 3 minutes de pédalage.</p>
  {/if}
  <ul>
    {#each sorties as s (s.id)}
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
  select { font: inherit; font-size: 18px; padding: 10px; border-radius: 10px; background: var(--carte); color: var(--texte); border: 1px solid #3a4a58; margin-left: auto; }
  .calendrier { background: var(--carte); border-radius: 18px; padding: 14px 18px; display: flex; flex-direction: column; gap: 6px; }
  .ligne-cal { display: grid; grid-template-columns: 70px repeat(7, 1fr) 40px; gap: 6px; align-items: center; }
  .entete-cal span { text-align: center; color: var(--doux); font-size: 14px; }
  .date-sem { color: var(--doux); font-size: 14px; }
  .jour { height: 26px; border-radius: 6px; background: #26313b; }
  .jour.roule { background: var(--vert); }
  .jour.futur { opacity: 0.35; }
  .etoile-sem { color: #f2c230; font-size: 24px; text-align: center; }
</style>
