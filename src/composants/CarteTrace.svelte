<script lang="ts">
  // Carte Google affichant une trace (lecture seule).
  import { onMount } from 'svelte';
  import type { LatLng } from '../lib/geo';
  import { chargerGoogleMaps } from '../lib/appareil';

  let { trace }: { trace: LatLng[] } = $props();
  let conteneur: HTMLDivElement;
  let carte: google.maps.Map | null = null;
  let ligne: google.maps.Polyline | null = null;
  let erreur = $state<string | null>(null);

  function dessiner(t: LatLng[]) {
    if (!carte || !t.length) return;
    ligne?.setMap(null);
    ligne = new google.maps.Polyline({ path: t, map: carte, strokeColor: '#e8912d', strokeWeight: 5 });
    const b = new google.maps.LatLngBounds();
    t.forEach((p) => b.extend(p));
    carte.fitBounds(b, 30);
  }

  onMount(async () => {
    try {
      await chargerGoogleMaps();
      carte = new google.maps.Map(conteneur, {
        mapTypeId: 'terrain',
        disableDefaultUI: true,
        gestureHandling: 'greedy',
        clickableIcons: false
      });
      dessiner(trace);
    } catch (e) {
      erreur = e instanceof Error ? e.message : String(e);
    }
  });

  $effect(() => dessiner(trace));
</script>

<div class="carte" bind:this={conteneur}></div>
{#if erreur}<p>{erreur}</p>{/if}

<style>
  .carte { width: 100%; height: 100%; min-height: 240px; border-radius: 16px; overflow: hidden; background: #24303b; }
</style>
