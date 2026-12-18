# Recherche dans OpenStreetMap des routes du classement Explore 2026 (Retours 0.8, R1).
# Lancé par .github/workflows/recherche-osm.yml ; résultat dans le journal et dans resultat-osm.json.
import json, math, sys, time, urllib.parse, urllib.request

SERVEURS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter']
ROUTES = [
    ("Bow Valley Parkway (Canada)", (51.0, -116.3, 51.5, -115.5), "Bow Valley"),
    ("Great Ocean Road (Australie)", (-39.0, 142.0, -38.2, 144.5), "Great Ocean"),
    ("Toscane, gravel (Italie)", (42.9, 11.2, 43.6, 11.8), "Eroica|Chianti"),
    ("Elbe (Allemagne)", (50.5, 8.5, 54.0, 14.5), "Elbe"),
    ("Carretera Austral (Chili)", (-48.5, -74.0, -41.3, -71.5), "Austral"),
    ("Amsterdam, route 10 (Pays-Bas)", (52.2, 4.7, 52.6, 5.2), "Amsterdam|LF ?20|Waterland"),
    ("Pacific Coast Highway (États-Unis)", (35.5, -122.0, 36.6, -121.0), "Pacific Coast|Cabrillo|Highway 1|State Route 1"),
    ("Stelvio (Italie)", (46.4, 10.3, 46.7, 10.6), "Stelvio|Stilfser"),
    ("Provence, lavande (France)", (43.6, 5.0, 44.3, 6.3), "Lavande|Luberon"),
    ("Road to Hana (Hawaï)", (20.7, -156.4, 20.95, -155.95), "Hana"),
    ("North Coast 500 (Écosse)", (57.0, -6.0, 58.7, -3.0), "North Coast 500|NC500"),
    ("Route des Grandes Alpes (France)", (43.7, 5.8, 46.5, 7.8), "Grandes Alpes"),
    ("Slickrock Trail (États-Unis)", (38.5, -109.6, 38.6, -109.45), "Slickrock"),
    ("Lac d'Ohrid (Macédoine du Nord, Albanie)", (40.8, 20.5, 41.2, 20.9), "Ohrid|Охрид|Ohri"),
    ("Vancouver Seawall (Canada)", (49.26, -123.2, 49.32, -123.09), "Seawall"),
]

def overpass(data):
    for s in SERVEURS:
        for essai in range(2):
            try:
                req = urllib.request.Request(s, urllib.parse.urlencode({'data': data}).encode(),
                                             headers={'User-Agent': 'velo-paysage-recherche/1.0'})
                return json.load(urllib.request.urlopen(req, timeout=200))['elements']
            except Exception as e:
                print('   ', s, e); time.sleep(10)
    return None

def longueur(geom):
    m = 0
    for a, b in zip(geom, geom[1:]):
        dy = (b['lat'] - a['lat']) * 111_320
        dx = (b['lon'] - a['lon']) * 111_320 * math.cos(math.radians(a['lat']))
        m += math.hypot(dx, dy)
    return m

res = []
for nom, (s, w, n, e), motif in ROUTES:
    bbox = f'{s},{w},{n},{e}'
    rel = overpass(f'[out:json][timeout:180];relation[type=route]["name"~"{motif}",i]({bbox});out tags;') or []
    ways = overpass(f'[out:json][timeout:180];way[highway]["name"~"{motif}",i]({bbox});out tags geom;') or []
    km_voies = sum(longueur(x.get('geometry', [])) for x in ways) / 1000
    noms_voies = sorted({x['tags'].get('name') for x in ways})[:8]
    entree = {
        'route': nom,
        'relations': [{'id': x['id'], 'type': x['tags'].get('route'), 'reseau': x['tags'].get('network'),
                       'nom': x['tags'].get('name'), 'ref': x['tags'].get('ref'), 'distance': x['tags'].get('distance')}
                      for x in rel[:15]],
        'voies_km': round(km_voies, 1), 'voies_noms': noms_voies,
    }
    res.append(entree)
    print(json.dumps(entree, ensure_ascii=False)); sys.stdout.flush()
    time.sleep(3)
json.dump(res, open('resultat-osm.json', 'w'), ensure_ascii=False, indent=1)
