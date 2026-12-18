<script lang="ts">
  // Fiche d'un parcours (spec 0.8, § 3.2) : Rouler, choix du fantôme, Masquer ; Supprimer pour Olivier.
  import { onMount } from 'svelte';
  import type { Parcours } from '../lib/parcours';
  import type { ParcoursResume } from '../lib/partage';
  import { classement, dureeTexte, type Sortie } from '../lib/sorties';
  import { pleinEcran } from '../lib/appareil';
  import { trousDeCouverture } from '../lib/preparation';
  import { classeDifficulte } from '../lib/bibliotheque';
  import { app } from '../etat.svelte';
  import { donnees } from '../donnees.svelte';
  import Profil from '../composants/Profil.svelte';

  let {
    resume,
    onRetour,
    onRouler
  }: { resume: ParcoursResume; onRetour: () => void; onRouler: (p: Parcours, fantome: Sortie | null) => void } = $props();

  let parcours = $state<Parcours | null>(null);
  let chargement = $state(true);
  let toutes = $state<Sortie[]>([]);
  let choix = $state<string>('meilleure'); // 'meilleure', 'derniere', 'aucun' ou l'identifiant d'une sortie
  let confirmer = $state(false);
  let message = $state<string | null>(null);

  onMount(async () => {
    const id = resume.id;
    const [p, s] = await Promise.all([donnees.parcours(id), donnees.sortiesDuParcours(id)]);
    parcours = p;
    // Les miennes viennent de la copie de l'appareil (sorties en attente d'envoi et fictives comprises).
    toutes = [...s.filter((x) => x.moi === false), ...donnees.sorties.filter((x) => x.parcoursId === id).map((x) => ({ ...x, moi: true }))];
    chargement = false;
  });

  const avecPassages = (s: Sortie) => s.termine && (s.passages?.length ?? 0) > 1;
  let miennes = $derived(toutes.filter((s) => s.moi !== false));
  let classees = $derived(classement(miennes, resume.id));
  let arretees = $derived(miennes.filter((s) => !s.termine));
  let derniere = $derived(miennes.filter(avecPassages).sort((a, b) => b.date.localeCompare(a.date))[0] ?? null);
  let meilleure = $derived(classement(miennes.filter(avecPassages), resume.id)[0] ?? null);
  // Une sortie par autre compte : sa meilleure.
  let autres = $derived.by(() => {
    const parPrenom = new Map<string, Sortie>();
    for (const s of classement(toutes.filter((x) => x.moi === false && avecPassages(x)), resume.id)) {
      const k = s.prenom ?? '?';
      if (!parPrenom.has(k)) parPrenom.set(k, s);
    }
    return [...parPrenom.values()];
  });
  let fantome = $derived(
    choix === 'aucun' ? null : choix === 'derniere' ? derniere : choix === 'meilleure' ? meilleure : (autres.find((s) => s.id === choix) ?? null)
  );
  let sourcePrete = $derived(app.reglages.simulation || app.etatCapteur === 'connecte');

  function rouler() {
    if (!parcours) return;
    if (!sourcePrete) {
      message = 'Connecte d’abord le capteur (sur la carte), ou active le mode simulation dans les réglages.';
      return;
    }
    pleinEcran();
    onRouler(parcours, fantome ? $state.snapshot(fantome) : null);
  }

  async function basculerMasque() {
    await donnees.masquer(resume.id, !resume.masque);
    onRetour();
  }
  async function supprimer() {
    await donnees.supprimer(resume.id);
    onRetour();
  }

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>Retour</button>
    <div class="titre">
      <h1>{resume.nom}</h1>
      <p>{resume.sous_titre}</p>
    </div>
    <button class="bouton" disabled={!parcours} onclick={rouler}>Rouler</button>
  </header>
  {#if message}<p class="erreur">{message}</p>{/if}
  <p class="chiffres">
    {km(resume.longueur_m)} km · {resume.denivele_m} m de montée · {classeDifficulte(resume.difficulte).toLowerCase()}
    {#if resume.region} · {resume.region}{/if} · créé par {resume.createurMoi ? 'moi' : resume.createur}
  </p>
  {#if parcours}
    <Profil points={parcours.points} trous={trousDeCouverture(parcours)} hauteur={100} />
  {:else if chargement}
    <p class="info">Chargement du parcours…</p>
  {:else}
    <p class="erreur">Parcours indisponible hors connexion.</p>
  {/if}

  <h2>Rouler contre…</h2>
  <div class="choix">
    {#if meilleure}
      <label><input type="radio" bind:group={choix} value="meilleure" /> Mon meilleur temps ({dureeTexte(meilleure.duree_s)})</label>
    {/if}
    {#if derniere && derniere.id !== meilleure?.id}
      <label><input type="radio" bind:group={choix} value="derniere" /> Ma dernière sortie ({dureeTexte(derniere.duree_s)}, le {date(derniere.date)})</label>
    {/if}
    {#each autres as s (s.id)}
      <label><input type="radio" bind:group={choix} value={s.id} /> {s.prenom} ({dureeTexte(s.duree_s)})</label>
    {/each}
    <label><input type="radio" bind:group={choix} value="aucun" /> Personne</label>
    {#if !meilleure && !autres.length}<p class="info">Pas encore de sortie terminée sur ce parcours : pas de fantôme.</p>{/if}
  </div>

  <h2>Mes sorties terminées</h2>
  {#if !classees.length}<p class="info">Pas encore de sortie terminée sur ce parcours.</p>{/if}
  <ol>
    {#each classees as s, i (s.id)}
      <li class:meilleure={i === 0}>
        <span class="rang">{i + 1}</span>
        <span class="temps">{dureeTexte(s.duree_s)}</span>
        {#if i === 0}<span class="medaille">Record</span>{/if}
        <span>{date(s.date)}{#if s.fictive}<em class="fictive"> fictive</em>{/if}</span>
        <span>{s.vitesseMoyenne_kmh.toLocaleString('fr-FR')} km/h · {s.cadenceMoyenne} tr/min</span>
      </li>
    {/each}
  </ol>
  {#if arretees.length}
    <h2>Sorties arrêtées en route</h2>
    <ul>
      {#each arretees as s (s.id)}
        <li><span>{date(s.date)}</span><span>{km(s.distance_m)} km sur {km(s.parcoursLongueur_m)} en {dureeTexte(s.duree_s)}</span></li>
      {/each}
    </ul>
  {/if}

  <div class="actions">
    <button class="bouton secondaire" onclick={basculerMasque}>{resume.masque ? 'Ne plus masquer' : 'Masquer de ma liste'}</button>
    {#if donnees.admin}
      {#if confirmer}
        <button class="bouton danger" onclick={supprimer}>Oui, supprimer pour tout le monde (avec ses sorties)</button>
        <button class="bouton secondaire" onclick={() => (confirmer = false)}>Annuler</button>
      {:else}
        <button class="bouton secondaire" onclick={() => (confirmer = true)}>Supprimer</button>
      {/if}
    {/if}
  </div>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 14px; max-width: 1000px; margin: 0 auto; box-sizing: border-box; }
  header { display: flex; align-items: center; gap: 20px; }
  .titre { flex: 1; }
  h1 { font-size: 30px; margin: 0; }
  .titre p { margin: 4px 0 0; color: var(--doux); font-size: 17px; }
  h2 { font-size: 22px; margin: 10px 0 0; }
  .chiffres { font-size: 19px; font-weight: 600; margin: 0; }
  .info { color: var(--doux); font-size: 17px; margin: 0; }
  .erreur { color: #ffb3ad; font-size: 17px; margin: 0; }
  .choix { display: flex; flex-direction: column; gap: 8px; }
  .choix label { display: flex; align-items: center; gap: 12px; font-size: 19px; background: var(--carte); padding: 12px 16px; border-radius: 12px; }
  .choix input { width: 24px; height: 24px; }
  ol, ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li { background: var(--carte); border-radius: 14px; padding: 12px 18px; display: flex; gap: 20px; align-items: center; font-size: 18px; flex-wrap: wrap; }
  .rang { font-weight: 800; color: var(--doux); width: 24px; }
  .temps { font-size: 22px; font-weight: 700; min-width: 100px; }
  .meilleure { background: #1f3b2a; border: 2px solid var(--vert); }
  .meilleure .temps { color: #8ee0a8; }
  .actions { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 12px; }
  .danger { background: var(--rouge); }
</style>
