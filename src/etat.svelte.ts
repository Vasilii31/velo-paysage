// État partagé de l'application (Svelte 5).

import { chargerReglages, sauverReglages, type Reglages } from './lib/reglages';
import { basculerFait, basculerFavori, chargerMarques, sauverMarques, type MarquesCols } from './lib/cols';
import { SourceBluetooth, SourceSimulee, type EtatSource, type SourceCadence } from './lib/cadence';

class EtatApp {
  reglages = $state<Reglages>(chargerReglages());
  capteur = $state<SourceBluetooth | null>(null);
  etatCapteur = $state<EtatSource>('deconnecte');
  erreurCapteur = $state<string | null>(null);
  readonly simulation = new SourceSimulee();
  marques = $state<MarquesCols>(chargerMarques());

  majMarques(m: MarquesCols): void {
    this.marques = sauverMarques(m);
  }
  basculerFavori(id: string): void {
    this.majMarques(basculerFavori(this.marques, id));
  }
  basculerFait(id: string): void {
    this.majMarques(basculerFait(this.marques, id));
  }

  majReglages(r: Reglages): void {
    this.reglages = sauverReglages(r);
  }

  /** Source utilisée pour la séance : simulation si activée, sinon le capteur. */
  source(): SourceCadence | null {
    if (this.reglages.simulation) return this.simulation;
    return this.capteur;
  }

  private brancher(s: SourceBluetooth): void {
    this.capteur = s;
    this.etatCapteur = s.etat();
    s.onEtat((e) => (this.etatCapteur = e));
  }

  async connecterCapteur(): Promise<void> {
    this.erreurCapteur = null;
    try {
      this.capteur?.arreter();
      this.brancher(await SourceBluetooth.choisir());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/cancel/i.test(msg)) this.erreurCapteur = 'Connexion impossible. Donne un coup de pédale et réessaie.';
    }
  }

  async retrouverCapteur(): Promise<void> {
    try {
      const s = await SourceBluetooth.retrouver();
      if (s) this.brancher(s);
    } catch {
      /* il faudra appuyer sur Connecter */
    }
  }
}

export const app = new EtatApp();
