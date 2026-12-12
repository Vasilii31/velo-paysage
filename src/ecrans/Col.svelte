<script lang="ts">
  import { chercherCol, chercherLieu, calculerMontee, proposerMontees, type Lieu, type Montee } from '../lib/recherche';
  import { preparerParcours } from '../lib/preparation';
  import { ecrireParcoursLocal } from '../lib/stockage';
  import { CLE_GOOGLE } from '../lib/appareil';
  import Profil from '../composants/Profil.svelte';
  import CarteTrace from '../composants/CarteTrace.svelte';

  let { onRetour }: { onRetour: () => void } = $props();

  let texte = $state('');
  let cols = $state<Lieu[] | null>(null);
  let col = $state<Lieu | null>(null);
  let montees = $state<Montee[] | null>(null);
  let choisie = $state<Montee | null>(null);
  let autreVillage = $state('');
  let villages = $state<Lieu[] | null>(null);
  let attente = $state<string | null>(null);
  let erreur = $state<string | null>(null);

  const km = (m: number) => (m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const pct = (p: number) => p.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

  async function tache(message: string, f: () => Promise<void>) {
    erreur = null;
    attente = message;
    try {
      await f();
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    } finally {
      attente = null;
    }
  }

  const chercher = () =>
    tache('Recherche du col…', async () => {
      cols = await chercherCol(texte);
    });

  const choisirCol = (c: Lieu) =>
    tache('Recherche des villages au pied…', async () => {
      col = c;
      montees = null;
      montees = await proposerMontees(c, (etape, fait, total) => {
        attente = total > 1 ? `${etape} ${fait}/${total}…` : `${etape}…`;
      });
    });

  const chercherVillage = () =>
    tache('Recherche du village…', async () => {
      villages = await chercherLieu(autreVillage);
    });

  const depuisVillage = (v: Lieu) =>
    tache(`Calcul de la montée depuis ${v.nom}…`, async () => {
      choisie = await calculerMontee(v, col!);
      villages = null;
    });

  const nomParcours = (m: Montee) => `${m.sommet.nom} depuis ${m.depart.nom}`;
  let pentMax = $derived.by(() => {
    if (!choisie) return 0;
    let max = 0;
    // sur 800 m, pour ne pas prendre le bruit du relief pour une rampe
    for (let i = 2; i < choisie.profil.length; i++) {
      const a = choisie.profil[i - 2];
      const b = choisie.profil[i];
      if (b.d > a.d) max = Math.max(max, ((b.alt - a.alt) / (b.d - a.d)) * 100);
    }
    return Math.min(12, max);
  });

  const preparer = () =>
    tache('Préparation…', async () => {
      const m = choisie!;
      const p = await preparerParcours(
        {
          id: `col-${Date.now()}`,
          nom: nomParcours(m),
          type: 'col',
          sous_titre: `depuis ${m.depart.nom}`,
          passages: [m.depart, m.sommet]
        },
        CLE_GOOGLE,
        (etape, fait, total) => {
          attente = total > 1 ? `${etape} : ${Math.round((fait / total) * 100)} %` : `${etape}…`;
        }
      );
      await ecrireParcoursLocal(p);
      onRetour();
    });

  function retour() {
    if (attente) return;
    if (choisie) choisie = null;
    else if (col) {
      col = null;
      montees = null;
    } else onRetour();
  }
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={retour} disabled={!!attente}>Retour</button>
    <h1>Monter un col</h1>
  </header>

  {#if erreur}<p class="erreur">{erreur}</p>{/if}
  {#if attente}<p class="attente">{attente}</p>{/if}

  {#if !col}
    <form class="recherche" onsubmit={(e) => { e.preventDefault(); chercher(); }}>
      <label for="col">Nom du col ou du sommet</label>
      <div class="ligne">
        <input id="col" bind:value={texte} placeholder="Ventoux, Galibier, Tourmalet…" autocomplete="off" />
        <button class="bouton" type="submit" disabled={!texte.trim() || !!attente}>Chercher</button>
      </div>
    </form>
    {#if cols}
      {#if cols.length === 0}
        <p class="info">Aucun col trouvé. Essaie avec un autre nom, par exemple « col du Galibier ».</p>
      {/if}
      <ul class="liste">
        {#each cols as c (c.lat + ',' + c.lng)}
          <li>
            <button class="choix" onclick={() => choisirCol(c)} disabled={!!attente}>
              <strong>{c.nom}</strong>
              <span>{c.altitude ? `${c.altitude} m · ` : ''}{c.detail}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {:else if !choisie}
    <h2>{col.nom}{col.altitude ? ` (${col.altitude} m)` : ''}</h2>
    {#if montees}
      {#if montees.length === 0}
        <p class="info">Je n'ai pas trouvé de montée depuis un village au pied. Tape un village de départ ci-dessous.</p>
      {:else}
        <p class="info">Choisis ton village de départ :</p>
      {/if}
      <ul class="liste">
        {#each montees as m (m.depart.nom)}
          <li>
            <button class="choix" onclick={() => (choisie = m)}>
              <strong>Depuis {m.depart.nom}</strong>
              <span>{km(m.longueur_m)} km · {m.denivele_m} m de montée · {pct(m.pente_moyenne)} % de moyenne</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if montees || erreur}
      <form class="recherche" onsubmit={(e) => { e.preventDefault(); chercherVillage(); }}>
        <label for="village">Autre village de départ</label>
        <div class="ligne">
          <input id="village" bind:value={autreVillage} placeholder="Nom du village" autocomplete="off" />
          <button class="bouton secondaire" type="submit" disabled={!autreVillage.trim() || !!attente}>Chercher</button>
        </div>
      </form>
      {#if villages}
        <ul class="liste">
          {#each villages as v (v.lat + ',' + v.lng)}
            <li>
              <button class="choix" onclick={() => depuisVillage(v)} disabled={!!attente}>
                <strong>{v.nom}</strong><span>{v.detail}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {:else}
    <div class="detail">
      <div class="carte"><CarteTrace trace={choisie.trace} /></div>
      <div class="infos">
        <h2>{nomParcours(choisie)}</h2>
        <p class="chiffres">
          {km(choisie.longueur_m)} km · {choisie.denivele_m} m de montée<br />
          {pct(choisie.pente_moyenne)} % de moyenne · jusqu'à {pct(pentMax)} %
        </p>
        <Profil points={choisie.profil} hauteur={110} />
        <p class="info">La préparation prend une à deux minutes. Le parcours s'arrête au sommet.</p>
        <button class="bouton gros" onclick={preparer} disabled={!!attente}>Préparer</button>
      </div>
    </div>
  {/if}
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; gap: 20px; }
  h1 { font-size: 32px; margin: 0; }
  h2 { font-size: 26px; margin: 0; }
  .recherche { display: flex; flex-direction: column; gap: 8px; max-width: 760px; }
  label { font-size: 18px; color: var(--doux); }
  .ligne { display: flex; gap: 12px; }
  input { flex: 1; font: inherit; font-size: 22px; padding: 14px 16px; border-radius: 14px; border: 1px solid #3a4a58; background: var(--carte); color: var(--texte); }
  .liste { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
  .choix { width: 100%; text-align: left; background: var(--carte); border-radius: 14px; padding: 16px 20px; display: flex; flex-direction: column; gap: 4px; }
  .choix strong { font-size: 22px; }
  .choix span { font-size: 17px; color: var(--doux); }
  .erreur { color: #ffb3ad; font-size: 18px; margin: 0; }
  .attente { color: #7db8ea; font-size: 20px; margin: 0; }
  .info { color: var(--doux); font-size: 18px; margin: 0; }
  .detail { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 24px; flex: 1; min-height: 360px; }
  .carte { min-height: 360px; }
  .infos { display: flex; flex-direction: column; gap: 14px; }
  .chiffres { font-size: 20px; font-weight: 600; margin: 0; line-height: 1.5; }
  .gros { font-size: 24px; padding: 18px; }
</style>
