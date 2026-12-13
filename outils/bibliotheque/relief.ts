// Altitudes tirées du relief Copernicus GLO-30 (30 m, mondial, libre), lu par dalles de 1° × 1°.
// © DLR e.V. 2010-2014 et © Airbus Defence and Space GmbH 2014-2018, fourni dans le cadre de COPERNICUS
// par l'Union européenne et l'ESA.

import { fromUrl } from 'geotiff';

interface Dalle {
  w: number;
  h: number;
  bb: number[];
  z: Float32Array | null; // null : pas de dalle (mer)
}

const BASE = 'https://copernicus-dem-30m.s3.amazonaws.com';

export function nomDalle(lat: number, lng: number): string {
  const la = Math.floor(lat);
  const lo = Math.floor(lng);
  const ns = `${la >= 0 ? 'N' : 'S'}${String(Math.abs(la)).padStart(2, '0')}_00`;
  const ew = `${lo >= 0 ? 'E' : 'W'}${String(Math.abs(lo)).padStart(3, '0')}_00`;
  return `Copernicus_DSM_COG_10_${ns}_${ew}_DEM`;
}

export class Relief {
  private dalles = new Map<string, Promise<Dalle>>();
  constructor(private maxDalles = 16) {}

  private dalle(lat: number, lng: number): Promise<Dalle> {
    const nom = nomDalle(lat, lng);
    let d = this.dalles.get(nom);
    if (d) {
      this.dalles.delete(nom);
      this.dalles.set(nom, d); // la plus récemment utilisée à la fin
      return d;
    }
    d = this.charger(nom);
    this.dalles.set(nom, d);
    while (this.dalles.size > this.maxDalles) this.dalles.delete(this.dalles.keys().next().value!);
    return d;
  }

  private async charger(nom: string): Promise<Dalle> {
    for (let essai = 0; essai < 4; essai++) {
      try {
        const tif = await fromUrl(`${BASE}/${nom}/${nom}.tif`);
        const im = await tif.getImage();
        const r = (await im.readRasters({ interleave: false })) as unknown as Float32Array[];
        return { w: im.getWidth(), h: im.getHeight(), bb: im.getBoundingBox(), z: r[0] };
      } catch (e) {
        if (/404|403|not found/i.test(String(e))) return { w: 1, h: 1, bb: [0, 0, 1, 1], z: null };
        await new Promise((r) => setTimeout(r, 2000 * (essai + 1)));
      }
    }
    throw new Error(`Dalle de relief illisible : ${nom}`);
  }

  /** Altitude en mètres (interpolation bilinéaire), 0 en mer. */
  async altitude(lat: number, lng: number): Promise<number> {
    const d = await this.dalle(lat, lng);
    if (!d.z) return 0;
    const [x0, y0, x1, y1] = d.bb;
    const fx = ((lng - x0) / (x1 - x0)) * d.w - 0.5;
    const fy = ((y1 - lat) / (y1 - y0)) * d.h - 0.5;
    const ix = Math.max(0, Math.min(d.w - 2, Math.floor(fx)));
    const iy = Math.max(0, Math.min(d.h - 2, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - ix));
    const ty = Math.max(0, Math.min(1, fy - iy));
    const z = (x: number, y: number) => d.z![y * d.w + x];
    const a = z(ix, iy) * (1 - tx) + z(ix + 1, iy) * tx;
    const b = z(ix, iy + 1) * (1 - tx) + z(ix + 1, iy + 1) * tx;
    return a * (1 - ty) + b * ty;
  }

  async altitudes(points: { lat: number; lng: number }[]): Promise<number[]> {
    const res: number[] = [];
    for (const p of points) res.push(await this.altitude(p.lat, p.lng));
    return res;
  }
}
