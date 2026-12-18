<script lang="ts">
  // Collection de cols (spec 0.8, § 6.1) : carte des cols gravis, compteur, liste.
  import { onMount } from 'svelte';
  import { chargerIndex } from '../lib/biblio';
  import type { ColBiblio } from '../lib/bibliotheque';
  import { colsGravis } from '../lib/cols';
  import { chargerGoogleMaps } from '../lib/appareil';
  import { donnees } from '../donnees.svelte';

  let { onRetour, onOuvrir }: { onRetour: () => void; onOuvrir: (c: ColBiblio) => void } = $props();

  let cols = $state<ColBiblio[]>([]);
  let pret = $state(false);
  let conteneur: HTMLDivElement;
  let carte: google.maps.Map | null = null;
  let reperes: google.maps.Marker[] = [];

  let gravis = $derived(colsGravis(donnees.sorties, new Map(donnees.catalogue.filter((r) => r.colId).map((r) => [r.id, r.colId!]))));
  let parId = $derived(new Map(cols.map((c) => [c.id, c])));
  let liste = $derived(
    [...gravis.values()]
      .map((g) => ({ g, c: parId.get(g.id) }))
      .filter((x): x is { g: typeof x.g; c: ColBiblio } => !!x.c)
      .sort((a, b) => b.g.premiere.localeCompare(a.g.premiere))
  );

  onMount(async () => {
    cols = (await chargerIndex()).cols;
    pret = true;
    try {
      await chargerGoogleMaps();
      carte = new google.maps.Map(conteneur, {
        center: { lat: 45.5, lng: 3 },
        zoom: 5,
        mapTypeId: 'terrain',
        disableDefaultUI: true,
        zoomControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false
      });
      dessiner();
    } catch {
      /* sans carte, la liste suffit */
    }
  });

  function dessiner() {
    if (!carte) return;
    reperes.forEach((m) => m.setMap(null));
    const b = new google.maps.LatLngBounds();
    reperes = liste.map(({ c }) => {
      b.extend(c);
      const m = new google.maps.Marker({
        position: c,
        map: carte,
        title: c.nom,
        icon: {
          url:
            'data:image/svg+xml;charset=UTF-8,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="#3fa564" stroke="#fff" stroke-width="3"/><path d="M11 16.5l3.5 3.5 6.5-7" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/></svg>'
            ),
          scaledSize: new google.maps.Size(30, 30),
          anchor: new google.maps.Point(15, 15)
        }
      });
      m.addListener('click', () => onOuvrir(c));
      return m;
    });
    if (liste.length > 1) carte.fitBounds(b, 40);
    else if (liste.length === 1) {
      carte.setCenter(liste[0].c);
      carte.setZoom(10);
    }
  }
  $effect(() => {
    void liste;
    dessiner();
  });

  const date = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
</script>

<main>
  <header>
    <button class="bouton secondaire" onclick={onRetour}>← Carte</button>
    <h1>Mes cols</h1>
    <span class="compteur">{liste.length} col{liste.length > 1 ? 's' : ''} gravi{liste.length > 1 ? 's' : ''}</span>
  </header>
  <div class="carte" bind:this={conteneur}></div>
  {#if pret && !liste.length}
    <p class="info">Pas encore de col gravi. Arrive au sommet d’un col (ou passe tout près pendant une balade) pour commencer ta collection.</p>
  {/if}
  <ul>
    {#each liste as { g, c } (c.id)}
      <li>
        <button onclick={() => onOuvrir(c)}>
          <span class="coche">✓</span>
          <span class="texte">
            <strong>{c.nom}</strong>
            <small>{c.alt.toLocaleString('fr-FR')} m · première montée le {date(g.premiere)}{g.montees > 1 ? ` · ${g.montees} montées` : ''}</small>
          </span>
        </button>
      </li>
    {/each}
  </ul>
</main>

<style>
  main { height: 100%; overflow-y: auto; padding: 24px 36px; display: flex; flex-direction: column; gap: 14px; max-width: 1000px; margin: 0 auto; box-sizing: border-box; }
  header { display: flex; align-items: center; gap: 18px; }
  h1 { font-size: 32px; margin: 0; }
  .compteur { margin-left: auto; font-size: 22px; font-weight: 800; color: #8ee0a8; }
  .carte { height: 42vh; min-height: 240px; border-radius: 16px; overflow: hidden; background: #24303b; flex: none; }
  .info { color: var(--doux); font-size: 18px; margin: 0; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  li button { width: 100%; display: flex; gap: 14px; align-items: center; text-align: left; background: var(--carte); border-radius: 14px; padding: 12px 16px; }
  .coche { width: 32px; height: 32px; border-radius: 50%; background: var(--vert); display: flex; align-items: center; justify-content: center; font-weight: 800; flex: none; }
  .texte { display: flex; flex-direction: column; gap: 3px; }
  strong { font-size: 19px; }
  small { color: var(--doux); font-size: 15px; }
</style>
