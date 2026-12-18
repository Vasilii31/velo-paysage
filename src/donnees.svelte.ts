// Données partagées par la base en ligne (spec 0.8, § 2) : compte, parcours, sorties.
// L'appareil garde une copie pour rouler hors connexion ; ce qui doit partir en base passe par une file
// d'envois, refaite au retour du réseau. Chaque élément a son identifiant : un renvoi remplace, jamais ne duplique.

import type { Compte, ParcoursResume } from './lib/partage';
import { difficulteParcours } from './lib/partage';
import type { Parcours } from './lib/parcours';
import type { Sortie } from './lib/sorties';
import {
  ajouterEnvoi,
  ecrireParcoursLocal,
  ecrireSorties,
  lireParcoursLocal,
  listerEnvois,
  listerSorties,
  remplacerSorties,
  retirerEnvoi,
  supprimerParcoursLocal,
  viderAppareil
} from './lib/stockage';

export type EtatServeur = 'inconnu' | 'ok' | 'hors-ligne' | 'non-connecte' | 'configuration';

const CLE_CATALOGUE = 'velo.catalogue.v1';
const CLE_COMPTE = 'velo.compte.v1';
const CLE_DEPART = 'velo.depart08'; // départ à zéro fait sur cet appareil

class ErreurApi extends Error {
  constructor(
    readonly statut: number,
    message: string
  ) {
    super(message);
  }
}

async function api<T>(chemin: string, init?: RequestInit): Promise<T> {
  let rep: Response;
  try {
    rep = await fetch(`/api/${chemin}`, {
      ...init,
      credentials: 'same-origin',
      redirect: 'manual', // une session Access expirée renvoie vers la page de connexion
      headers: init?.body ? { 'content-type': 'application/json' } : undefined
    });
  } catch {
    throw new ErreurApi(0, 'Pas de réseau');
  }
  if (rep.type === 'opaqueredirect' || rep.status === 0) throw new ErreurApi(401, 'Connexion expirée');
  const type = rep.headers.get('content-type') ?? '';
  if (!type.includes('json')) throw new ErreurApi(rep.ok ? 0 : rep.status, 'Serveur indisponible');
  const corps = await rep.json();
  if (!rep.ok) throw new ErreurApi(rep.status, (corps as { erreur?: string })?.erreur ?? `Erreur ${rep.status}`);
  return corps as T;
}

function lire<T>(cle: string, defaut: T): T {
  try {
    const v = localStorage.getItem(cle);
    return v ? (JSON.parse(v) as T) : defaut;
  } catch {
    return defaut;
  }
}

/** Résumé d'un parcours de l'appareil, en attendant celui de la base. */
export function resumeDe(p: Parcours, createur: string, region: string | null): ParcoursResume {
  return {
    id: p.id,
    type: p.type === 'col' || p.colId ? 'col' : 'balade',
    nom: p.nom,
    sous_titre: p.sous_titre ?? '',
    region,
    difficulte: difficulteParcours(p.points),
    longueur_m: p.longueur_m,
    denivele_m: p.denivele_positif_m,
    createur,
    createurMoi: true,
    cree_le: p.prepare_le,
    suggestion: null,
    colId: p.colId ?? null,
    vignette: p.vignette ? { pano: p.vignette.pano, cap: p.vignette.cap } : null,
    masque: false
  };
}

class Donnees {
  etat = $state<EtatServeur>('inconnu');
  compte = $state<Compte | null>(lire<Compte | null>(CLE_COMPTE, null));
  catalogue = $state<ParcoursResume[]>(lire<ParcoursResume[]>(CLE_CATALOGUE, []));
  sorties = $state<Sortie[]>([]);
  enAttente = $state(0);
  /** Réglages reçus de la base : l'app les applique (etat.svelte.ts). */
  onReglages: ((r: Record<string, unknown> | null) => void) | null = null;
  private enCours: Promise<void> | null = null;

  get prenom(): string {
    return this.compte?.prenom ?? '';
  }
  get admin(): boolean {
    return !!this.compte?.admin;
  }

  private majCatalogue(liste: ParcoursResume[]) {
    this.catalogue = liste;
    try {
      localStorage.setItem(CLE_CATALOGUE, JSON.stringify(liste));
    } catch {
      /* plein : la liste sera relue en ligne */
    }
  }

  private majCompte(c: Compte | null) {
    this.compte = c;
    localStorage.setItem(CLE_COMPTE, JSON.stringify(c));
  }

  /** Départ à zéro (spec 0.8, § 2.3) : une seule fois par appareil, les anciennes données locales sont effacées. */
  async demarrer(): Promise<void> {
    if (!localStorage.getItem(CLE_DEPART)) {
      await viderAppareil().catch(() => {});
      localStorage.removeItem('velo.livres.v1');
      localStorage.setItem(CLE_DEPART, new Date().toISOString());
    }
    this.sorties = await listerSorties().catch(() => []);
    this.enAttente = (await listerEnvois().catch(() => [])).length;
    window.addEventListener('online', () => this.synchroniser());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.synchroniser();
    });
    await this.synchroniser();
  }

  /** Envoie la file d'attente, puis relit le compte, la liste des parcours et les sorties du compte. */
  synchroniser(): Promise<void> {
    if (!this.enCours) {
      this.enCours = this.faireSynchro().finally(() => (this.enCours = null));
    }
    return this.enCours;
  }

  private noterErreur(e: unknown) {
    const statut = e instanceof ErreurApi ? e.statut : 0;
    this.etat = statut === 401 ? 'non-connecte' : statut === 503 ? 'configuration' : 'hors-ligne';
  }

  private async faireSynchro(): Promise<void> {
    try {
      await this.viderFile();
      const moi = await api<Compte>('moi');
      this.majCompte(moi);
      this.onReglages?.(moi.reglages);
      const [liste, sorties] = await Promise.all([api<ParcoursResume[]>('parcours'), api<Sortie[]>('sorties')]);
      const envois = await listerEnvois();
      // Parcours générés ici et pas encore partis : gardés dans la liste.
      const locaux = this.catalogue.filter((r) => envois.some((e) => e.cle === `parcours:${r.id}`) && !liste.some((x) => x.id === r.id));
      this.majCatalogue([...locaux, ...liste]);
      const attente = new Set(envois.filter((e) => e.cle.startsWith('sortie:')).map((e) => e.cle.slice(7)));
      await remplacerSorties(sorties, (s) => !!s.fictive || attente.has(s.id));
      this.sorties = await listerSorties();
      this.etat = 'ok';
    } catch (e) {
      this.noterErreur(e);
    }
  }

  private async viderFile(): Promise<void> {
    const envois = await listerEnvois();
    for (const e of envois) {
      try {
        await api(e.chemin, { method: e.methode, body: e.corps === undefined ? undefined : JSON.stringify(e.corps) });
        await retirerEnvoi(e.cle, e.quand);
      } catch (err) {
        const statut = err instanceof ErreurApi ? err.statut : 0;
        // Refusé pour de bon (droits, contenu) : on ne réessaie pas indéfiniment.
        if (statut === 400 || statut === 403 || statut === 404) await retirerEnvoi(e.cle, e.quand);
        else throw err;
      }
    }
    this.enAttente = (await listerEnvois()).length;
  }

  private async envoyer(cle: string, methode: 'PUT' | 'DELETE', chemin: string, corps?: unknown) {
    await ajouterEnvoi({ cle, methode, chemin, corps, quand: Date.now() });
    this.enAttente = (await listerEnvois()).length;
    try {
      await this.viderFile();
      if (this.etat !== 'ok') this.etat = 'ok';
    } catch (e) {
      this.noterErreur(e);
    }
  }

  // --- Compte

  async changerPrenom(prenom: string) {
    if (this.compte) this.majCompte({ ...this.compte, prenom });
    await this.envoyer('moi:prenom', 'PUT', 'moi', { prenom });
  }

  async envoyerReglages(reglages: Record<string, unknown>) {
    await this.envoyer('moi:reglages', 'PUT', 'moi', { reglages });
  }

  async comptes(): Promise<{ email: string; prenom: string | null }[]> {
    return api('comptes');
  }

  // --- Parcours

  /** Parcours complet : copie de l'appareil, sinon lu en base puis gardé. */
  async parcours(id: string): Promise<Parcours | null> {
    const local = await lireParcoursLocal(id).catch(() => null);
    if (local) return local;
    try {
      const p = await api<Parcours>(`parcours/${encodeURIComponent(id)}`);
      await ecrireParcoursLocal(p).catch(() => {});
      return p;
    } catch (e) {
      this.noterErreur(e);
      return null;
    }
  }

  /** Enregistre un parcours généré : sur l'appareil tout de suite, en base dès que possible (§ 2.3). */
  async enregistrerParcours(p: Parcours, region: string | null) {
    const copie = JSON.parse(JSON.stringify(p)) as Parcours;
    await ecrireParcoursLocal(copie);
    const ancien = this.catalogue.find((r) => r.id === p.id);
    const r = { ...resumeDe(copie, this.prenom || 'Moi', region ?? ancien?.region ?? null), createur: ancien?.createur ?? (this.prenom || 'Moi') };
    this.majCatalogue([r, ...this.catalogue.filter((x) => x.id !== p.id)]);
    await this.envoyer(`parcours:${p.id}`, 'PUT', `parcours/${encodeURIComponent(p.id)}`, { parcours: copie, region });
  }

  async masquer(id: string, masque: boolean) {
    this.majCatalogue(this.catalogue.map((r) => (r.id === id ? { ...r, masque } : r)));
    await this.envoyer(`masque:${id}`, 'PUT', `parcours/${encodeURIComponent(id)}/masque`, { masque });
  }

  /** Suppression définitive (Olivier seulement) : en base, avec les sorties liées. */
  async supprimer(id: string) {
    this.majCatalogue(this.catalogue.filter((r) => r.id !== id));
    await supprimerParcoursLocal(id).catch(() => {});
    this.sorties = this.sorties.filter((s) => s.parcoursId !== id);
    await remplacerSorties(this.sorties, () => false).catch(() => {});
    await this.envoyer(`parcours:${id}`, 'DELETE', `parcours/${encodeURIComponent(id)}`);
  }

  // --- Sorties

  async relireSorties() {
    this.sorties = await listerSorties().catch(() => []);
  }

  async enregistrerSortie(s: Sortie) {
    await ecrireSorties([s]);
    this.sorties = [s, ...this.sorties.filter((x) => x.id !== s.id)];
    await this.envoyer(`sortie:${s.id}`, 'PUT', `sorties/${encodeURIComponent(s.id)}`, s);
  }

  /** Sorties terminées de tous les comptes sur un parcours (choix du fantôme). Hors connexion : les miennes. */
  async sortiesDuParcours(id: string): Promise<Sortie[]> {
    try {
      return await api<Sortie[]>(`parcours/${encodeURIComponent(id)}/sorties`);
    } catch {
      return this.sorties.filter((s) => s.parcoursId === id).map((s) => ({ ...s, moi: true, prenom: this.prenom }));
    }
  }

  /** Sorties d'un autre compte (Olivier seulement, lecture seule). */
  async sortiesDe(email: string): Promise<Sortie[]> {
    return api<Sortie[]>(`sorties?compte=${encodeURIComponent(email)}`);
  }
}

export const donnees = new Donnees();
