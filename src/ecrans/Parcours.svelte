<script lang="ts">
  // Écran Parcours (spec 0.8, § 3.2) : tous les parcours de la base, avec tri et filtres repliables.
  import { donnees } from '../donnees.svelte';
  import { CLE_GOOGLE, urlVignette } from '../lib/appareil';
  import { classeDifficulte, COULEURS_DIFFICULTE } from '../lib/bibliotheque';
  import { NOM_SUGGESTION, type ParcoursResume } from '../lib/partage';
  import { classement, dureeTexte } from '../lib/sorties';

  let { onRetour, onFiche }: { onRetour: () => void; onFiche: (r: ParcoursResume) => void } = $props();

  type Tri = 'difficulte' | 'recents';
  interface Filtres {
    tri: Tri;
    type: 'tous' | 'col' | 'balade';
    region: string; // '' = toutes
    createur: string; // '' = tous, '@moi' = moi, sinon un prénom
    faits: 'tous' | 'faits' | 'a-faire';
    masques: boolean;
  }
  const CLE = 'velo.filtres.v1';
  const DEFAUT: Filtres = { tri: 'difficulte', type: 'tous', region: '', createur: '', faits: 'tous', masques: false };
  function lireFiltres(): Filtres {
    try {
      return { ...DEFAUT, ...JSON.parse(localStorage.getItem(CLE) ?? '{}') };
    } catch {
      return { ...DEFAUT };
    }
  }
  let f = $state<Filtres>(lireFiltres());
  let ouvert = $state(false);
  $effect(() => {
    localStorage.setItem(CLE, JSON.stringify(f));
  });

  const sortiesTerminees = $derived(donnees.sorties.filter((s) => s.termine && !s.fictive));
  const faits = $derived(new Set(sortiesTerminees.map((s) => s.parcoursId)));
  const regions = $derived([...new Set(donnees.catalogue.map((r) => r.region).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, 'fr')));
  const createurs = $derived([...new Set(donnees.catalogue.filter((r) => !r.createurMoi).map((r) => r.createur))].sort((a, b) => a.localeCompare(b, 'fr')));

  let liste = $derived.by(() => {
    const l = donnees.catalogue.filter((r) => {
      if (r.masque && !f.masques) return false;
      if (f.type !== 'tous' && r.type !== f.type) return false;
      if (f.region && r.region !== f.region) return false;
      if (f.createur === '@moi' ? !r.createurMoi : f.createur && r.createur !== f.createur) return false;
      if (f.faits === 'faits' && !faits.has(r.id)) return false;
      if (f.faits === 'a-faire' && faits.has(r.id)) return false;
      return true;
    });
    return f.tri === 'difficulte'
      ? l.sort((a, b) => a.difficulte - b.difficulte || a.nom.localeCompare(b.nom, 'fr'))
      : l.sort((a, b) => b.cree_le.localeCompare(a.cree_le));
  });

  let resumeFiltres = $derived(
    [
      f.tri === 'difficulte' ? 'Du plus facile au plus dur' : 'Récents',
      f.type === 'col' ? 'Cols' : f.type === 'balade' ? 'Balades' : '',
      f.region,
      f.createur === '@moi' ? 'Créés par moi' : f.createur ? `Créés par ${f.createur}` : '',
      f.faits === 'faits' ? 'Déjà faits' : f.faits === 'a-faire' ? 'Pas encore faits' : '',
      f.masques ? 'Masqués compris' : ''
    ]
      .filter(Boolean)
      .join(' · ')
  );

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>← Carte</button>
    <h1>Parcours</h1>
    {#if donnees.etat === 'hors-ligne'}<span class="etat">Hors connexion : liste de la dernière visite</span>{/if}
  </header>

  <section class="filtres" class:ouvert>
    <button class="resume" aria-expanded={ouvert} onclick={() => (ouvert = !ouvert)}>
      <span>{resumeFiltres}</span>
      <span class="chevron">{ouvert ? '▴ Replier' : '▾ Trier et filtrer'}</span>
    </button>
    {#if ouvert}
      <div class="groupes">
        <div class="groupe">
          <span>Trier</span>
          <button class:actif={f.tri === 'difficulte'} onclick={() => (f.tri = 'difficulte')}>Difficulté</button>
          <button class:actif={f.tri === 'recents'} onclick={() => (f.tri = 'recents')}>Récents</button>
        </div>
        <div class="groupe">
          <span>Type</span>
          <button class:actif={f.type === 'tous'} onclick={() => (f.type = 'tous')}>Tous</button>
          <button class:actif={f.type === 'col'} onclick={() => (f.type = 'col')}>Cols</button>
          <button class:actif={f.type === 'balade'} onclick={() => (f.type = 'balade')}>Balades</button>
        </div>
        <div class="groupe">
          <span>Faits</span>
          <button class:actif={f.faits === 'tous'} onclick={() => (f.faits = 'tous')}>Tous</button>
          <button class:actif={f.faits === 'faits'} onclick={() => (f.faits = 'faits')}>Déjà faits</button>
          <button class:actif={f.faits === 'a-faire'} onclick={() => (f.faits = 'a-faire')}>Pas encore faits</button>
        </div>
        <div class="groupe">
          <label>Région
            <select bind:value={f.region}>
              <option value="">Toutes</option>
              {#each regions as r (r)}<option value={r}>{r}</option>{/each}
            </select>
          </label>
          <label>Créateur
            <select bind:value={f.createur}>
              <option value="">Tous</option>
              <option value="@moi">Moi</option>
              {#each createurs as c (c)}<option value={c}>{c}</option>{/each}
            </select>
          </label>
          <label class="case"><input type="checkbox" bind:checked={f.masques} /> Afficher les masqués</label>
        </div>
      </div>
    {/if}
  </section>

  {#if !liste.length}
    <div class="vide">
      {#if donnees.catalogue.length}
        <p>Aucun parcours avec ces filtres.</p>
        <button class="bouton" onclick={() => (f = { ...DEFAUT, tri: f.tri })}>Tout afficher</button>
      {:else if donnees.etat === 'inconnu'}
        <p>Chargement des parcours…</p>
      {:else}
        <p>Aucun parcours pour l’instant. Choisis un col sur la carte pour en générer un.</p>
      {/if}
    </div>
  {/if}

  <ul>
    {#each liste as r (r.id)}
      {@const meilleure = classement(sortiesTerminees, r.id)[0]}
      <li>
        <button class="ligne" class:masque={r.masque} onclick={() => onFiche(r)}>
          <span class="photo">
            {#if r.vignette && CLE_GOOGLE}<img src={urlVignette(r.vignette.pano, r.vignette.cap)} alt="" loading="lazy" />{/if}
            {#if faits.has(r.id)}<span class="coche" aria-label="Déjà fait">✓</span>{/if}
          </span>
          <span class="texte">
            <span class="nom">{r.nom}</span>
            <span class="sous">{r.sous_titre}</span>
            <span class="infos">
              <span class="type">{r.type === 'col' ? 'Col' : 'Balade'}</span>
              {#if r.region}<span>{r.region}</span>{/if}
              <span>{km(r.longueur_m)} km · {r.denivele_m} m</span>
              <span class="diff" style:color={COULEURS_DIFFICULTE[classeDifficulte(r.difficulte)]}>{classeDifficulte(r.difficulte)}</span>
            </span>
            <span class="infos petit">
              <span>{r.createur === NOM_SUGGESTION ? `${NOM_SUGGESTION}${r.suggestion ? ` du ${new Date(r.suggestion).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''}` : `par ${r.createurMoi ? 'moi' : r.createur}`}</span>
              {#if meilleure}<span class="record">Mon meilleur temps : {dureeTexte(meilleure.duree_s)}</span>{/if}
              {#if r.masque}<span>masqué</span>{/if}
            </span>
          </span>
        </button>
      </li>
    {/each}
  </ul>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px 36px; display: flex; flex-direction: column; gap: 16px; max-width: 1100px; margin: 0 auto; box-sizing: border-box; }
  header { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
  h1 { font-size: 34px; margin: 0; }
  .etat { color: var(--doux); font-size: 15px; }
  .filtres { background: var(--carte); border-radius: 16px; }
  .resume { width: 100%; display: flex; justify-content: space-between; gap: 12px; background: none; padding: 14px 18px; font-size: 18px; text-align: left; }
  .chevron { color: #7db8ea; white-space: nowrap; }
  .groupes { display: flex; flex-direction: column; gap: 12px; padding: 0 18px 16px; }
  .groupe { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .groupe > span { width: 70px; color: var(--doux); font-size: 16px; }
  .groupe button { background: #18212a; border-radius: 20px; padding: 10px 16px; font-size: 17px; border: 2px solid transparent; }
  .groupe button.actif { border-color: #3a86c8; background: #1d3347; font-weight: 700; }
  label { display: flex; align-items: center; gap: 8px; font-size: 16px; color: var(--doux); }
  select { font: inherit; font-size: 17px; padding: 8px 10px; border-radius: 10px; background: #10161c; color: var(--texte); border: 1px solid #3a4a58; }
  .case input { width: 22px; height: 22px; }
  .vide { text-align: center; color: var(--doux); font-size: 18px; display: flex; flex-direction: column; align-items: center; gap: 10px; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .ligne { width: 100%; display: flex; gap: 16px; text-align: left; background: var(--carte); border-radius: 16px; padding: 0; overflow: hidden; }
  .ligne.masque { opacity: 0.55; }
  .photo { position: relative; width: 170px; min-height: 110px; flex: none; background: linear-gradient(160deg, #2f4f63, #1b242d); }
  .photo img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .coche { position: absolute; top: 8px; left: 8px; width: 30px; height: 30px; border-radius: 50%; background: var(--vert); color: #fff; font-weight: 800; display: flex; align-items: center; justify-content: center; font-size: 18px; }
  .texte { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px 12px 0; min-width: 0; }
  .nom { font-size: 21px; font-weight: 700; }
  .sous { font-size: 15px; color: var(--doux); }
  .infos { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 16px; }
  .infos.petit { font-size: 14px; color: var(--doux); }
  .type { font-weight: 700; color: var(--orange); }
  .diff { font-weight: 700; }
  .record { color: #8ee0a8; font-weight: 700; }
  @media (max-width: 700px) {
    main { padding: 14px; }
    .photo { width: 110px; }
    .nom { font-size: 18px; }
  }
</style>
