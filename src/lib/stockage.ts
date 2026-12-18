// Stockage local des parcours préparés (IndexedDB), pour ne payer la préparation qu'une fois.

import type { Parcours } from './parcours';
import type { Sortie } from './sorties';

const BASE = 'velo';
const TABLE = 'parcours';
const SORTIES = 'sorties';
const ENVOIS = 'envois'; // envois au serveur en attente (spec 0.8, § 2.3)

function ouvrir(): Promise<IDBDatabase> {
  return new Promise((resoudre, rejeter) => {
    const req = indexedDB.open(BASE, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TABLE)) db.createObjectStore(TABLE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SORTIES)) {
        db.createObjectStore(SORTIES, { keyPath: 'id' }).createIndex('parcours', 'parcoursId');
      }
      if (!db.objectStoreNames.contains(ENVOIS)) db.createObjectStore(ENVOIS, { keyPath: 'cle' });
    };
    req.onsuccess = () => resoudre(req.result);
    req.onerror = () => rejeter(req.error);
  });
}

// --- Sorties (performances) ---------------------------------------------------

export async function ecrireSorties(sorties: Sortie[]): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(SORTIES, 'readwrite');
    sorties.forEach((s) => tx.objectStore(SORTIES).put(s));
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

export async function listerSorties(): Promise<Sortie[]> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const req = db.transaction(SORTIES).objectStore(SORTIES).getAll();
    req.onsuccess = () =>
      resoudre(((req.result as Sortie[]) ?? []).sort((a, b) => b.date.localeCompare(a.date)));
    req.onerror = () => rejeter(req.error);
  });
}

export async function supprimerToutesLesSorties(): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(SORTIES, 'readwrite');
    tx.objectStore(SORTIES).clear();
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

/** Efface les performances fictives seulement (spec 0.4, § 6). */
export async function supprimerSortiesFictives(): Promise<number> {
  const fictives = (await listerSorties()).filter((s) => s.fictive);
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(SORTIES, 'readwrite');
    fictives.forEach((s) => tx.objectStore(SORTIES).delete(s.id));
    tx.oncomplete = () => resoudre(fictives.length);
    tx.onerror = () => rejeter(tx.error);
  });
}

export async function ecrireParcoursPlusieurs(liste: Parcours[]): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(TABLE, 'readwrite');
    liste.forEach((p) => tx.objectStore(TABLE).put(p));
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

export async function lireParcoursLocal(id: string): Promise<Parcours | null> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const req = db.transaction(TABLE).objectStore(TABLE).get(id);
    req.onsuccess = () => resoudre((req.result as Parcours) ?? null);
    req.onerror = () => rejeter(req.error);
  });
}

export async function ecrireParcoursLocal(p: Parcours): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(TABLE, 'readwrite');
    tx.objectStore(TABLE).put(p);
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

/** Tous les parcours préparés sur cet appareil. */
export async function listerParcoursLocaux(): Promise<Parcours[]> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const req = db.transaction(TABLE).objectStore(TABLE).getAll();
    req.onsuccess = () => resoudre((req.result as Parcours[]) ?? []);
    req.onerror = () => rejeter(req.error);
  });
}

export async function supprimerParcoursLocal(id: string): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(TABLE, 'readwrite');
    tx.objectStore(TABLE).delete(id);
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

/** Demande au navigateur de ne pas effacer nos données en cas de manque de place. */
export async function demanderStockagePersistant(): Promise<void> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* sans importance */
  }
}

/** Parcours préparé sur cet appareil, sinon livré avec l'app (dossier public/parcours). */
export async function chargerParcours(id: string): Promise<Parcours | null> {
  const local = await lireParcoursLocal(id).catch(() => null);
  if (local) return local;
  try {
    const rep = await fetch(`${import.meta.env.BASE_URL}parcours/${id}.json`);
    if (rep.ok && rep.headers.get('content-type')?.includes('json')) return (await rep.json()) as Parcours;
  } catch {
    /* pas de fichier livré */
  }
  return null;
}

/** Remplace les sorties de l'appareil par celles du compte (copie de la base), en gardant les fictives. */
export async function remplacerSorties(liste: Sortie[], garder: (s: Sortie) => boolean): Promise<void> {
  const locales = await listerSorties();
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(SORTIES, 'readwrite');
    const st = tx.objectStore(SORTIES);
    const ids = new Set(liste.map((s) => s.id));
    locales.forEach((s) => {
      if (!ids.has(s.id) && !garder(s)) st.delete(s.id);
    });
    liste.forEach((s) => st.put(s));
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

/** Vide les parcours et les sorties de l'appareil (départ à zéro de la 0.8, § 2.3). */
export async function viderAppareil(): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction([TABLE, SORTIES], 'readwrite');
    tx.objectStore(TABLE).clear();
    tx.objectStore(SORTIES).clear();
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

// --- Envois en attente ---------------------------------------------------------

export interface Envoi {
  cle: string; // « parcours:id », « sortie:id »… : un nouvel envoi de la même clé remplace l'ancien
  methode: 'PUT' | 'DELETE';
  chemin: string;
  corps?: unknown;
  quand: number;
}

export async function ajouterEnvoi(e: Envoi): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(ENVOIS, 'readwrite');
    tx.objectStore(ENVOIS).put(e);
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}

export async function listerEnvois(): Promise<Envoi[]> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const req = db.transaction(ENVOIS).objectStore(ENVOIS).getAll();
    req.onsuccess = () => resoudre(((req.result as Envoi[]) ?? []).sort((a, b) => a.quand - b.quand));
    req.onerror = () => rejeter(req.error);
  });
}

export async function retirerEnvoi(cle: string, quand: number): Promise<void> {
  const db = await ouvrir();
  return new Promise((resoudre, rejeter) => {
    const tx = db.transaction(ENVOIS, 'readwrite');
    const st = tx.objectStore(ENVOIS);
    const req = st.get(cle);
    req.onsuccess = () => {
      // Pas d'effacement si un envoi plus récent a remplacé celui-ci pendant le transfert.
      if ((req.result as Envoi | undefined)?.quand === quand) st.delete(cle);
    };
    tx.oncomplete = () => resoudre();
    tx.onerror = () => rejeter(tx.error);
  });
}
