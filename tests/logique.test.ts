import { describe, expect, it } from 'vitest';
import { cap, corrigerRelief, distance, lisser, pentes, reechantillonner, denivelePositif } from '../src/lib/geo';
import { Annonceur, facteurPente, niveauConseille, pourcentParNiveau, vitesse } from '../src/lib/effort';
import { Calibrage } from '../src/lib/calibrage';
import { candidatsParDirection, estUnCol, insererEtape, memeVersant } from '../src/lib/recherche';
import { REGLAGES_DEFAUT, normaliser, chargerReglages, sauverReglages } from '../src/lib/reglages';
import { CalculCadence, lireTrameCSC } from '../src/lib/cadence';
import { indexA, panoA, penteMoyenneDevant, type PointParcours } from '../src/lib/parcours';
import {
  choisirVignette,
  construireParcours,
  indicesAltitude,
  interpolerAltitudes,
  photoAcceptable,
  trousDeCouverture
} from '../src/lib/preparation';

const R = REGLAGES_DEFAUT;

describe('géométrie', () => {
  it('distance : 1 degré de latitude ≈ 111 km', () => {
    expect(distance({ lat: 45, lng: 6 }, { lat: 46, lng: 6 })).toBeCloseTo(111195, -2);
  });
  it('cap : nord = 0, est ≈ 90', () => {
    expect(cap({ lat: 45, lng: 6 }, { lat: 46, lng: 6 })).toBeCloseTo(0, 5);
    expect(cap({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(90, 5);
  });
  it('rééchantillonne tous les 10 m', () => {
    const trace = [{ lat: 45, lng: 6 }, { lat: 45.001, lng: 6 }]; // ≈ 111 m
    const pts = reechantillonner(trace, 10);
    expect(pts[1].d).toBe(10);
    expect(pts.length).toBe(12); // 0..110 ; le point final à 111,2 m, trop proche, est fusionné
    expect(pts[pts.length - 1].d).toBe(110);
  });
  it('lisse, calcule pentes et dénivelé', () => {
    expect(lisser([0, 10, 0], 10, 20)).toEqual([5, 10 / 3, 5]);
    expect(pentes([100, 101, 103], [0, 10, 20])).toEqual([10, 20, 20]);
    expect(denivelePositif([100, 105, 102, 110])).toBe(13);
  });
});

describe('effort', () => {
  it('niveau conseillé : échelle 0.2 (plat 3, côte raide 8 à 10 %)', () => {
    expect(niveauConseille(0, R)).toBe(3);
    expect(niveauConseille(2, R)).toBe(4);
    expect(niveauConseille(4, R)).toBe(5);
    expect(niveauConseille(10, R)).toBe(8);
    expect(niveauConseille(20, R)).toBe(9); // pente plafonnée à 12 %
    expect(niveauConseille(-2, R)).toBe(2); // un niveau de moins tous les 2 % en descente
    expect(niveauConseille(-8, R)).toBe(1); // jamais sous 1
    expect(niveauConseille(10, { ...R, niveauCote: 9 })).toBe(9);
    expect(pourcentParNiveau({ ...R, niveauCote: 9 })).toBeCloseTo(1.67, 2);
  });
  it('vitesse : 15 km/h à 60 tr/min sur le plat, ×0,7 à +5 %', () => {
    expect(vitesse(60, 0, R) * 3.6).toBeCloseTo(15, 5);
    expect(facteurPente(5)).toBeCloseTo(0.7, 5);
    expect(facteurPente(-10)).toBe(1.2);
    expect(vitesse(0, 0, R)).toBe(0);
  });
});

function parcoursTest(): PointParcours[] {
  // 3 km : plat jusqu'à 1 000 m, puis côte à 4 % jusqu'à 2 000 m, puis plat
  const pts: PointParcours[] = [];
  let alt = 100;
  for (let d = 0; d <= 3000; d += 10) {
    const pente = d >= 1000 && d < 2000 ? 4 : 0;
    pts.push({ d, lat: 0, lng: 0, alt, pente, pano: d % 30 === 0 ? `p${d}` : null });
    alt += (pente / 100) * 10;
  }
  return pts;
}

describe('parcours', () => {
  const pts = parcoursTest();
  it('indexA et panoA', () => {
    expect(indexA(pts, 25)).toBe(2);
    expect(panoA(pts, 25)).toBe('p0');
    expect(panoA(pts, 35)).toBe('p30');
  });
  it('pente moyenne devant', () => {
    expect(penteMoyenneDevant(pts, 1200, 100)).toBeCloseTo(4, 5);
    expect(penteMoyenneDevant(pts, 500, 100)).toBeCloseTo(0, 5);
  });
});

function profilTest(pente: (d: number) => number, longueur = 3000): PointParcours[] {
  const pts: PointParcours[] = [];
  let alt = 100;
  for (let d = 0; d <= longueur; d += 10) {
    const p = pente(d);
    pts.push({ d, lat: 0, lng: 0, alt, pente: p, pano: null });
    alt += (p / 100) * 10;
  }
  return pts;
}

function rouler(pts: PointParcours[], v: number, duree: number) {
  const a = new Annonceur(pts, R);
  const changements: { t: number; d: number; niveau: number }[] = [];
  const annonces: { d: number; niveau: number; ecart: number }[] = [];
  let d = 0;
  for (let t = 0; t < duree; t += 0.5) {
    const e = a.maj(d, v, t);
    if (e.annonceDebute && e.annonce) annonces.push({ d, niveau: e.annonce.niveau, ecart: e.annonce.ecart });
    if (e.vientDeChanger) changements.push({ t, d, niveau: e.niveau });
    d += v * 0.5;
  }
  return { changements, annonces };
}

describe('annonceur (spec 0.5, R4)', () => {
  it('rampe brutale à 8 % : une seule annonce, directement au bon niveau, au pied de la rampe', () => {
    const pts = profilTest((d) => (d >= 1000 && d < 2500 ? 8 : 0));
    const { changements, annonces } = rouler(pts, 4, 500);
    const montee = changements.filter((c) => c.d < 2000);
    expect(montee.map((c) => c.niveau)).toEqual([niveauConseille(8, R)]);
    expect(annonces[0].ecart).toBe(niveauConseille(8, R) - R.niveauPlat);
    expect(Math.abs(montee[0].d - 1000)).toBeLessThanOrEqual(60);
  });
  it('au sommet : une seule annonce vers le niveau de descente', () => {
    const pts = profilTest((d) => (d < 1500 ? 8 : -8), 3000);
    const { changements } = rouler(pts, 5, 600);
    const descente = changements.filter((c) => c.d > 1000);
    expect(descente.map((c) => c.niveau)).toEqual([niveauConseille(-8, R)]);
    expect(Math.abs(descente[0].d - 1500)).toBeLessThanOrEqual(60);
  });
  it('les petits replats de 100 m dans une montée ne changent pas le niveau', () => {
    // montée à 7 %, avec un replat à 5 % de 100 m tous les 500 m
    const pts = profilTest((d) => (d < 500 ? 0 : d % 500 < 100 ? 5 : 7), 4000);
    const { changements } = rouler(pts, 4, 1000);
    expect(changements.filter((c) => c.d > 700).length).toBe(0);
  });
  it('un écart d\'un niveau est annoncé s\'il tient 300 m, pas s\'il dure 200 m', () => {
    const p1 = (8 / (R.niveauCote - R.niveauPlat)) * 0.5 + 10 / (R.niveauCote - R.niveauPlat); // ≈ +1 niveau
    const court = profilTest((d) => (d >= 1000 && d < 1200 ? p1 : 0));
    expect(rouler(court, 4, 600).changements.length).toBe(0);
    const long = profilTest((d) => (d >= 1000 && d < 1600 ? p1 : 0));
    const { changements } = rouler(long, 4, 600);
    expect(changements[0].niveau).toBe(R.niveauPlat + 1);
  });
  it('au moins 10 s entre deux annonces d\'un seul niveau', () => {
    const pas = 10 / (R.niveauCote - R.niveauPlat);
    // pente qui monte d'un niveau tous les 300 m
    const pts = profilTest((d) => Math.floor(d / 300) * pas, 3000);
    const { changements } = rouler(pts, 8, 400);
    expect(changements.length).toBeGreaterThan(2);
    for (let i = 1; i < changements.length; i++) {
      if (Math.abs(changements[i].niveau - changements[i - 1].niveau) === 1)
        expect(changements[i].t - changements[i - 1].t).toBeGreaterThanOrEqual(10);
    }
  });
});

describe('cadence CSC', () => {
  it('lit une trame avec manivelle seule', () => {
    const b = new DataView(new ArrayBuffer(5));
    b.setUint8(0, 0x02);
    b.setUint16(1, 123, true);
    b.setUint16(3, 4567, true);
    expect(lireTrameCSC(b)).toEqual({ tours: 123, temps: 4567 });
  });
  it('lit une trame roue + manivelle', () => {
    const b = new DataView(new ArrayBuffer(11));
    b.setUint8(0, 0x03);
    b.setUint16(7, 9, true);
    b.setUint16(9, 1024, true);
    expect(lireTrameCSC(b)).toEqual({ tours: 9, temps: 1024 });
  });
  it('60 tr/min, retour à zéro des compteurs, arrêt après 3 s', () => {
    const c = new CalculCadence();
    let tours = 65530;
    let temps = 65000;
    for (let i = 0; i < 6; i++) {
      c.ajouter({ tours: tours % 0x10000, temps: temps % 0x10000 }, i * 1000);
      tours += 1;
      temps += 1024;
    }
    expect(c.cadence(5000)).toBeCloseTo(60, 5);
    expect(c.cadence(8500)).toBe(0);
  });
});

describe('réglages', () => {
  it('normalise et garde la cohérence', () => {
    const r = normaliser({ ...R, nombreNiveaux: 6, niveauPlat: 9, niveauCote: 2 });
    expect(r.niveauPlat).toBe(5);
    expect(r.niveauCote).toBe(6);
    expect(REGLAGES_DEFAUT.nombreNiveaux).toBe(16);
  });
  it('sauve et recharge, et reprend les réglages de la 0.1', () => {
    const memoire = new Map<string, string>();
    const s = { getItem: (k: string) => memoire.get(k) ?? null, setItem: (k: string, v: string) => void memoire.set(k, v) };
    memoire.set('velo.reglages.v1', JSON.stringify({ nombreNiveaux: 8, niveauMax: 6, vitesseA60: 18, simulation: true }));
    const repris = chargerReglages(s);
    expect(repris.nombreNiveaux).toBe(16);
    expect(repris.vitesseA60).toBe(18);
    expect(repris.simulation).toBe(true);
    sauverReglages({ ...R, niveauPlat: 4 }, s);
    expect(chargerReglages(s).niveauPlat).toBe(4);
  });
});

describe('calibrage', () => {
  it('mesure la croisière, monte d’un niveau par minute, s’arrête à « C’est dur »', () => {
    const c = new Calibrage(3, 16);
    let e = c.maj(0, 60);
    for (let t = 0; t <= 120; t += 1) e = c.maj(t, t < 60 ? 50 : 66);
    expect(e.croisiere).toBe(66);
    expect(e.phase).toBe('paliers');
    expect(e.niveau).toBe(4);
    for (let t = 121; t <= 240; t += 1) e = c.maj(t, 64);
    expect(e.niveau).toBe(6);
    e = c.dur(250); // 10 s au niveau 6 : pas encore tenu
    expect(e.resultat).toBe(5);
  });
  it('s’arrête si la cadence chute de 25 % pendant 20 s', () => {
    const c = new Calibrage(3, 16);
    let e = c.maj(0, 60);
    for (let t = 0; t <= 120; t++) e = c.maj(t, 60);
    for (let t = 121; t <= 200; t++) e = c.maj(t, t < 185 ? 60 : 40);
    // niveau 5 commencé à 180 s ; chute à partir de 185 s, arrêt à 205 s
    for (let t = 201; t <= 206; t++) e = c.maj(t, 40);
    expect(e.phase).toBe('fini');
    expect(e.raison).toBe('cadence');
    expect(e.resultat).toBe(4);
  });
});

describe('préparation', () => {
  it('assemble un parcours et repère les trous', () => {
    const ech = Array.from({ length: 101 }, (_, i) => ({ d: i * 10, p: { lat: 45, lng: 6 + i * 0.0001 } }));
    const alt = ech.map((_, i) => 100 + i * 0.5); // 5 %
    const panos = ech.map((_, i) => (i >= 45 && i < 55 ? null : `p${i}`));
    const p = construireParcours({ id: 'x', nom: 'X', type: 'col' }, ech, alt, panos);
    expect(p.longueur_m).toBe(1000);
    expect(p.points[50].pente).toBeCloseTo(5, 1);
    expect(p.version).toBe(2);
    expect(p.vignette?.pano).toBe('p100');
    expect(trousDeCouverture(p)).toEqual([{ de: 450, a: 550 }]);
    expect(p.avertissements?.some((a) => a.includes('sans photo'))).toBe(true);
  });
});

describe('altitudes espacées', () => {
  it('demande un point sur cinq plus le dernier, puis interpole', () => {
    const idx = indicesAltitude(12, 5);
    expect(idx).toEqual([0, 5, 10, 11]);
    const alt = interpolerAltitudes(12, idx, [100, 110, 120, 130]);
    expect(alt[0]).toBe(100);
    expect(alt[2]).toBeCloseTo(104);
    expect(alt[5]).toBe(110);
    expect(alt[11]).toBe(130);
    expect(alt.every((a) => Number.isFinite(a))).toBe(true);
  });
});

describe('relief corrigé', () => {
  it('lisse, plafonne à ±12 % et recalcule la montée', () => {
    const dist = Array.from({ length: 101 }, (_, i) => i * 10);
    // route plate avec un « mur » parasite de 40 m sur 30 m (fausse falaise)
    const brut = dist.map((d) => (d >= 500 && d < 530 ? 140 : 100));
    const r = corrigerRelief(brut, dist, 10, 200, 12);
    expect(Math.max(...r.pente.map(Math.abs))).toBeLessThanOrEqual(12);
    expect(denivelePositif(r.alt)).toBeLessThan(10);
  });
});

describe('photos', () => {
  const point = { lat: 45, lng: 6 };
  it('ne garde que les photos Google proches du parcours', () => {
    expect(photoAcceptable({ status: 'OK', pano_id: 'a', copyright: '© Google', location: point }, point)).toBe(true);
    expect(photoAcceptable({ status: 'OK', pano_id: 'a', copyright: '© Jean Dupont', location: point }, point)).toBe(false);
    expect(
      photoAcceptable({ status: 'OK', pano_id: 'a', copyright: '© Google', location: { lat: 45.0005, lng: 6 } }, point)
    ).toBe(false); // ≈ 55 m
    expect(photoAcceptable({ status: 'ZERO_RESULTS' }, point)).toBe(false);
  });
  it('vignette : le sommet pour un col, le milieu sinon', () => {
    const pts = parcoursTest();
    expect(choisirVignette(pts, 'col')!.pano).toBe('p3000');
    expect(choisirVignette(pts, 'balade')!.pano).toBe('p1500');
  });
});

describe('recherche', () => {
  it('reconnaît un col ou un sommet', () => {
    expect(estUnCol({ category: 'mountain_pass', type: 'yes' })).toBe(true);
    expect(estUnCol({ category: 'natural', type: 'peak' })).toBe(true);
    expect(estUnCol({ category: 'place', type: 'village' })).toBe(false);
  });
  it('un village par direction, assez bas, le plus proche', () => {
    const sommet = { lat: 44.174, lng: 5.279, nom: 'Ventoux', detail: '', altitude: 1910 };
    const v = (nom: string, lat: number, lng: number, altitude: number) => ({ nom, lat, lng, altitude, detail: '' });
    const res = candidatsParDirection(sommet, [
      v('Bédoin', 44.124, 5.18, 300),
      v('Plus loin même côté', 44.1, 5.13, 250),
      v('Malaucène', 44.174, 5.132, 350),
      v('Trop haut', 44.16, 5.3, 1700),
      v('Sault', 44.09, 5.41, 765)
    ]);
    expect(res.map((r) => r.nom).sort()).toEqual(['Bédoin', 'Malaucène', 'Sault']);
  });
  it('même versant si les routes se rejoignent avant le sommet', () => {
    const fin = Array.from({ length: 60 }, (_, i) => ({ lat: 44 + i * 0.001, lng: 5 }));
    const a = [{ lat: 43.95, lng: 4.95 }, ...fin];
    const b = [{ lat: 43.95, lng: 5.05 }, ...fin];
    const c = Array.from({ length: 60 }, (_, i) => ({ lat: 44.059 - i * 0.001, lng: 5 + i * 0.001 })).reverse();
    expect(memeVersant(a, b)).toBe(true);
    expect(memeVersant(a, c)).toBe(false);
  });
  it('insère une étape là où elle allonge le moins le trajet', () => {
    const depart = { lat: 45, lng: 6 };
    const arrivee = { lat: 45, lng: 6.1 };
    const etape = { lat: 45.01, lng: 6.05 };
    expect(insererEtape([depart, arrivee], etape)).toEqual([depart, etape, arrivee]);
    const autre = { lat: 45.01, lng: 6.02 };
    expect(insererEtape([depart, etape, arrivee], autre)).toEqual([depart, autre, etape, arrivee]);
  });
});

import { Compteur, classement, comparer, debutSemaine, estEnregistrable, totauxDepuis, type Sortie } from '../src/lib/sorties';
import { construireSauvegarde, lireSauvegarde } from '../src/lib/sauvegarde';
import { villagesAutour, SERVEURS_OVERPASS } from '../src/lib/recherche';

const sortie = (id: string, duree_s: number, termine = true, date = '2026-12-10T10:00:00Z'): Sortie => ({
  id, date, parcoursId: 'p', parcoursNom: 'P', parcoursLongueur_m: 10000, distance_m: termine ? 10000 : 4000,
  duree_s, montee_m: 100, vitesseMoyenne_kmh: 15, cadenceMoyenne: 60, niveauMoyen: 4, termine
});

describe('sorties', () => {
  it('seuil d’enregistrement : 1 km et 3 minutes', () => {
    expect(estEnregistrable(1000, 180)).toBe(true);
    expect(estEnregistrable(999, 600)).toBe(false);
    expect(estEnregistrable(5000, 170)).toBe(false);
  });
  it('compteur : moyennes pondérées par le temps', () => {
    const c = new Compteur();
    c.ajouter(60, 250, 5, 60, 3);
    c.ajouter(60, 150, -2, 40, 5);
    const s = c.sortie({ id: 'p', nom: 'P', longueur_m: 400 }, true);
    expect(s.distance_m).toBe(400);
    expect(s.duree_s).toBe(120);
    expect(s.montee_m).toBe(5);
    expect(s.cadenceMoyenne).toBe(50);
    expect(s.niveauMoyen).toBe(4);
    expect(s.vitesseMoyenne_kmh).toBe(12);
  });
  it('classement, record et premier passage', () => {
    const avant = [sortie('a', 3000), sortie('b', 2800), sortie('c', 900, false)];
    expect(classement(avant, 'p').map((s) => s.id)).toEqual(['b', 'a']);
    expect(comparer(sortie('d', 2600), avant)).toEqual({ type: 'record', gain_s: 200 });
    expect(comparer(sortie('d', 2900), avant)).toEqual({ type: 'aucun' });
    expect(comparer(sortie('d', 2900), [])).toEqual({ type: 'premier' });
  });
  it('totaux de la semaine', () => {
    const lundi = debutSemaine(new Date(2026, 11, 12)); // samedi 12/12 → lundi 7/12
    expect(lundi.getDate()).toBe(7);
    const t = totauxDepuis([sortie('a', 100, true, '2026-12-08T10:00:00'), sortie('b', 100, true, '2026-12-01T10:00:00')], lundi);
    expect(t).toEqual({ sorties: 1, distance_m: 10000, montee_m: 100 });
  });
});

describe('sauvegarde', () => {
  it('relit une sauvegarde et refuse un autre fichier', () => {
    const s = construireSauvegarde({ ...R, zoomPhotos: 40 }, [], [sortie('a', 100)]);
    const relue = lireSauvegarde(JSON.stringify(s));
    expect(relue.sorties).toHaveLength(1);
    expect(relue.reglages.zoomPhotos).toBe(40);
    expect(() => lireSauvegarde('{"autre":1}')).toThrow(/pas une sauvegarde/);
    expect(() => lireSauvegarde('pas du json')).toThrow(/pas une sauvegarde/);
  });
});

describe('villages : serveurs de secours', () => {
  it('passe au serveur suivant après une erreur 502', async () => {
    const appels: string[] = [];
    const faux = (async (url: string) => {
      appels.push(url);
      if (url === SERVEURS_OVERPASS[0]) return new Response('', { status: 502 });
      return new Response(JSON.stringify({ elements: [{ lat: 44, lon: 5, tags: { name: 'Bédoin' } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const v = await villagesAutour({ lat: 44.17, lng: 5.28 }, 30000, faux);
    expect(v.map((x) => x.nom)).toEqual(['Bédoin']);
    expect(appels).toEqual(SERVEURS_OVERPASS.slice(0, 2));
  });
});

import { ecartCourse, passagesFictifs, positionA, reference, tempsA, Compteur as Compteur05 } from '../src/lib/sorties';

describe('course contre le record (spec 0.5, R8)', () => {
  const ref = {
    id: 'r', date: '2026-12-01T10:00:00', parcoursId: 'p', parcoursNom: 'P', parcoursLongueur_m: 300,
    distance_m: 300, duree_s: 90, montee_m: 0, vitesseMoyenne_kmh: 12, cadenceMoyenne: 60, niveauMoyen: 3,
    termine: true, passages: [0, 20, 50, 90]
  };
  it('temps et position de la référence', () => {
    expect(tempsA(ref, 150)).toBeCloseTo(35);
    expect(positionA(ref, 35)).toBeCloseTo(150);
    expect(positionA(ref, 200)).toBe(300);
    expect(ecartCourse(ref, 150, 30)).toBeCloseTo(5); // 5 s d'avance
  });
  it('référence : la plus rapide terminée avec passages, fictives seulement en simulation', () => {
    const fictive = { ...ref, id: 'f', duree_s: 60, fictive: true };
    const sans = { ...ref, id: 's', duree_s: 50, passages: undefined };
    expect(reference([ref, fictive, sans], 'p', false)?.id).toBe('r');
    expect(reference([ref, fictive, sans], 'p', true)?.id).toBe('f');
    expect(reference([{ ...ref, termine: false }], 'p', false)).toBeNull();
  });
  it('le compteur note un passage tous les 100 m', () => {
    const c = new Compteur05();
    c.ajouter(10, 150, 0, 60, 3);
    c.passer(150);
    c.ajouter(10, 100, 0, 60, 3);
    c.passer(250);
    expect(c.passages).toEqual([0, 10, 20]);
  });
  it('les passages fictifs suivent le relief : plus lents en montée', () => {
    const pts = profilTest((d) => (d < 1000 ? 0 : 8), 2000);
    const p = { id: 'x', nom: 'x', longueur_m: 2000, denivele_positif_m: 80, points: pts } as never;
    const { temps } = passagesFictifs(p, R, 1, () => 0.5);
    expect(temps.length).toBe(21);
    expect(temps[20] - temps[19]).toBeGreaterThan((temps[5] - temps[4]) * 1.5);
  });
});
