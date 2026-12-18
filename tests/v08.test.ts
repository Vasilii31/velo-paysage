import { describe, expect, it } from 'vitest';
import { decouper, difficulteParcours, TAILLE_MORCEAU } from '../src/lib/partage';
import { etoilesSemaine, joursRoules, type Sortie } from '../src/lib/sorties';
import { colsGravis } from '../src/lib/cols';
import { associer, classer, regrouper } from '../src/lib/typesRoutes';
import { regionDepuisAdresse } from '../src/lib/recherche';
import { domaineEquipe } from '../worker/acces';

const sortie = (date: string, duree_s: number, extra: Partial<Sortie> = {}): Sortie => ({
  id: `s-${date}-${duree_s}-${Math.random()}`,
  date,
  parcoursId: 'p',
  parcoursNom: 'P',
  parcoursLongueur_m: 10000,
  distance_m: 5000,
  duree_s,
  montee_m: 100,
  vitesseMoyenne_kmh: 15,
  cadenceMoyenne: 60,
  niveauMoyen: 4,
  termine: true,
  ...extra
});

describe('0.8 : base de données', () => {
  it('découpe le contenu en morceaux et le recolle à l’identique', () => {
    const texte = 'x'.repeat(TAILLE_MORCEAU * 2 + 17);
    const m = decouper(texte);
    expect(m).toHaveLength(3);
    expect(m.join('')).toBe(texte);
    expect(decouper('')).toEqual(['']);
  });
  it('difficulté FIETS de la montée principale', () => {
    // 10 km à 7 % jusqu'à 1700 m : 700² / 100 000 + 0,7 = 5,6
    const points = Array.from({ length: 101 }, (_, i) => ({ d: i * 100, alt: 1000 + i * 7 }));
    expect(difficulteParcours(points)).toBeCloseTo(5.6, 1);
    // Une descente après le sommet ne change rien
    expect(difficulteParcours([...points, { d: 10100, alt: 1500 }])).toBeCloseTo(5.6, 1);
    expect(difficulteParcours([{ d: 0, alt: 100 }])).toBe(0);
  });
  it('domaine de l’équipe Access', () => {
    expect(domaineEquipe('monequipe')).toBe('monequipe.cloudflareaccess.com');
    expect(domaineEquipe('https://monequipe.cloudflareaccess.com/')).toBe('monequipe.cloudflareaccess.com');
  });
});

describe('0.8 : objectif de la semaine', () => {
  it('une étoile par jour avec une séance de 15 min, échauffement compris', () => {
    const lundi = new Date(2026, 11, 14, 10);
    const s = [
      sortie(new Date(2026, 11, 14, 10).toISOString(), 600, { echauffement_s: 300 }), // 15 min avec l'échauffement
      sortie(new Date(2026, 11, 14, 18).toISOString(), 1800), // même jour : pas de 2e étoile
      sortie(new Date(2026, 11, 16, 9).toISOString(), 600), // 10 min : ne compte pas
      sortie(new Date(2026, 11, 20, 9).toISOString(), 3600), // dimanche
      sortie(new Date(2026, 11, 21, 9).toISOString(), 3600), // lundi suivant
      sortie(new Date(2026, 11, 17, 9).toISOString(), 3600, { fictive: true })
    ];
    expect(etoilesSemaine(s, lundi)).toBe(2);
    expect(joursRoules(s).size).toBe(3);
  });
});

describe('0.8 : collection de cols', () => {
  it('cols notés par la séance, sinon col du parcours terminé', () => {
    const s = [
      sortie('2026-12-10T10:00:00Z', 3600, { parcoursId: 'a', cols: ['c1', 'c2'] }),
      sortie('2026-12-12T10:00:00Z', 3600, { parcoursId: 'b' }), // ancienne sortie sans note
      sortie('2026-12-13T10:00:00Z', 3600, { parcoursId: 'b', termine: false }),
      sortie('2026-12-14T10:00:00Z', 3600, { parcoursId: 'a', cols: ['c1'] })
    ];
    const g = colsGravis(s, new Map([['b', 'c3']]));
    expect([...g.keys()].sort()).toEqual(['c1', 'c2', 'c3']);
    expect(g.get('c1')).toMatchObject({ premiere: '2026-12-10T10:00:00Z', montees: 2 });
    expect(g.get('c3')!.montees).toBe(1);
  });
});

describe('0.8 : types de routes', () => {
  it('classe les voies OpenStreetMap', () => {
    expect(classer({ highway: 'primary' })).toBe('grande');
    expect(classer({ highway: 'secondary' })).toBe('grande');
    expect(classer({ highway: 'tertiary' })).toBe('petite');
    expect(classer({ highway: 'residential' })).toBe('petite');
    expect(classer({ highway: 'track' })).toBe('chemin');
    expect(classer({ highway: 'cycleway', surface: 'gravel' })).toBe('chemin');
    expect(classer({ highway: 'cycleway', surface: 'asphalt' })).toBe('petite');
  });
  it('associe chaque point à la voie la plus proche et regroupe en tronçons', () => {
    const pts = Array.from({ length: 11 }, (_, i) => ({ lat: 45, lng: 6 + i * 0.001 }));
    const voies = [
      { type: 'grande' as const, geometrie: [{ lat: 45.0001, lng: 5.999 }, { lat: 45.0001, lng: 6.0045 }] },
      { type: 'chemin' as const, geometrie: [{ lat: 44.9999, lng: 6.0055 }, { lat: 44.9999, lng: 6.011 }] }
    ];
    const types = associer(pts, voies);
    expect(types.slice(0, 5).every((t) => t === 'grande')).toBe(true);
    expect(types.slice(6).every((t) => t === 'chemin')).toBe(true);
    const r = regrouper(pts, types);
    expect(r.troncons.map((t) => t.type)).toEqual(['grande', 'chemin']);
    expect(r.metres.grande + r.metres.chemin).toBeGreaterThan(780);
    expect(r.metres.petite).toBe(0);
  });
});

describe('0.8 : région du départ', () => {
  it('département en France, région et pays ailleurs', () => {
    expect(regionDepuisAdresse({ country_code: 'fr', county: 'Savoie', state: 'Auvergne-Rhône-Alpes', country: 'France' })).toBe('Savoie');
    expect(regionDepuisAdresse({ country_code: 'es', state: 'Aragón', country: 'Espagne' })).toBe('Aragón (Espagne)');
    expect(regionDepuisAdresse({ country_code: 'ie', country: 'Irlande' })).toBe('Irlande');
  });
});
