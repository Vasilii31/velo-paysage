// Fonctions liées à l'appareil : Google Maps, écran allumé, plein écran, bip.

export const CLE_GOOGLE: string = import.meta.env.VITE_GOOGLE_MAPS_KEY ?? '';

/**
 * Photo Street View Static de la vignette. Google interdit de stocker l'image : seule l'adresse
 * (pano_id) est gardée, l'image est chargée à l'affichage (cache normal du navigateur).
 */
export function urlVignette(pano: string, cap: number): string {
  return (
    `https://maps.googleapis.com/maps/api/streetview?size=400x240&pano=${encodeURIComponent(pano)}` +
    `&heading=${Math.round(cap)}&fov=90&pitch=0&key=${encodeURIComponent(CLE_GOOGLE)}`
  );
}

let chargementMaps: Promise<void> | null = null;

/** Charge la Maps JavaScript API une seule fois. */
export function chargerGoogleMaps(): Promise<void> {
  if (chargementMaps) return chargementMaps;
  chargementMaps = new Promise((resoudre, rejeter) => {
    if (!CLE_GOOGLE) {
      rejeter(new Error('Clé Google absente (VITE_GOOGLE_MAPS_KEY)'));
      return;
    }
    const rappel = '__veloMapsPret';
    (window as unknown as Record<string, unknown>)[rappel] = () => resoudre();
    const s = document.createElement('script');
    s.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(CLE_GOOGLE)}` +
      `&v=weekly&language=fr&loading=async&callback=${rappel}`;
    s.async = true;
    s.onerror = () => rejeter(new Error('Chargement de Google Maps impossible'));
    document.head.appendChild(s);
  });
  return chargementMaps;
}

let verrou: WakeLockSentinel | null = null;

/** Garde l'écran allumé pendant la séance. */
export async function garderEcranAllume(): Promise<void> {
  try {
    verrou = await navigator.wakeLock?.request('screen');
  } catch {
    /* refusé ou non pris en charge */
  }
}

export async function libererEcran(): Promise<void> {
  try {
    await verrou?.release();
  } catch {
    /* rien */
  }
  verrou = null;
}

export async function pleinEcran(): Promise<void> {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.();
  } catch {
    /* refusé */
  }
}

let audio: AudioContext | null = null;

/** Bip doux (deux notes) au changement de niveau. */
export function bip(): void {
  try {
    audio ??= new AudioContext();
    const t = audio.currentTime;
    [660, 880].forEach((f, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0.0001, t + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.25, t + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
      osc.connect(gain).connect(audio!.destination);
      osc.start(t + i * 0.18);
      osc.stop(t + i * 0.18 + 0.17);
    });
  } catch {
    /* pas de son */
  }
}
