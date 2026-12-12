import { checkApiKey, jsonResponse, tmdbFetch, validateInt, shapes } from '../../lib/tmdb.js';

const TYPES = new Set(['movie', 'tv']);
const MIN_YEAR = 1900;

// TMDB names the date fields differently per type.
const FIELDS = {
  movie: { year: 'primary_release_year', date: 'primary_release_date' },
  tv: { year: 'first_air_date_year', date: 'first_air_date' },
};

// Each sort carries the vote floor that keeps it meaningful: without one,
// "top rated" is a list of titles with a single 10/10 vote, and "newest" is
// mostly entries nobody has seen.
const SORTS = {
  popular: () => ({ sort_by: 'popularity.desc' }),
  rating: () => ({ sort_by: 'vote_average.desc', 'vote_count.gte': 300 }),
  newest: (f, today) => ({ sort_by: `${f.date}.desc`, [`${f.date}.lte`]: today, 'vote_count.gte': 20 }),
};

// GET /api/discover?type=movie|tv&genre=&year=&rating=&sort=popular|rating|newest&page=
export async function onRequest(context) {
  const { request, env } = context;

  const keyErr = checkApiKey(env);
  if (keyErr) return keyErr;

  const q = new URL(request.url).searchParams;
  const bad = (what) => jsonResponse({ error: `Invalid ${what}` }, 400);

  const type = q.get('type');
  if (!TYPES.has(type)) return bad('type');
  const fields = FIELDS[type];

  const sort = q.get('sort') || 'popular';
  if (!Object.hasOwn(SORTS, sort)) return bad('sort');

  const today = new Date().toISOString().slice(0, 10);
  const params = { include_adult: 'false', ...SORTS[sort](fields, today) };

  if (q.has('genre')) {
    const genre = validateInt(q.get('genre'), 99999);
    if (!genre) return bad('genre');
    params.with_genres = genre;
  }

  if (q.has('year')) {
    const year = validateInt(q.get('year'), Number(today.slice(0, 4)) + 1);
    if (!year || year < MIN_YEAR) return bad('year');
    params[fields.year] = year;
  }

  if (q.has('rating')) {
    const rating = validateInt(q.get('rating'), 9);
    if (!rating) return bad('rating');
    params['vote_average.gte'] = rating;
    // A rating filter needs enough votes behind it to mean anything.
    params['vote_count.gte'] = Math.max(params['vote_count.gte'] || 0, 50);
  }

  const page = q.has('page') ? validateInt(q.get('page'), 500) : 1;
  if (!page) return bad('page');
  params.page = page;

  // Sorted keys, so the same filters always hit the same edge-cache entry.
  const query = Object.keys(params).sort().map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
  return tmdbFetch(`/discover/${type}?${query}`, env, {
    ttl: 3600,
    shape: (d) => shapes.list(d, type),
    ctx: context,
  });
}
