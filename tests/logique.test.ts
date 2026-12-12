import { describe, expect, it } from 'vitest';
import { cap, distance, lisser, pentes, reechantillonner, denivelePositif } from '../src/lib/geo';
import { Annonceur, facteurPente, niveauConseille, vitesse } from '../src/lib/effort';
import { REGLAGES_DEFAUT, normaliser, chargerReglages, sauverReglages } from '../src/lib/reglages';
import { CalculCadence, lireTrameCSC } from '../src/lib/cadence';
import { indexA, panoA, penteMoyenneDevant, type PointParcours } from '../src/lib/parcours';
import { construireParcours, indicesAltitude, interpolerAltitudes, trousDeCouverture } from '../src/lib/preparation';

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
  it('niveau conseillé : table de la spec (plat 3, pas 2 %, max 6)', () => {
    expect(niveauConseille(0, R)).toBe(3);
    expect(niveauConseille(2, R)).toBe(4);
    expect(niveauConseille(4, R)).toBe(5);
    expect(niveauConseille(12, R)).toBe(6); // plafonné au maximum
    expect(niveauConseille(-6, R)).toBe(1); // jamais sous 1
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

describe('annonceur', () => {
  it('annonce la côte 10 s à l’avance, puis change de niveau', () => {
    const pts = parcoursTest();
    const a = new Annonceur(pts, R);
    const v = 4; // m/s
    let d = 0;
    let annonceA: number | null = null;
    let changeA: number | null = null;
    for (let t = 0; t < 400; t += 0.5) {
      const e = a.maj(d, v, t);
      if (e.annonceDebute && annonceA === null) annonceA = d;
      if (e.vientDeChanger && changeA === null) {
        changeA = d;
        expect(e.niveau).toBe(5);
      }
      d += v * 0.5;
    }
    expect(annonceA).not.toBeNull();
    expect(changeA).not.toBeNull();
    // le changement arrive avant le début de la côte (pente regardée sur 100 m devant)
    expect(changeA!).toBeLessThanOrEqual(1000);
    expect(changeA! - annonceA!).toBeCloseTo(40, -1); // 10 s × 4 m/s
  });
  it('pas plus d’un changement par 30 s', () => {
    const pts: PointParcours[] = [];
    let alt = 0;
    for (let d = 0; d <= 3000; d += 10) {
      const pente = Math.floor(d / 150) % 2 === 0 ? 0 : 6; // alternance rapide
      pts.push({ d, lat: 0, lng: 0, alt, pente, pano: null });
      alt += (pente / 100) * 10;
    }
    const a = new Annonceur(pts, R);
    const changements: number[] = [];
    let d = 0;
    for (let t = 0; t < 600; t += 0.5) {
      if (a.maj(d, 5, t).vientDeChanger) changements.push(t);
      d += 2.5;
    }
    for (let i = 1; i < changements.length; i++) {
      expect(changements[i] - changements[i - 1]).toBeGreaterThanOrEqual(30);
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
    const r = normaliser({ ...R, nombreNiveaux: 6, niveauPlat: 9, niveauMax: 2 });
    expect(r.niveauPlat).toBe(6);
    expect(r.niveauMax).toBe(6);
  });
  it('sauve et recharge', () => {
    const memoire = new Map<string, string>();
    const s = { getItem: (k: string) => memoire.get(k) ?? null, setItem: (k: string, v: string) => void memoire.set(k, v) };
    sauverReglages({ ...R, niveauPlat: 4 }, s);
    expect(chargerReglages(s).niveauPlat).toBe(4);
  });
});

describe('préparation', () => {
  it('assemble un parcours et repère les trous', () => {
    const ech = Array.from({ length: 21 }, (_, i) => ({ d: i * 10, p: { lat: 45, lng: 6 + i * 0.0001 } }));
    const alt = ech.map((_, i) => 100 + i * 0.5); // 5 %
    const panos = ech.map((_, i) => (i >= 5 && i < 15 ? null : `p${i}`));
    const p = construireParcours({ id: 'x', nom: 'X' }, ech, alt, panos);
    expect(p.longueur_m).toBe(200);
    expect(p.points[10].pente).toBeCloseTo(5, 1);
    expect(trousDeCouverture(p)).toEqual([{ de: 50, a: 150 }]);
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
