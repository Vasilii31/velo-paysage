// Stockage local des parcours préparés (IndexedDB), pour ne payer la préparation qu'une fois.

import type { Parcours } from './parcours';
import type { Sortie } from './sorties';

const BASE = 'velo';
const TABLE = 'parcours';
const SORTIES = 'sorties';

function ouvrir(): Promise<IDBDatabase> {
  return new Promise((resoudre, rejeter) => {
    const req = indexedDB.open(BASE, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TABLE)) db.createObjectStore(TABLE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SORTIES)) {
        db.createObjectStore(SORTIES, { keyPath: 'id' }).createIndex('parcours', 'parcoursId');
      }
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

/**
 * Parcours livrés avec l'app (spec 0.7, § 6) : copiés une fois dans les parcours de l'appareil, où ils se
 * suppriment comme les autres. Un parcours déjà copié n'est jamais recopié, même supprimé.
 */
const CLE_LIVRES = 'velo.livres.v1';
export async function importerParcoursLivres(fetchFn: typeof fetch = fetch): Promise<number> {
  let deja: string[] = [];
  try {
    deja = JSON.parse(localStorage.getItem(CLE_LIVRES) ?? '[]');
  } catch {
    deja = [];
  }
  let liste: { id: string }[];
  try {
    const rep = await fetchFn(`${import.meta.env.BASE_URL}parcours/index.json`);
    if (!rep.ok || !rep.headers.get('content-type')?.includes('json')) return 0;
    liste = await rep.json();
  } catch {
    return 0;
  }
  let n = 0;
  for (const { id } of liste) {
    if (deja.includes(id)) continue;
    try {
      const rep = await fetchFn(`${import.meta.env.BASE_URL}parcours/${id}.json`);
      if (!rep.ok) continue;
      const p = (await rep.json()) as Parcours;
      if (!(await lireParcoursLocal(id).catch(() => null))) await ecrireParcoursLocal(p);
      deja.push(id);
      localStorage.setItem(CLE_LIVRES, JSON.stringify(deja));
      n++;
    } catch {
      /* réessayé au prochain lancement */
    }
  }
  return n;
}
