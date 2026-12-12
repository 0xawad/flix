// UI preview server: serves public/ with canned /api responses, so the client
// can be worked on without a TMDB key or Wrangler. Not a substitute for
// `npm run dev`, which runs the real Pages Functions.
//
//   node scripts/preview.js [port]

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const port = Number(process.argv[2]) || 8788;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

const OVERVIEW = 'A sample overview that runs long enough to show how the layout clamps text across two or three lines on every screen size, without telling you anything about the plot.';

// [id, type, title, date, poster, backdrop, rating]
const TITLES = [
  [27205, 'movie', 'Inception', '2010-07-15', '/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg', '/s3TBrRGB1iav7gFOCNx3H31MoES.jpg', 8.4],
  [1396, 'tv', 'Breaking Bad', '2008-01-20', '/ggFHVNu6YYI5L9pCfOacjizRGt.jpg', '/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg', 8.9],
  [157336, 'movie', 'Interstellar', '2014-11-05', '/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg', '/xJHokMbljvjADYdit5fK5VQsXEG.jpg', 8.5],
  [550, 'movie', 'Fight Club', '1999-10-15', '/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg', '/hZkgoQYus5vegHoetLkCJzb17zJ.jpg', 8.4],
  [1399, 'tv', 'Game of Thrones', '2011-04-17', '/1XS1oqL89opfnbLl8WnZY1O1uJx.jpg', '/suopoADq0k8YZr4dQXcU6pToj6s.jpg', 8.5],
  [155, 'movie', 'The Dark Knight', '2008-07-16', '/qJ2tW6WMUDux911r6m7haRef0WH.jpg', '/nMKdUUepR0i5zn0y1T4CsSB5chy.jpg', 8.5],
  [66732, 'tv', 'Stranger Things', '2016-07-15', '/49WJfeN0moxb9IPfGn8AIqMGskD.jpg', '/56v2KjBlU4XaOv9rVYEQypROD7P.jpg', 8.6],
  [603, 'movie', 'The Matrix', '1999-03-31', '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg', '/fNG7i7RqMErkcqhohV2a6cV1Ehy.jpg', 8.2],
  [496243, 'movie', 'Parasite', '2019-05-30', '/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg', '/TU9NIjwzjoKPwQHoHshkFcQUCG.jpg', 8.5],
  [680, 'movie', 'Pulp Fiction', '1994-09-10', '/d5iIlFn5s0ImszYzBPb8JPIfbXD.jpg', '/suaEOtk1N1sgg2MTM7oZd2cfVp3.jpg', 8.5],
  [278, 'movie', 'The Shawshank Redemption', '1994-09-23', '/q6y0Go1tsGEsmtFryDOJo3dEmqu.jpg', '/kXfqcdQKsToO0OUXHcrrNCHDBzO.jpg', 8.7],
  [238, 'movie', 'The Godfather', '1972-03-14', '/3bhkrj58Vtu7enYsRolD1fZdja1.jpg', '/tmU7GeKVybMWFButWEGl2M4GeiP.jpg', 8.7],
  [129, 'movie', 'Spirited Away', '2001-07-20', '/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg', '/6oaL4DP75yABrd5EbC4H2zq5ghc.jpg', 8.5],
  [475557, 'movie', 'Joker', '2019-10-01', '/udDclJoHjfjb8Ekgsd4FDteOkCU.jpg', '/n6bUvigpRFqSwmPp1m2YADdbRBc.jpg', 8.1],
  [94605, 'tv', 'Arcane', '2021-11-06', '/fqldf2t8ztc9aiwn3k6mlX3tvRT.jpg', '/rkB4LyZHo1NHXFEDHl9vSD9r1lI.jpg', 8.8],
  [99999001, 'movie', 'A Title With No Artwork and a Very Long Name', '2024-02-02', null, null, 0],
];

const listItem = ([id, media_type, title, date, poster_path, backdrop_path, vote_average]) => ({
  id,
  media_type,
  ...(media_type === 'tv' ? { name: title, first_air_date: date } : { title, release_date: date }),
  poster_path,
  backdrop_path,
  vote_average,
  overview: OVERVIEW,
});

const list = (items) => ({ page: 1, total_pages: 1, results: items.map(listItem) });

function details(type, id) {
  const row = TITLES.find((t) => t[0] === id && t[1] === type);
  if (!row) return null;
  const { overview, ...base } = listItem(row);
  delete base.media_type;
  const common = { ...base, overview: `${overview} ${overview}`, tagline: 'A sample tagline.', genres: ['Drama', 'Thriller', 'Mystery'] };
  if (type === 'movie') return { ...common, runtime: 148 };
  return {
    ...common,
    last_air_date: '2019-05-19',
    status: 'Ended',
    number_of_seasons: 3,
    seasons: [1, 2, 3].map((n) => ({ season_number: n, name: `Season ${n}`, episode_count: 8 })),
  };
}

const season = (num) => ({
  season_number: num,
  episodes: Array.from({ length: 8 }, (_, i) => ({
    episode_number: i + 1,
    name: i === 3 ? 'An episode whose name is long enough that it has to be cut off' : `Sample episode ${i + 1}`,
    air_date: num === 3 && i > 5 ? '2099-01-01' : `201${num}-04-${String(i + 10)}`,
    runtime: 42 + i,
    still_path: null,
    overview: i % 3 === 2 ? '' : OVERVIEW,
  })),
});

function api(url) {
  const path = url.pathname;
  let m;
  if (path === '/api/trending') {
    const type = url.searchParams.get('type');
    return list(type ? TITLES.filter((t) => t[1] === type) : TITLES);
  }
  if (path === '/api/search') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    return list(TITLES.filter((t) => t[2].toLowerCase().includes(q)));
  }
  if (path === '/api/discover') {
    // Two pages, so "Load more" can be tried; a 9+ rating returns nothing.
    const page = Number(url.searchParams.get('page')) || 1;
    const type = url.searchParams.get('type');
    const rows = url.searchParams.get('rating') === '9' ? [] : TITLES.filter((t) => t[1] === type);
    const items = page === 1 ? rows : rows.map(([id, kind, title, ...rest]) => [id + 1e6, kind, `${title} II`, ...rest]);
    return { ...list(items), page, total_pages: 2 };
  }
  if ((m = path.match(/^\/api\/tv\/(\d+)\/season\/(\d+)$/))) return season(Number(m[2]));
  if ((m = path.match(/^\/api\/(movie|tv)\/(\d+)$/))) return details(m[1], Number(m[2]));
  return null;
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    const data = api(url);
    res.writeHead(data ? 200 : 404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(data || { error: 'Not found' }));
    return;
  }

  // No service worker here: it would serve stale CSS and JS between edits.
  const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^[/\\]+/, '');
  if (rel === 'sw.js' || rel.includes('..')) {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(join(root, rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, () => console.log(`Flix UI preview with sample data: http://localhost:${port}`));
