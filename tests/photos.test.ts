import { describe, expect, it } from 'vitest';
import { Nettete, nombreAvance, occurrences, panoDeTuile, planifier, rangA, zoomDe, MAX_MS } from '../src/lib/photos';
import type { PointParcours } from '../src/lib/parcours';

// Ligne droite vers le nord, un point tous les 10 m, une photo par point ; puis retour (aller-retour).
function aller(n: number): PointParcours[] {
  return Array.from({ length: n }, (_, i) => ({ d: i * 10, lat: 45 + i * 0.00009, lng: 6, alt: 0, pente: 0, pano: `p${i}` }));
}

describe('photos : passages', () => {
  it('une photo revue au retour a un second passage, tourné dans l’autre sens', () => {
    const a = aller(5);
    const retour = [...a].reverse().map((p, k) => ({ ...p, d: 50 + k * 10 }));
    const occ = occurrences([...a, ...retour.slice(1)]);
    expect(occ.map((o) => o.pano)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p3', 'p2', 'p1', 'p0']);
    expect(occ[1].cap).toBeCloseTo(0, 0);
    expect(occ[6].cap).toBeCloseTo(180, 0);
    expect(rangA(occ, 0)).toBe(0);
    expect(rangA(occ, 25)).toBe(2);
    expect(rangA(occ, 75)).toBe(6);
  });
  it('préchargement : 3 s de route, entre 1 et 3 photos, plafonné par le réglage', () => {
    const occ = occurrences(aller(50));
    expect(nombreAvance(2, 0, occ, 0)).toBe(1); // 7 km/h : 6 m en 3 s
    expect(nombreAvance(5.5, 0, occ, 0)).toBe(2); // 20 km/h : 16,5 m
    expect(nombreAvance(11, 0, occ, 0)).toBe(3); // 40 km/h
    expect(nombreAvance(11, 1, occ, 0)).toBe(1);
  });
  it('zoom : grandit jusqu’à la photo suivante, plafonné à 1,5 fois', () => {
    const occ = occurrences(aller(5));
    expect(zoomDe(occ, 1, 10, 0.4)).toBeCloseTo(1);
    expect(zoomDe(occ, 1, 15, 0.4)).toBeCloseTo(1.2);
    expect(zoomDe(occ, 1, 100, 0.4)).toBeCloseTo(1.4); // plus de débordement (spec 0.5, R6)
  });
});

describe('photos : netteté', () => {
  it('reconnaît une tuile Street View', () => {
    expect(panoDeTuile('https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=apiv3&panoid=AbC-12&x=1&y=0&zoom=3')).toBe('AbC-12');
    expect(panoDeTuile('https://maps.googleapis.com/maps/api/js?key=x')).toBeNull();
  });
  it('nette quand plus aucune tuile n’arrive depuis 0,4 s, ou au bout de 3 s', () => {
    const n = new Nettete();
    expect(n.nette('a', null, 1000)).toBe(false);
    expect(n.nette('a', 0, 500)).toBe(false); // aucune tuile encore
    n.noterTuile('a', 600);
    expect(n.nette('a', 0, 800)).toBe(false);
    expect(n.nette('a', 0, 1001)).toBe(true);
    expect(n.nette('b', 0, MAX_MS)).toBe(true);
  });
});

describe('photos : plan de chargement', () => {
  const E = (rang: number | null, nette = false) => ({ rang, nette });
  it('précharge la position et les suivantes dans les emplacements libres', () => {
    const p = planifier([E(0, true), E(null), E(null), E(null)], 0, [], false, 0, 3, 100);
    expect(p.afficher).toBeNull();
    expect(p.charger).toEqual([
      { emplacement: 1, rang: 1 },
      { emplacement: 2, rang: 2 },
      { emplacement: 3, rang: 3 }
    ]);
  });
  it('garde la photo actuelle tant que la suivante n’est pas nette', () => {
    const p = planifier([E(0, true), E(1, false), E(2, false), E(3, false)], 0, [], false, 1, 3, 100);
    expect(p.afficher).toBeNull();
    expect(p.charger).toEqual([]);
  });
  it('quand la route a dépassé des photos pas prêtes, montre la plus avancée qui est nette et compte les sautées', () => {
    const p = planifier([E(0, true), E(1, false), E(2, true), E(3, true)], 0, [], false, 3, 2, 100);
    expect(p.afficher).toBe(3);
    expect(p.sautees).toBe(2);
    // les emplacements 0 (ancien visible) et 3 (nouveau) ne sont pas touchés ; 1 et 2 préchargent 4 et 5
    expect(p.charger).toEqual([
      { emplacement: 1, rang: 4 },
      { emplacement: 2, rang: 5 }
    ]);
  });
  it('ne montre pas une photo qui est devant la position', () => {
    const p = planifier([E(0, true), E(1, true)], 0, [], false, 0, 1, 100);
    expect(p.afficher).toBeNull();
  });
  it('rien ne bascule pendant un fondu, et l’emplacement qui s’efface n’est pas rechargé', () => {
    const p = planifier([E(5, true), E(6, true), E(7, false), E(null)], 1, [0], true, 7, 2, 100);
    expect(p.afficher).toBeNull();
    expect(p.charger).toEqual([{ emplacement: 3, rang: 8 }]);
  });
  it('saut en arrière (simulation) : charge la photo de la nouvelle position puis la montre', () => {
    let p = planifier([E(40, true), E(41, true)], 0, [], false, 10, 1, 100);
    expect(p.afficher).toBeNull();
    expect(p.charger[0]).toEqual({ emplacement: 1, rang: 10 });
    p = planifier([E(40, true), E(10, true)], 0, [], false, 10, 1, 100);
    expect(p.afficher).toBe(1);
  });
});

import { genererFictives, classement } from '../src/lib/sorties';
import { construireSauvegarde, lireSauvegarde } from '../src/lib/sauvegarde';
import { REGLAGES_DEFAUT } from '../src/lib/reglages';
import type { Parcours } from '../src/lib/parcours';

describe('performances fictives', () => {
  const p: Parcours = {
    id: 'plat', nom: 'Plat', longueur_m: 990, denivele_positif_m: 0, prepare_le: '', points: aller(100)
  };
  it('6 sorties terminées par parcours, sur 2 mois, à ± 15 % du temps estimé', () => {
    const maintenant = new Date('2026-12-13T12:00:00Z');
    const s = genererFictives([p], REGLAGES_DEFAUT, maintenant);
    expect(s).toHaveLength(6);
    // 990 m à 65 tr/min sur le plat : 15 × 65/60 ≈ 16,25 km/h → ≈ 219 s
    for (const x of s) {
      expect(x.fictive && x.termine).toBe(true);
      expect(x.duree_s).toBeGreaterThanOrEqual(184);
      expect(x.duree_s).toBeLessThanOrEqual(253);
      expect(maintenant.getTime() - Date.parse(x.date)).toBeLessThanOrEqual(60 * 86400e3);
    }
    expect(classement(s, 'plat')).toHaveLength(6);
  });
  it('jamais dans une sauvegarde', () => {
    const fictives = genererFictives([p], REGLAGES_DEFAUT);
    const vraie = { ...fictives[0], id: 'vraie', fictive: undefined };
    const sv = construireSauvegarde(REGLAGES_DEFAUT, [], [...fictives, vraie]);
    expect(sv.sorties.map((s) => s.id)).toEqual(['vraie']);
    expect(lireSauvegarde(JSON.stringify({ ...sv, sorties: fictives })).sorties).toEqual([]);
  });
});

import { basculerFavori, basculerFait, colsFaits, MARQUES_VIDES } from '../src/lib/cols';

describe('favoris et cols faits', () => {
  it('fait à la main ou par une vraie sortie terminée, jamais par une fictive', () => {
    let m = basculerFavori(MARQUES_VIDES, 'ventoux');
    m = basculerFait(m, 'galibier');
    expect(m.favoris).toEqual(['ventoux']);
    const parcours = [{ id: 'p1', colId: 'mente' }, { id: 'p2', colId: 'aspin' }, { id: 'p3' }];
    const s = (parcoursId: string, termine: boolean, fictive?: boolean) =>
      ({ id: parcoursId + termine + fictive, parcoursId, termine, fictive }) as never;
    const faits = colsFaits(m, [s('p1', true), s('p2', true, true), s('p2', false)], parcours);
    expect([...faits].sort()).toEqual(['galibier', 'mente']);
  });
  it('la sauvegarde garde les marques, et relit une sauvegarde de la 0.3', () => {
    const sv = construireSauvegarde(REGLAGES_DEFAUT, [], [], { favoris: ['a'], faits: ['b'] });
    expect(lireSauvegarde(JSON.stringify(sv)).cols).toEqual({ favoris: ['a'], faits: ['b'] });
    const v1 = { format: 'velo-paysage-sauvegarde', version: 1, reglages: {}, parcours: [], sorties: [] };
    expect(lireSauvegarde(JSON.stringify(v1)).cols).toEqual({ favoris: [], faits: [] });
  });
});
