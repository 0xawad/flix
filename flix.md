# Flix — Architecture

A static single-page app on **Cloudflare Pages**. **Pages Functions** proxy TMDB for search and metadata. Playback happens in a third-party embed iframe.

```
browser ──► Pages (public/)          static HTML/CSS/JS
   │
   └──────► /api/*  ─► functions/api/_middleware.js ─► route function ─► lib/tmdb.js ─► TMDB
                         method / origin / rate limit       validation       edge cache + trim
```

## Layout

| Path | Purpose |
|------|---------|
| `public/index.html` | Markup for the three views (results, TV, player) |
| `public/js/app.js` | All client logic: router, views, player, Continue watching |
| `public/css/style.css` | Styles |
| `public/_headers` | Security headers and CSP for static assets |
| `public/manifest.webmanifest` | Web app manifest (name, colors, icons) so phones can install Flix |
| `public/sw.js` | Service worker: offline app shell; never touches `/api/*` or third-party requests |
| `public/icons/` | App icons. `icon.svg` is the source; `node scripts/build-icons.js` renders the PNGs |
| `functions/api/_middleware.js` | Runs before every `/api/*` request |
| `functions/api/**` | One file per route (file-based routing) |
| `lib/tmdb.js` | TMDB auth, fetch, error mapping, response shaping, edge cache |
| `scripts/preview.js` | `npm run preview`: serves `public/` with sample `/api` data, for UI work without a TMDB key |
| `test/` | `node:test` suite for `lib/` and `functions/` (`npm test`) |

## API

All routes are `GET`, return trimmed JSON, and are cached at the edge (`caches.default`) and in the browser.

| Route | TMDB endpoint | Cache |
|-------|---------------|-------|
| `/api/trending` | `/trending/all/week` | 1 h |
| `/api/search?q=&page=` | `/search/multi` | 10 min |
| `/api/discover?type=&genre=&year=&rating=&sort=&page=` | `/discover/movie` · `/discover/tv` | 1 h |
| `/api/movie/:id` | `/movie/:id` | 6 h |
| `/api/tv/:id` | `/tv/:id` | 6 h |
| `/api/tv/:id/season/:n` | `/tv/:id/season/:n` | 6 h |

Errors are always JSON: `400` for invalid input, `404` for unknown routes or titles, `405` for anything but GET/HEAD, `403` for cross-site browser requests, `429` when rate-limited, and `502`/`503` when TMDB fails. TMDB's raw error bodies are never passed through.

### Middleware (`functions/api/_middleware.js`)
1. Allows only `GET`/`HEAD`.
2. Rejects cross-site browser requests, based on `Sec-Fetch-Site` and `Origin`.
3. Rate-limits per client IP: 30/min for search, 120/min for everything else. It uses the `RATE_LIMITER` binding if one is bound, and otherwise a best-effort in-isolate counter. A Cloudflare WAF rate-limiting rule on `/api/` is the real backstop.
4. Converts the SPA fallback (HTML) into a JSON 404 and catches thrown errors as a JSON 500.
5. If Turnstile is configured, requires a valid session cookie on every route except `POST /api/session`. Requests without one get `401 { challenge: <site key> }`.
6. Adds `CSP: default-src 'none'`, `nosniff`, `no-referrer` and CORP, with `no-store` on non-200 responses.

### Turnstile sessions (`lib/session.js`, `functions/api/session.js`)
On a `401` with `challenge`, the client loads Turnstile, renders the widget in an overlay, and POSTs the token to `/api/session`. The server checks it with Turnstile's `siteverify` and sets `flix_s=<exp>.<HMAC>` (HttpOnly, Secure, SameSite=Strict, `Path=/api`, 12 h). After that, the client retries the original request. Enforcement is off unless both `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` are set. The HMAC key comes from `SESSION_SECRET` if set, and otherwise from the Turnstile secret.

### TMDB auth (`lib/tmdb.js`)
`TMDB_API_KEY` can be a v4 Read Access Token (a JWT, sent as `Authorization: Bearer`) or a legacy v3 key (sent as `?api_key=`). The key never reaches the client or the cache keys.

## Client

### Views
- **Home**: a hero that cycles through the week's top five titles (thumbnails pick one; hovering pauses it; it doesn't auto-advance under reduced motion), then Continue watching, a ranked Top 10, Popular movies and Popular series as horizontal rows.
- **Search**: a poster grid with "Load more", and All / Movies / Series filters when the results mix both kinds.
- **Movies / Series**: a poster grid from `/api/discover` with genre, year, rating and sort filters and "Load more". The filters live in the URL. "Top rated" and "Newest" carry a minimum vote count server-side, so they don't fill with obscure entries.
- **Title page** (movies and series): backdrop, poster, rating, year, runtime or season count, genres and overview. The play button says "Continue S·E" when you've already started a series. Series get season pills and an episode list with thumbnails, and upcoming episodes show "Airs …".
- **Player**: a theater-style 16:9 frame, server switcher, Next episode (button or `N`), and the season's episodes underneath.

### Routing
Everything comes from the URL hash. `onRoute()` (on `hashchange`) parses it and renders the matching view. Links are real anchors. Switching seasons and episodes uses `location.replace`, so Back always leaves the player or title page.

| Hash | View |
|------|------|
| `#/` | Home |
| `#/search/{query}` | Search results |
| `#/movies` · `#/series`, with optional `?genre=&year=&rating=&sort=` | Browse |
| `#/movie/{id}` | Movie title page |
| `#/tv/{id}` · `#/tv/{id}/season/{n}` | Series title page |
| `#/movie/{id}/watch` | Movie player |
| `#/tv/{id}/watch/{season}/{episode}` | Episode player |

API responses are memoized for the page's lifetime (`api()`), and hovering a card prefetches its details. Scroll positions are restored on back and forward. The top bar links Home, Movies and Series; on phones the same links are a bottom tab bar. Keyboard: `/` focuses search, `Esc` goes back, and `N` plays the next episode.

### Player
- Sources are ordered by playback speed and reliability: **VidFast**, **CineSrc**, **VidRock**, **VidZee** and **VidNest**. Each builds its embed URL from TMDB ids, autoplays, and is themed to the app accent where the provider supports it.
- **CineSrc** runs in a sandboxed iframe, which blocks its pop-ups and top-level redirects while keeping playback and fullscreen. Providers that need unsandboxed storage stay unsandboxed.
- The chosen server is remembered in `localStorage` under `flix:source`, so it survives reloads and follows the viewer from title to title.
- Each load inserts a **fresh iframe** (`setPlayerSrc`), because changing an existing iframe's `src` adds a browser-history entry and breaks Back. Leaving the player removes the iframe.

### Install as an app
The topbar's **Install** button only shows when installing is possible and Flix isn't already running as an installed app. On Chromium browsers (Android and desktop) it opens the native install dialog from `beforeinstallprompt`. iOS has no install API, so on iPhone and iPad it opens a sheet with the Share → Add to Home Screen steps. Once installed, Flix runs full screen, so the layout pads for the notch and home indicator with `env(safe-area-inset-*)`.

The service worker loads pages network-first, falling back to the cached shell when offline. It serves the `?v=`-versioned CSS and JS cache-first and drops old versions, and refreshes other same-origin files in the background. `/sw.js` is served with `Cache-Control: no-cache` so updates reach users right away.

### Continue watching
Stored in `localStorage` under `flix:history`. It keeps up to 20 entries, one per movie or series, and a series remembers its latest episode. It's per browser, and nothing is sent to the server.

## Asset versioning
The zone sends static files with a long browser `max-age`. So `index.html` loads `style.css?v=<hash>` and `app.js?v=<hash>`, where the hash covers the file's contents. After changing CSS or JS, run `npm run version-assets`. CI (`npm run check`) fails if a version is out of date.

## Deploy
Pushing to `main` deploys to production on Cloudflare Pages. Other branches get preview deployments. CI (`.github/workflows/ci.yml`) syntax-checks the client and runs `npm test` on every push and PR.

Required environment variable: `TMDB_API_KEY`. Optional: `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY`, `SESSION_SECRET`, and the `RATE_LIMITER` binding.

## Not done yet
- Self-hosted fonts.
- Splitting `app.js` into ES modules.
- Per-source iframe sandbox and referrer tuning, which needs testing against each embed.
