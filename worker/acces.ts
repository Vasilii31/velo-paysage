// Identité de la personne connectée, lue dans le jeton signé de Cloudflare Access (spec 0.8, § 2.1).
// Le jeton arrive dans l'en-tête Cf-Access-Jwt-Assertion ; il est vérifié avec les clés publiques de l'équipe.

interface Cle extends JsonWebKey {
  kid?: string;
}

let cles: { domaine: string; liste: Cle[]; lues: number } | null = null;

/** « monequipe », « monequipe.cloudflareaccess.com » ou « https://monequipe.cloudflareaccess.com/ » → domaine. */
export function domaineEquipe(brut: string): string {
  const d = brut.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return d.includes('.') ? d : `${d}.cloudflareaccess.com`;
}

async function clesPubliques(domaine: string, forcer = false): Promise<Cle[]> {
  if (!forcer && cles && cles.domaine === domaine && Date.now() - cles.lues < 3600_000) return cles.liste;
  const rep = await fetch(`https://${domaine}/cdn-cgi/access/certs`);
  if (!rep.ok) throw new Error(`clés Access illisibles (${rep.status})`);
  const json = (await rep.json()) as { keys?: Cle[] };
  cles = { domaine, liste: json.keys ?? [], lues: Date.now() };
  return cles.liste;
}

const base64url = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

/** Vérifie le jeton et renvoie l'e-mail, ou null s'il n'est pas valable. */
export async function emailDuJeton(jeton: string, equipe: string, audience?: string): Promise<string | null> {
  const parties = jeton.split('.');
  if (parties.length !== 3) return null;
  let entete: { kid?: string; alg?: string };
  let charge: { email?: string; exp?: number; nbf?: number; iss?: string; aud?: string | string[] };
  try {
    entete = JSON.parse(new TextDecoder().decode(base64url(parties[0])));
    charge = JSON.parse(new TextDecoder().decode(base64url(parties[1])));
  } catch {
    return null;
  }
  if (entete.alg !== 'RS256') return null;
  const domaine = domaineEquipe(equipe);
  if (charge.iss && charge.iss.replace(/\/$/, '') !== `https://${domaine}`) return null;
  const maintenant = Date.now() / 1000;
  if (!charge.exp || charge.exp < maintenant - 30) return null;
  if (charge.nbf && charge.nbf > maintenant + 30) return null;
  if (audience) {
    const aud = Array.isArray(charge.aud) ? charge.aud : [charge.aud];
    if (!aud.includes(audience)) return null;
  }
  let liste = await clesPubliques(domaine);
  let cle = liste.find((k) => k.kid === entete.kid);
  if (!cle) {
    liste = await clesPubliques(domaine, true); // clés renouvelées
    cle = liste.find((k) => k.kid === entete.kid);
  }
  if (!cle) return null;
  const publique = await crypto.subtle.importKey('jwk', cle, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publique,
    base64url(parties[2]),
    new TextEncoder().encode(`${parties[0]}.${parties[1]}`)
  );
  return ok && charge.email ? charge.email.toLowerCase() : null;
}
