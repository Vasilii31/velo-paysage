// Sources de cadence : capteur Bluetooth standard (CSC) ou simulation.
// Une interface commune permettra d'ajouter un vélo connecté (FTMS) plus tard.

export type EtatSource = 'deconnecte' | 'connexion' | 'connecte';

export interface SourceCadence {
  readonly nom: string;
  /** Cadence lissée en tours/min (0 si arrêt). */
  cadence(maintenantMs: number): number;
  etat(): EtatSource;
  onEtat(fn: (e: EtatSource) => void): void;
  arreter(): void;
}

// ---------------------------------------------------------------------------
// Lecture des trames CSC (Bluetooth SIG, caractéristique 0x2A5B)

export interface MesureManivelle {
  tours: number; // nombre cumulé de tours de manivelle (16 bits)
  temps: number; // heure du dernier tour, en 1/1024 s (16 bits)
}

/** Extrait les données de manivelle d'une trame CSC Measurement, ou null si absentes. */
export function lireTrameCSC(vue: DataView): MesureManivelle | null {
  const drapeaux = vue.getUint8(0);
  let decalage = 1;
  if (drapeaux & 0x01) decalage += 6; // données de roue : uint32 + uint16
  if (!(drapeaux & 0x02)) return null;
  if (vue.byteLength < decalage + 4) return null;
  return {
    tours: vue.getUint16(decalage, true),
    temps: vue.getUint16(decalage + 2, true)
  };
}

const ARRET_MS = 3000; // sans nouveau tour pendant 3 s, la cadence vaut 0
const FENETRE_MS = 3000; // lissage sur 3 s

/** Calcule une cadence lissée à partir des mesures successives du capteur. */
export class CalculCadence {
  private echantillons: { recuMs: number; toursCumules: number; tempsCumule: number }[] = [];
  private precedent: MesureManivelle | null = null;
  private toursCumules = 0;
  private tempsCumule = 0; // en 1/1024 s, sans retour à zéro
  private dernierNouveauTourMs = -Infinity;

  ajouter(m: MesureManivelle, recuMs: number): void {
    if (this.precedent) {
      const dTours = (m.tours - this.precedent.tours + 0x10000) % 0x10000;
      const dTemps = (m.temps - this.precedent.temps + 0x10000) % 0x10000;
      if (dTours === 0 || dTemps === 0) {
        this.precedent = m;
        return; // pas de nouveau tour
      }
      if (dTours > 20) {
        // saut incohérent (reconnexion, pile changée) : on repart de zéro
        this.echantillons = [];
      } else {
        this.toursCumules += dTours;
        this.tempsCumule += dTemps;
        this.dernierNouveauTourMs = recuMs;
      }
    }
    this.precedent = m;
    this.echantillons.push({ recuMs, toursCumules: this.toursCumules, tempsCumule: this.tempsCumule });
    while (this.echantillons.length > 2 && recuMs - this.echantillons[0].recuMs > FENETRE_MS) {
      this.echantillons.shift();
    }
  }

  cadence(maintenantMs: number): number {
    if (maintenantMs - this.dernierNouveauTourMs > ARRET_MS) return 0;
    const premier = this.echantillons[0];
    const dernier = this.echantillons[this.echantillons.length - 1];
    if (!premier || !dernier || dernier === premier) return 0;
    const dTours = dernier.toursCumules - premier.toursCumules;
    const dTemps = (dernier.tempsCumule - premier.tempsCumule) / 1024;
    if (dTours <= 0 || dTemps <= 0) return 0;
    return (dTours / dTemps) * 60;
  }

  reinitialiser(): void {
    this.echantillons = [];
    this.precedent = null;
    this.dernierNouveauTourMs = -Infinity;
  }
}

// ---------------------------------------------------------------------------
// Simulation (curseur ou clavier)

export class SourceSimulee implements SourceCadence {
  readonly nom = 'Simulation';
  valeur = 0;
  cadence(): number {
    return this.valeur;
  }
  etat(): EtatSource {
    return 'connecte';
  }
  onEtat(): void {}
  arreter(): void {}
}

// ---------------------------------------------------------------------------
// Capteur Bluetooth CSC (Web Bluetooth, Chrome sur Android ou ordinateur)

const SERVICE_CSC = 'cycling_speed_and_cadence';
const CARAC_MESURE = 'csc_measurement';

export function bluetoothDisponible(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export class SourceBluetooth implements SourceCadence {
  readonly nom: string;
  private calcul = new CalculCadence();
  private _etat: EtatSource = 'deconnecte';
  private abonnes: ((e: EtatSource) => void)[] = [];
  private arrete = false;
  private minuterie: ReturnType<typeof setTimeout> | null = null;

  private constructor(private appareil: BluetoothDevice) {
    this.nom = appareil.name ?? 'Capteur de cadence';
    appareil.addEventListener('gattserverdisconnected', () => this.planifierReconnexion());
  }

  /** Ouvre le sélecteur Bluetooth de Chrome (doit suivre un geste de l'utilisatrice). */
  static async choisir(): Promise<SourceBluetooth> {
    const appareil = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE_CSC] }] });
    const source = new SourceBluetooth(appareil);
    await source.connecter();
    return source;
  }

  /** Retrouve un capteur déjà autorisé, sans sélecteur (si Chrome le permet). */
  static async retrouver(): Promise<SourceBluetooth | null> {
    const nav = navigator.bluetooth as Bluetooth & { getDevices?: () => Promise<BluetoothDevice[]> };
    if (!nav.getDevices) return null;
    const appareils = await nav.getDevices();
    if (appareils.length === 0) return null;
    const source = new SourceBluetooth(appareils[0]);
    source.connecter().catch(() => source.planifierReconnexion());
    return source;
  }

  private changerEtat(e: EtatSource): void {
    this._etat = e;
    this.abonnes.forEach((fn) => fn(e));
  }

  private async connecter(): Promise<void> {
    if (!this.appareil.gatt) throw new Error('Capteur sans GATT');
    this.changerEtat('connexion');
    const serveur = await this.appareil.gatt.connect();
    const service = await serveur.getPrimaryService(SERVICE_CSC);
    const carac = await service.getCharacteristic(CARAC_MESURE);
    carac.addEventListener('characteristicvaluechanged', (ev) => {
      const valeur = (ev.target as BluetoothRemoteGATTCharacteristic).value;
      if (!valeur) return;
      const m = lireTrameCSC(valeur);
      if (m) this.calcul.ajouter(m, performance.now());
    });
    await carac.startNotifications();
    this.calcul.reinitialiser();
    this.changerEtat('connecte');
  }

  private planifierReconnexion(): void {
    if (this.arrete) return;
    this.changerEtat('connexion');
    if (this.minuterie) clearTimeout(this.minuterie);
    this.minuterie = setTimeout(async () => {
      try {
        await this.connecter();
      } catch {
        this.planifierReconnexion(); // nouvel essai dans 2 s (capteur endormi ou hors de portée)
      }
    }, 2000);
  }

  cadence(maintenantMs: number): number {
    return this._etat === 'connecte' ? this.calcul.cadence(maintenantMs) : 0;
  }
  etat(): EtatSource {
    return this._etat;
  }
  onEtat(fn: (e: EtatSource) => void): void {
    this.abonnes.push(fn);
  }
  arreter(): void {
    this.arrete = true;
    if (this.minuterie) clearTimeout(this.minuterie);
    this.appareil.gatt?.disconnect();
  }
}
