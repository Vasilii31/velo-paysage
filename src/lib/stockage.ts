// Stockage local des parcours préparés (IndexedDB), pour ne payer la préparation qu'une fois.

import type { Parcours } from './parcours';

const BASE = 'velo';
const TABLE = 'parcours';

function ouvrir(): Promise<IDBDatabase> {
  return new Promise((resoudre, rejeter) => {
    const req = indexedDB.open(BASE, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(TABLE, { keyPath: 'id' });
    req.onsuccess = () => resoudre(req.result);
    req.onerror = () => rejeter(req.error);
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
