// Parcours proposés dans le prototype. Les points de passage guident le calcul d'itinéraire vélo ;
// la trace exacte est calculée une fois, à la préparation.

export interface EntreeCatalogue {
  id: string;
  nom: string;
  lieu: string;
  description: string;
  couleur: string; // teinte de la carte d'accueil
  passages: { lat: number; lng: number }[];
}

export const CATALOGUE: EntreeCatalogue[] = [
  {
    id: 'annecy-rive-est',
    nom: "Lac d'Annecy",
    lieu: 'Annecy → Talloires (Haute-Savoie)',
    description: 'Le long du lac, face aux montagnes. Presque plat.',
    couleur: '#2f7f9e',
    passages: [
      { lat: 45.901, lng: 6.132 },
      { lat: 45.883, lng: 6.175 },
      { lat: 45.859, lng: 6.194 },
      { lat: 45.841, lng: 6.213 }
    ]
  },
  {
    id: 'alsace-vignes',
    nom: "Route des vins d'Alsace",
    lieu: 'Riquewihr → Kaysersberg (Haut-Rhin)',
    description: 'Villages fleuris et vignobles. Petites côtes de 2 à 6 %.',
    couleur: '#8a6a2e',
    passages: [
      { lat: 48.1667, lng: 7.298 },
      { lat: 48.177, lng: 7.31 },
      { lat: 48.169, lng: 7.324 },
      { lat: 48.145, lng: 7.324 },
      { lat: 48.136, lng: 7.288 },
      { lat: 48.1386, lng: 7.2639 }
    ]
  },
  {
    id: 'big-sur',
    nom: 'Big Sur',
    lieu: 'Highway 1, pont de Bixby (Californie)',
    description: "La route côtière au-dessus du Pacifique. Vallonné.",
    couleur: '#4b6e3c',
    passages: [
      { lat: 36.418, lng: -121.914 },
      { lat: 36.3715, lng: -121.9017 },
      { lat: 36.305, lng: -121.889 }
    ]
  }
];
