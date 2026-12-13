import { describe, expect, it } from 'vitest';
import {
  analyserMontee,
  classeDifficulte,
  cleTuile,
  decoderPolyligne,
  encoderPolyligne,
  fiets,
  garderVersant,
  ligneVersCol
} from '../src/lib/bibliotheque';
import { assembler } from '../outils/bibliotheque/assembler';
import { normaliserNom } from '../outils/bibliotheque/controle';
import { nomDalle } from '../outils/bibliotheque/relief';
import { requeteCols } from '../outils/bibliotheque/construire';

describe('bibliothèque', () => {
  it('indice FIETS et classes (Ventoux par Bédoin : 21,5 km, 1 610 m, sommet 1 910 m)', () => {
    const f = fiets(1610, 21500, 1910);
    expect(f).toBeCloseTo(13, 0);
    expect(classeDifficulte(f)).toBe('Très difficile');
    expect(classeDifficulte(fiets(643, 12400, 1171))).toBe('Moyen'); // Ballon d'Alsace par Malvaux : 3,5
    expect(classeDifficulte(fiets(200, 4000, 500))).toBe('Facile');
  });
  it('polyligne encodée : aller-retour fidèle', () => {
    const pts = [
      { lat: 38.5, lng: -120.2 },
      { lat: 40.7, lng: -120.95 },
      { lat: 43.252, lng: -126.453 }
    ];
    expect(encoderPolyligne(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decoderPolyligne(encoderPolyligne(pts))).toEqual(pts);
  });
  it('trouve le pied : le point le plus bas avant le sommet', () => {
    // 2 km de descente depuis le village (600 → 500 m), puis 5 km à 8 % (500 → 900 m)
    const alt = [
      ...Array.from({ length: 41 }, (_, i) => 600 - i * 2.5),
      ...Array.from({ length: 100 }, (_, i) => 500 + (i + 1) * 4)
    ];
    const a = analyserMontee(alt, 50);
    expect(a.debut).toBeGreaterThanOrEqual(38);
    expect(a.debut).toBeLessThanOrEqual(42);
    expect(a.longueur_m).toBeGreaterThan(4800);
    expect(a.denivele_m).toBeGreaterThan(380);
    expect(a.pente_moyenne).toBeCloseTo(8, 0);
    expect(a.pente_max).toBeCloseTo(8, 0);
    expect(garderVersant(a)).toBe(true);
    expect(garderVersant({ longueur_m: 2500, denivele_m: 300 })).toBe(false);
  });
  it('dalles de relief et tuiles', () => {
    expect(nomDalle(47.82, 6.83)).toBe('Copernicus_DSM_COG_10_N47_00_E006_00_DEM');
    expect(nomDalle(-33.9, -70.1)).toBe('Copernicus_DSM_COG_10_S34_00_W071_00_DEM');
    expect(cleTuile({ lat: 42.9, lng: -0.3 })).toBe('42_-1');
  });
  it('assemble l’index et les tuiles, sans les cols sans versant ni les doublons frontaliers', () => {
    const v = { depart: 'Malvaux', pied: { lat: 47.7, lng: 6.8 }, alt_pied: 530, longueur_m: 12400, denivele_m: 643, pente_moyenne: 5.2, pente_max: 7.2, fiets: 3.5, trace: '', profil: [], couverture: 1 };
    const { index, tuiles } = assembler([
      { pays: 'FR', maj: '', termine: true, cols: { n1: { nom: "Ballon d'Alsace", lat: 47.82, lng: 6.83, alt: 1171, versants: [v] }, n2: { nom: 'Sans route', lat: 45, lng: 6, alt: 900, versants: [] } } },
      { pays: 'CH', maj: '', termine: false, cols: { n1: { nom: "Ballon d'Alsace", lat: 47.82, lng: 6.83, alt: 1171, versants: [v] } } }
    ]);
    expect(index.cols).toHaveLength(1);
    expect(ligneVersCol(index.cols[0])).toMatchObject({ id: 'n1', pays: 'FR', difficulte: 3.5, versants: 1 });
    expect(Object.keys(tuiles)).toEqual(['47_6']);
  });
  it('contrôle : noms rapprochés malgré les articles et les accents', () => {
    expect(normaliserNom('Col du Galibier')).toBe(normaliserNom('Galibier'));
    expect(normaliserNom("Col d'Aspin")).toBe('aspin');
    expect(normaliserNom('Passo dello Stelvio')).toBe('dello stelvio');
  });
  it('requête OpenStreetMap : cols nommés sur une route goudronnée du pays', () => {
    const q = requeteCols('FR');
    expect(q).toContain('area["ISO3166-1"="FR"]');
    expect(q).toContain('node.p(w.w)');
  });
});
