// Code serveur de Vélo Paysage (spec 0.8, § 2) : les adresses /api/… lisent et écrivent la base D1,
// tout le reste est servi par les fichiers statiques de l'app.

import { emailDuJeton } from './acces';
import {
  CREATEUR_ADMIN,
  CREATEUR_SUGGESTION,
  NOM_SUGGESTION,
  SCHEMA,
  decouper,
  difficulteParcours,
  type Compte,
  type ParcoursResume
} from '../src/lib/partage';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_EMAIL?: string; // secret : l'adresse d'Olivier
  ACCESS_TEAM?: string; // secret : domaine de l'équipe Access (xxx.cloudflareaccess.com)
  ACCESS_AUD?: string; // facultatif : identifiant de l'application Access
  DEV_EMAIL_NON_SECURISE?: string; // seulement en local (wrangler dev), jamais en ligne
}

class ErreurHttp extends Error {
  constructor(
    readonly statut: number,
    message: string
  ) {
    super(message);
  }
}

const json = (corps: unknown, statut = 200) =>
  new Response(JSON.stringify(corps), {
    status: statut,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

let schemaPret = false;
async function preparerBase(env: Env) {
  if (schemaPret) return;
  await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
  schemaPret = true;
}

async function identifier(req: Request, env: Env): Promise<string> {
  const jeton = req.headers.get('Cf-Access-Jwt-Assertion');
  if (jeton && env.ACCESS_TEAM) {
    const email = await emailDuJeton(jeton, env.ACCESS_TEAM, env.ACCESS_AUD || undefined);
    if (email) return email;
    throw new ErreurHttp(401, 'Connexion expirée');
  }
  if (env.DEV_EMAIL_NON_SECURISE) return env.DEV_EMAIL_NON_SECURISE.toLowerCase();
  if (!env.ACCESS_TEAM) throw new ErreurHttp(503, 'Configuration du serveur incomplète (ACCESS_TEAM)');
  throw new ErreurHttp(401, 'Non connecté');
}

// --- Données initiales (spec 0.8, § 2.3) : parcours livrés et balade en Irlande -----------------

interface Graine {
  id: string;
  region: string | null;
}

async function semer(env: Env, origine: string) {
  const fait = await env.DB.prepare(`SELECT valeur FROM meta WHERE cle = 'graines'`).first<{ valeur: string }>();
  if (fait) return;
  await env.DB.prepare(`INSERT OR IGNORE INTO meta (cle, valeur) VALUES ('graines', ?)`).bind(new Date().toISOString()).run();
  const rep = await env.ASSETS.fetch(new Request(`${origine}/parcours/graines.json`));
  if (!rep.ok) return;
  const graines = (await rep.json()) as Graine[];
  for (const g of graines) {
    const r = await env.ASSETS.fetch(new Request(`${origine}/parcours/${g.id}.json`));
    if (!r.ok) continue;
    const p = (await r.json()) as ParcoursComplet;
    await ecrireParcours(env, p, CREATEUR_ADMIN, g.region, null, '2026-12-18T00:00:00.000Z');
  }
}

// --- Parcours ---------------------------------------------------------------

interface ParcoursComplet {
  id: string;
  nom: string;
  sous_titre?: string;
  type?: string;
  colId?: string;
  longueur_m: number;
  denivele_positif_m: number;
  prepare_le?: string;
  vignette?: { pano: string; cap: number } | null;
  points: { d: number; alt: number }[];
}

interface LigneParcours {
  id: string;
  type: string;
  nom: string;
  sous_titre: string | null;
  region: string | null;
  difficulte: number | null;
  longueur_m: number;
  denivele_m: number;
  createur: string | null;
  cree_le: string;
  suggestion: string | null;
  col_id: string | null;
  vignette: string | null;
}

export async function ecrireParcours(
  env: Env,
  p: ParcoursComplet,
  createur: string,
  region: string | null,
  suggestion: string | null,
  creeLe?: string
) {
  const texte = JSON.stringify(p);
  const morceaux = decouper(texte);
  const vignette = p.vignette ? JSON.stringify({ pano: p.vignette.pano, cap: p.vignette.cap }) : null;
  const type = p.type === 'col' || p.colId ? 'col' : 'balade';
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO parcours (id, type, nom, sous_titre, region, difficulte, longueur_m, denivele_m, createur, cree_le,
         suggestion, col_id, vignette, morceaux)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
       ON CONFLICT (id) DO UPDATE SET type = ?2, nom = ?3, sous_titre = ?4, region = COALESCE(?5, region), difficulte = ?6,
         longueur_m = ?7, denivele_m = ?8, col_id = ?12, vignette = ?13, morceaux = ?14`
    ).bind(
      p.id,
      type,
      p.nom,
      p.sous_titre ?? '',
      region,
      difficulteParcours(p.points ?? []),
      Math.round(p.longueur_m),
      Math.round(p.denivele_positif_m),
      createur,
      creeLe ?? p.prepare_le ?? new Date().toISOString(),
      suggestion,
      p.colId ?? null,
      vignette,
      morceaux.length
    ),
    env.DB.prepare(`DELETE FROM parcours_contenu WHERE id = ?`).bind(p.id),
    ...morceaux.map((m, n) => env.DB.prepare(`INSERT INTO parcours_contenu (id, n, texte) VALUES (?, ?, ?)`).bind(p.id, n, m))
  ]);
}

async function prenoms(env: Env): Promise<Map<string, string>> {
  const { results } = await env.DB.prepare(`SELECT email, prenom FROM comptes`).all<{ email: string; prenom: string | null }>();
  return new Map(results.map((r) => [r.email, r.prenom ?? r.email.split('@')[0]]));
}

function nomCreateur(createur: string | null, noms: Map<string, string>, env: Env): string {
  if (createur === CREATEUR_SUGGESTION) return NOM_SUGGESTION;
  if (createur === CREATEUR_ADMIN) return (env.ADMIN_EMAIL && noms.get(env.ADMIN_EMAIL.toLowerCase())) || '?';
  return (createur && noms.get(createur)) || '?';
}

function resume(l: LigneParcours, email: string, admin: boolean, masques: Set<string>, noms: Map<string, string>, env: Env): ParcoursResume {
  let vignette = null;
  try {
    vignette = l.vignette ? JSON.parse(l.vignette) : null;
  } catch {
    vignette = null;
  }
  return {
    id: l.id,
    type: l.type === 'col' ? 'col' : 'balade',
    nom: l.nom,
    sous_titre: l.sous_titre ?? '',
    region: l.region,
    difficulte: l.difficulte ?? 0,
    longueur_m: l.longueur_m,
    denivele_m: l.denivele_m,
    createur: nomCreateur(l.createur, noms, env),
    createurMoi: l.createur === email || (l.createur === CREATEUR_ADMIN && admin),
    cree_le: l.cree_le,
    suggestion: l.suggestion,
    colId: l.col_id,
    vignette,
    masque: masques.has(l.id)
  };
}

// --- Routes -----------------------------------------------------------------

async function traiter(req: Request, env: Env, url: URL): Promise<Response> {
  await preparerBase(env);
  const email = await identifier(req, env);
  const admin = !!env.ADMIN_EMAIL && email === env.ADMIN_EMAIL.trim().toLowerCase();
  await env.DB.prepare(`INSERT OR IGNORE INTO comptes (email, cree_le) VALUES (?, ?)`).bind(email, new Date().toISOString()).run();
  await semer(env, url.origin);

  const chemin = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const m = req.method;
  const corps = async <T>() => (await req.json()) as T;

  // Compte connecté
  if (chemin[0] === 'moi') {
    if (m === 'PUT') {
      const c = await corps<{ prenom?: string; reglages?: Record<string, unknown> }>();
      if (typeof c.prenom === 'string') {
        await env.DB.prepare(`UPDATE comptes SET prenom = ? WHERE email = ?`).bind(c.prenom.trim().slice(0, 40), email).run();
      }
      if (c.reglages && typeof c.reglages === 'object') {
        await env.DB.prepare(`UPDATE comptes SET reglages = ? WHERE email = ?`).bind(JSON.stringify(c.reglages), email).run();
      }
    }
    const l = await env.DB.prepare(`SELECT prenom, reglages FROM comptes WHERE email = ?`).bind(email).first<{ prenom: string | null; reglages: string | null }>();
    const moi: Compte = { email, prenom: l?.prenom ?? null, admin, reglages: l?.reglages ? JSON.parse(l.reglages) : null };
    return json(moi);
  }

  // Liste des comptes (choix de compte de Mes sorties, Olivier seulement)
  if (chemin[0] === 'comptes' && m === 'GET') {
    if (!admin) throw new ErreurHttp(403, 'Réservé à l’administrateur');
    const { results } = await env.DB.prepare(`SELECT email, prenom FROM comptes ORDER BY prenom`).all();
    return json(results);
  }

  if (chemin[0] === 'parcours') {
    const id = chemin[1];
    if (!id && m === 'GET') {
      const [{ results }, masques, noms] = await Promise.all([
        env.DB.prepare(
          `SELECT id, type, nom, sous_titre, region, difficulte, longueur_m, denivele_m, createur, cree_le, suggestion, col_id, vignette
           FROM parcours ORDER BY cree_le DESC`
        ).all<LigneParcours>(),
        env.DB.prepare(`SELECT parcours_id FROM masques WHERE compte = ?`).bind(email).all<{ parcours_id: string }>(),
        prenoms(env)
      ]);
      const ms = new Set(masques.results.map((x) => x.parcours_id));
      return json(results.map((l) => resume(l, email, admin, ms, noms, env)));
    }
    if (!id) throw new ErreurHttp(404, 'Adresse inconnue');

    if (chemin[2] === 'masque' && m === 'PUT') {
      const { masque } = await corps<{ masque: boolean }>();
      await env.DB.prepare(masque ? `INSERT OR IGNORE INTO masques (compte, parcours_id) VALUES (?, ?)` : `DELETE FROM masques WHERE compte = ? AND parcours_id = ?`)
        .bind(email, id)
        .run();
      return json({ ok: true });
    }

    // Sorties terminées de tous les comptes sur ce parcours : choix du fantôme (§ 2.3)
    if (chemin[2] === 'sorties' && m === 'GET') {
      const [{ results }, noms] = await Promise.all([
        env.DB.prepare(`SELECT compte, contenu FROM sorties WHERE parcours_id = ?`).bind(id).all<{ compte: string; contenu: string }>(),
        prenoms(env)
      ]);
      return json(results.map((r) => ({ ...JSON.parse(r.contenu), compte: r.compte, prenom: noms.get(r.compte) ?? '?', moi: r.compte === email })));
    }

    if (m === 'GET') {
      const l = await env.DB.prepare(`SELECT morceaux FROM parcours WHERE id = ?`).bind(id).first<{ morceaux: number }>();
      if (!l) throw new ErreurHttp(404, 'Parcours introuvable');
      const { results } = await env.DB.prepare(`SELECT texte FROM parcours_contenu WHERE id = ? ORDER BY n`).bind(id).all<{ texte: string }>();
      return new Response(results.map((r) => r.texte).join(''), {
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
      });
    }

    if (m === 'PUT') {
      const c = await corps<{ parcours: ParcoursComplet; region?: string | null }>();
      const p = c.parcours;
      if (!p || p.id !== id || !Array.isArray(p.points)) throw new ErreurHttp(400, 'Parcours invalide');
      const existant = await env.DB.prepare(`SELECT createur, suggestion FROM parcours WHERE id = ?`).bind(id).first<{ createur: string; suggestion: string | null }>();
      if (existant && existant.createur !== email && !admin) throw new ErreurHttp(403, 'Ce parcours appartient à un autre compte');
      await ecrireParcours(env, p, existant?.createur ?? email, c.region ?? null, existant?.suggestion ?? null);
      return json({ ok: true });
    }

    if (m === 'DELETE') {
      if (!admin) throw new ErreurHttp(403, 'Seul l’administrateur peut supprimer un parcours');
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM parcours WHERE id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM parcours_contenu WHERE id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM sorties WHERE parcours_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM masques WHERE parcours_id = ?`).bind(id)
      ]);
      return json({ ok: true });
    }
  }

  if (chemin[0] === 'sorties') {
    const id = chemin[1];
    if (!id && m === 'GET') {
      const compte = (url.searchParams.get('compte') ?? email).toLowerCase();
      if (compte !== email && !admin) throw new ErreurHttp(403, 'Réservé à l’administrateur');
      const { results } = await env.DB.prepare(`SELECT contenu FROM sorties WHERE compte = ? ORDER BY date DESC`).bind(compte).all<{ contenu: string }>();
      return json(results.map((r) => JSON.parse(r.contenu)));
    }
    if (id && m === 'PUT') {
      const s = await corps<{ id: string; parcoursId: string; date: string }>();
      if (!s || s.id !== id || !s.parcoursId) throw new ErreurHttp(400, 'Sortie invalide');
      const existante = await env.DB.prepare(`SELECT compte FROM sorties WHERE id = ?`).bind(id).first<{ compte: string }>();
      if (existante && existante.compte !== email) throw new ErreurHttp(403, 'Sortie d’un autre compte');
      await env.DB.prepare(
        `INSERT INTO sorties (id, compte, parcours_id, date, contenu) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET parcours_id = ?3, date = ?4, contenu = ?5`
      )
        .bind(id, email, s.parcoursId, s.date, JSON.stringify(s))
        .run();
      return json({ ok: true });
    }
  }

  throw new ErreurHttp(404, 'Adresse inconnue');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await traiter(req, env, url);
    } catch (e) {
      if (e instanceof ErreurHttp) return json({ erreur: e.message }, e.statut);
      console.error(e);
      return json({ erreur: 'Erreur du serveur' }, 500);
    }
  }
} satisfies ExportedHandler<Env>;
