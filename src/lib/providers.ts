/**
 * Map services, swappable from Vercel settings (no code change). The defaults are OpenStreetMap's free
 * community servers, which don't allow heavy or paywalled commercial use: before charging at scale, point
 * these at a paid provider that speaks the same API.
 *
 *  ROUTING_URL        OSRM-compatible routing base, e.g. a hosted OSRM. Default: the OSRM demo server.
 *  ROUTING_QUERY      extra query string for every routing call, e.g. "access_token=…"
 *  GEOCODER_URL       Nominatim-compatible search base, e.g. https://us1.locationiq.com/v1. Default: nominatim.openstreetmap.org
 *  GEOCODER_QUERY     extra query string for every search, e.g. "key=…"
 *  NEXT_PUBLIC_MAP_TILES        tile URL template with {z}/{x}/{y}, e.g. https://api.maptiler.com/maps/streets/{z}/{x}/{y}.png?key=…
 *  NEXT_PUBLIC_MAP_ATTRIBUTION  credit line the tile provider requires
 */
const join = (base: string, path: string, extra: string) => {
  const url = `${base.replace(/\/+$/, '')}${path}`;
  const q = extra.replace(/^[?&]+/, '');
  return q ? `${url}${url.includes('?') ? '&' : '?'}${q}` : url;
};

export const routingUrl = (path: string) => join(process.env.ROUTING_URL || 'https://router.project-osrm.org', path, process.env.ROUTING_QUERY || '');
export const geocoderUrl = (path: string) => join(process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org', path, process.env.GEOCODER_QUERY || '');

// Read in the browser: Next.js fills these in at build time.
export const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const TILE_CREDIT = process.env.NEXT_PUBLIC_MAP_ATTRIBUTION || '© OpenStreetMap contributors';
export const tileUrl = (z: number, x: number, y: number) => TILE_URL.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
