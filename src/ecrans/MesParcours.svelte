<script lang="ts">
  import { onMount } from 'svelte';
  import { CATALOGUE, type EntreeCatalogue } from '../data/catalogue';
  import type { Parcours } from '../lib/parcours';
  import { chargerParcours, ecrireParcoursLocal, listerParcoursLocaux, supprimerParcoursLocal } from '../lib/stockage';
  import { preparerParcours } from '../lib/preparation';
  import { CLE_GOOGLE, pleinEcran, urlVignette } from '../lib/appareil';
  import { classement, dateCourte, dureeTexte, type Sortie } from '../lib/sorties';
  import { listerSorties } from '../lib/stockage';
  import { app } from '../etat.svelte';

  // « Mes parcours » (menu de la carte, spec 0.4 § 3) : les cartes de la 0.3, avec les 4 meilleures performances.
  let {
    onRetour,
    onDemarrer,
    onFiche
  }: {
    onRetour: () => void;
    onDemarrer: (p: Parcours) => void;
    onFiche: (p: Parcours) => void;
  } = $props();

  let sorties = $state<Sortie[]>([]);

  /** Une carte de « Mes parcours » : un exemple (préparé ou non) ou un parcours de l'utilisatrice. */
  interface Carte {
    id: string;
    nom: string;
    sousTitre: string;
    parcours: Parcours | null;
    exemple: EntreeCatalogue | null;
  }

  let exemples = $state<Record<string, Parcours | null>>({});
  let siens = $state<Parcours[]>([]);
  let enPreparation = $state<string | null>(null);
  let progression = $state('');
  let erreur = $state<string | null>(null);
  let message = $state<string | null>(null);
  let menu = $state<Carte | null>(null);
  let renommage = $state('');
  let confirmerSuppression = $state(false);

  const ids = new Set(CATALOGUE.map((e) => e.id));

  async function recharger() {
    for (const e of CATALOGUE) exemples[e.id] = await chargerParcours(e.id);
    const tous = await listerParcoursLocaux().catch(() => []);
    siens = tous.filter((p) => !ids.has(p.id)).sort((a, b) => b.prepare_le.localeCompare(a.prepare_le));
    sorties = await listerSorties().catch(() => []);
  }
  onMount(() => {
    recharger();
  });
  const nbSorties = (id: string) => sorties.filter((s) => s.parcoursId === id).length;

  let cartes = $derived<Carte[]>([
    ...siens.map((p) => ({ id: p.id, nom: p.nom, sousTitre: p.sous_titre ?? '', parcours: p, exemple: null })),
    ...CATALOGUE.map((e) => ({ id: e.id, nom: e.nom, sousTitre: e.lieu, parcours: exemples[e.id] ?? null, exemple: e }))
  ]);

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  async function preparer(c: Carte) {
    const passages = c.parcours?.passages ?? c.exemple?.passages;
    if (!passages) return;
    erreur = null;
    enPreparation = c.id;
    menu = null;
    try {
      const p = await preparerParcours(
        {
          id: c.id,
          nom: c.nom,
          type: c.exemple ? 'exemple' : (c.parcours?.type ?? 'balade'),
          sous_titre: c.sousTitre,
          passages
        },
        CLE_GOOGLE,
        (etape, fait, total) => {
          progression = total > 1 ? `${etape} : ${Math.round((fait / total) * 100)} %` : `${etape}…`;
        }
      );
      await ecrireParcoursLocal(p);
      await recharger();
    } catch (err) {
      erreur = err instanceof Error ? err.message : String(err);
    } finally {
      enPreparation = null;
      progression = '';
    }
  }

  function toucher(c: Carte) {
    if (enPreparation) return;
    if (!c.parcours) {
      if (CLE_GOOGLE) preparer(c);
      return;
    }
    if (!sourcePrete) {
      message = 'Connecte d’abord le capteur (en haut), ou active le mode simulation dans les réglages.';
      return;
    }
    pleinEcran();
    onDemarrer(c.parcours);
  }

  // Appui long (0,7 s) : menu Renommer / Supprimer
  let minuterie: ReturnType<typeof setTimeout> | null = null;
  let appuiLong = false;
  function debutAppui(c: Carte) {
    appuiLong = false;
    minuterie = setTimeout(() => {
      appuiLong = true;
      ouvrirMenu(c);
    }, 700);
  }
  function finAppui() {
    if (minuterie) clearTimeout(minuterie);
  }
  function clic(c: Carte) {
    if (appuiLong) return; // l'appui long a déjà ouvert le menu
    toucher(c);
  }
  function ouvrirMenu(c: Carte) {
    menu = c;
    renommage = c.nom;
    confirmerSuppression = false;
  }

  async function renommer() {
    if (!menu?.parcours || !renommage.trim()) return;
    await ecrireParcoursLocal({ ...$state.snapshot(menu.parcours), nom: renommage.trim() });
    menu = null;
    await recharger();
  }

  async function supprimer() {
    if (!menu) return;
    await supprimerParcoursLocal(menu.id);
    menu = null;
    await recharger();
  }

  function telecharger(p: Parcours) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(p)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${p.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>← Carte</button>
    <h1>Mes parcours</h1>
    <span class="aide-titre">Touche un parcours pour rouler · appui long pour renommer ou supprimer</span>
  </header>
  {#if !CLE_GOOGLE}
    <p class="erreur">Clé Google absente : l'app ne peut pas afficher Street View (voir le guide de mise en place).</p>
  {/if}

  {#if erreur}<p class="erreur">{erreur}</p>{/if}
  {#if message}<p class="info">{message}</p>{/if}

  <section class="grille">
    {#each cartes as c (c.id)}
      {@const p = c.parcours}
      {@const meilleures = p ? classement(sorties, p.id).slice(0, 4) : []}
      {@const n = p ? nbSorties(p.id) : 0}
      <div class="carte" class:a-preparer={!p}>
        <button
          class="zone"
          onpointerdown={() => debutAppui(c)}
          onpointerup={finAppui}
          onpointerleave={finAppui}
          onpointercancel={finAppui}
          oncontextmenu={(e) => e.preventDefault()}
          onclick={() => clic(c)}
        >
          <span class="photo">
            {#if p?.vignette && CLE_GOOGLE}
              <img src={urlVignette(p.vignette.pano, p.vignette.cap)} alt="" loading="lazy" />
            {/if}
            {#if p?.type === 'col'}<span class="badge">Col</span>{/if}
          </span>
          <span class="texte">
            <span class="nom">{c.nom}</span>
            {#if c.sousTitre}<span class="sous">{c.sousTitre}</span>{/if}
            {#if enPreparation === c.id}
              <span class="chiffres bleu">{progression || 'Préparation…'}</span>
            {:else if p}
              <span class="chiffres">{km(p.longueur_m)} km · {p.denivele_positif_m} m de montée</span>
              {#if !p.version}<span class="petit">Préparé avec l'ancienne version : appui long pour repréparer</span>
              {:else if p.avertissements?.length}<span class="petit">{p.avertissements[0]}</span>{/if}
            {:else}
              <span class="chiffres bleu">Préparer ce parcours</span>
            {/if}
          </span>
        </button>
        {#if p && n}
          <div class="perfs">
            {#each meilleures as s, i (s.id)}
              <span class="perf" class:meilleure={i === 0}>
                {#if i === 0}<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-label="Meilleur temps"><path d="M12 2l3 6.9 7.5.6-5.7 4.9 1.8 7.4L12 17.8 5.4 21.8l1.8-7.4L1.5 9.5 9 8.9z"></path></svg>{/if}
                {dateCourte(s.date)} · {dureeTexte(s.duree_s)}{#if s.fictive}<em class="fictive"> fictive</em>{/if}
              </span>
            {/each}
            <button class="lien" onclick={() => onFiche(p)}>Voir {n > 1 ? `les ${n} sorties` : 'la sortie'}</button>
          </div>
        {/if}
      </div>
    {/each}
  </section>
</main>

{#if menu}
  <div class="voile" role="presentation" onclick={() => (menu = null)}>
    <div class="menu" role="dialog" aria-label="Parcours {menu.nom}" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
      <h3>{menu.nom}</h3>
      {#if menu.parcours}
        <label>
          Nom du parcours
          <input bind:value={renommage} maxlength="60" />
        </label>
        <button class="bouton" onclick={renommer}>Renommer</button>
      {/if}
      {#if menu.parcours?.passages || menu.exemple}
        <button class="bouton secondaire" onclick={() => preparer(menu!)}>
          {menu.parcours ? 'Repréparer (relief et photos à jour)' : 'Préparer'}
        </button>
      {/if}
      {#if menu.parcours}
        {#if confirmerSuppression}
          <button class="bouton danger" onclick={supprimer}>Oui, supprimer « {menu.nom} »</button>
        {:else}
          <button class="bouton secondaire" onclick={() => (confirmerSuppression = true)}>Supprimer</button>
        {/if}
        <button class="lien" onclick={() => telecharger(menu!.parcours!)}>Télécharger le fichier</button>
      {/if}
      <button class="bouton secondaire" onclick={() => (menu = null)}>Fermer</button>
    </div>
  </div>
{/if}

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px 36px; display: flex; flex-direction: column; gap: 20px; }
  header { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
  .aide-titre { color: var(--doux); font-size: 16px; }
  h1 { font-size: 34px; margin: 0; }
  .erreur { color: #ffb3ad; font-size: 18px; margin: 0; }
  .info { color: var(--doux); font-size: 18px; margin: 0; }
  .grille { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 18px; }
  .carte { background: var(--carte); border-radius: 18px; overflow: hidden; display: flex; flex-direction: column; }
  .zone {
    background: none; padding: 0; text-align: left; display: flex; flex-direction: column; flex: 1;
    user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  }
  .perfs { display: flex; flex-direction: column; gap: 3px; padding: 0 16px 14px; font-size: 15px; }
  .perf { color: var(--doux); display: flex; align-items: center; gap: 6px; }
  .meilleure { color: #8ee0a8; font-weight: 700; }
  .perfs .lien { align-self: flex-start; }
  .a-preparer { border: 2px dashed #3a4a58; background: #18212a; }
  .photo { position: relative; display: block; height: 150px; background: linear-gradient(160deg, #2f4f63, #1b242d); }
  .photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .badge { position: absolute; top: 10px; left: 10px; background: var(--orange); color: #10161c; font-size: 14px; font-weight: 800; padding: 4px 10px; border-radius: 8px; }
  .texte { display: flex; flex-direction: column; gap: 5px; padding: 14px 16px 16px; }
  .nom { font-size: 20px; font-weight: 700; }
  .sous { font-size: 15px; color: var(--doux); }
  .chiffres { font-size: 16px; font-weight: 600; }
  .bleu { color: #7db8ea; }
  .petit { font-size: 13px; color: var(--doux); }
  .voile { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center; z-index: 10; }
  .menu { background: var(--carte); border-radius: 20px; padding: 24px; width: min(460px, 92vw); display: flex; flex-direction: column; gap: 12px; }
  .menu h3 { margin: 0 0 4px; font-size: 24px; }
  .menu label { display: flex; flex-direction: column; gap: 6px; font-size: 16px; color: var(--doux); }
  .menu input { font: inherit; font-size: 20px; padding: 12px; border-radius: 10px; border: 1px solid #3a4a58; background: #10161c; color: var(--texte); }
  .danger { background: var(--rouge); }
  .lien { background: none; text-decoration: underline; color: var(--doux); font-size: 15px; padding: 4px 0; }
</style>
