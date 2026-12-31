// Build the site: put the newest published release into the template and
// write dist/index.html, and turn the manuscript exports in story/ into
// dist/story.json for the Story pages. Vercel runs this on every deployment.
//
// The site data is the newest release saved by the admin's Publish button
// (public.releases). Edits that have not been published never reach the
// site. If the database cannot be reached, the build uses the copy kept in
// data/codex.json. It needs no keys.

import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { buildStory, buildStoryFrom, groupOfKind } from './story-lib.mjs';
import { buildTiles, buildScan } from './tiles.mjs';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './codex-lib.mjs';
import { build as esbuild } from 'esbuild';

async function newestRelease() {
  if (process.env.CODEX_OFFLINE) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/releases?select=id,created_at,data&order=id.desc&limit=1`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(res.status + ' ' + (await res.text()));
    return (await res.json())[0] || null;
  } catch (e) {
    console.warn('Could not read the newest release, using data/codex.json: ' + e.message);
    return null;
  }
}
const release = await newestRelease();
const codex = release ? release.data : JSON.parse(await readFile(new URL('../data/codex.json', import.meta.url), 'utf8'));
const { META, DATA, MAP, STORY, FACTIONS = [] } = codex;
console.log(release ? `Using release ${release.id} of ${release.created_at}.` : 'Using data/codex.json.');

// The River Vistula: geography, not story data, so it lives in content/
// rather than the database. Drawn under everything else on every map.
const VISTULA = JSON.parse(await readFile(new URL('../content/vistula.json', import.meta.url), 'utf8'));
MAP.lines.unshift({ k: 'riv', n: VISTULA.name, c: VISTULA.coordinates });

// JSON that is safe inside a <script> element.
const LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
const js = (v) => JSON.stringify(v).replace(/</g, '\\u003c').split(LS).join('\\u2028').split(PS).join('\\u2029');

// Home page copy, editable without touching layout code.
// From the release when it carries it (the admin's Home page editor), else
// from content/home.json.
const HOME = codex.HOME || JSON.parse(await readFile(new URL('../content/home.json', import.meta.url), 'utf8'));
// The Listen section on the Story page: links and the audiobook download.
const LISTEN = JSON.parse(await readFile(new URL('../content/listen.json', import.meta.url), 'utf8'));
// The EPUB download on the Story page.
const EBOOK = JSON.parse(await readFile(new URL('../content/ebook.json', import.meta.url), 'utf8'));
// The home page's Podcast card opens Listen. A link set on the card in the
// admin takes over from this.
for (const c of HOME.portal.cards) if (c.key === 'podcast' && !c.href) Object.assign(c, { href: '#listen', status: '' });
const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// The live address, for share images (they need a full address).
const SITE = 'https://www.thesyrenprotocols.com';

// A standard page shell, with the site name in the title and sharing tags.
const head =
  // Dark by default. A reader who picks light with the header button keeps it
  // (template.html saves the choice); set here, before anything is drawn.
  '<!doctype html>\n<html lang="en-GB" data-theme="dark">\n<meta charset="utf-8">\n' +
  '<script>try{if(localStorage.getItem("syren-theme")==="light")document.documentElement.dataset.theme="light"}catch(e){}</script>\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
  `<meta name="description" content="${attr(HOME.site.description)}">\n` +
  `<meta name="application-name" content="${attr(HOME.site.title)}">\n` +
  `<meta property="og:type" content="website">\n` +
  `<meta property="og:site_name" content="${attr(HOME.site.title)}">\n` +
  `<meta property="og:title" content="${attr(HOME.site.title)}">\n` +
  `<meta property="og:description" content="${attr(HOME.site.description)}">\n` +
  `<meta name="twitter:card" content="summary">\n` +
  `<meta name="twitter:title" content="${attr(HOME.site.title)}">\n` +
  `<meta name="twitter:description" content="${attr(HOME.site.description)}">\n` +
  // Brand icons (reference/handover/BRAND_BRIEF.md): favicon, home screen, share image.
  '<link rel="icon" href="/favicon.ico" sizes="32x32">\n' +
  '<link rel="icon" type="image/png" sizes="32x32" href="/brand/syren-icon-dark-32.png">\n' +
  '<link rel="icon" type="image/png" sizes="16x16" href="/brand/syren-icon-dark-16.png">\n' +
  '<link rel="apple-touch-icon" href="/brand/syren-icon-dark-180.png">\n' +
  '<link rel="manifest" href="/site.webmanifest">\n' +
  '<meta name="theme-color" content="#0a0a0a">\n' +
  `<meta property="og:image" content="${SITE}/brand/syren-icon-green-512.png">\n` +
  `<meta name="twitter:image" content="${SITE}/brand/syren-icon-green-512.png">\n`;

// Home page tile graphics: maps generated from the map data; the Dendron and
// the Waterline are fixed drawings kept in assets/tiles.
const TILES = {
  ...buildTiles(MAP),
  ...buildScan(MAP),
  dendron: await readFile(new URL('../assets/tiles/dendron.svg', import.meta.url), 'utf8'),
  waterline: await readFile(new URL('../assets/tiles/waterline.svg', import.meta.url), 'utf8'),
};

const template = await readFile(new URL('../template.html', import.meta.url), 'utf8');
const html =
  head +
  template
    .replace('/*DATA*/', () => js(DATA))
    .replace('/*META*/', () => js(META))
    .replace('/*MAP*/', () => js(MAP))
    .replace('/*STORY*/', () => js(STORY))
    .replace('/*FACTIONS*/', () => js(FACTIONS))
    .replace('/*TILES*/', () => js(TILES))
    .replace('/*HOME*/', () => js(HOME))
    .replace('/*LISTEN*/', () => js(LISTEN))
    .replace('/*EBOOK*/', () => js(EBOOK))
    .replace(/<title>[^<]*<\/title>/, () => `<title>${attr(HOME.site.title)}</title>`);

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
// Portrait images for the home page (the Key Characters placeholder).
await mkdir(new URL('../dist/portraits/', import.meta.url), { recursive: true });
for (const f of await readdir(new URL('../assets/portraits/', import.meta.url)))
  await copyFile(new URL('../assets/portraits/' + f, import.meta.url), new URL('../dist/portraits/' + f, import.meta.url));
// The street map's software (MapLibre GL), served from the site itself and
// loaded only when a map is on screen. Its worker file must sit beside it.
await mkdir(new URL('../dist/vendor/maplibre/', import.meta.url), { recursive: true });
for (const f of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs', 'maplibre-gl.css'])
  await copyFile(new URL('../node_modules/maplibre-gl/dist/' + f, import.meta.url), new URL('../dist/vendor/maplibre/' + f, import.meta.url));
await writeFile(new URL('../dist/index.html', import.meta.url), html);

// The book cover (the Story page). The release's book copy names it; a
// Media library file or a full address can be used instead.
await mkdir(new URL('../dist/book/', import.meta.url), { recursive: true });
for (const f of await readdir(new URL('../assets/book/', import.meta.url)))
  await copyFile(new URL('../assets/book/' + f, import.meta.url), new URL('../dist/book/' + f, import.meta.url));
// Brand icons and the web manifest.
await mkdir(new URL('../dist/brand/', import.meta.url), { recursive: true });
for (const f of await readdir(new URL('../assets/brand/', import.meta.url)))
  await copyFile(new URL('../assets/brand/' + f, import.meta.url), new URL((f === 'favicon.ico' ? '../dist/' : '../dist/brand/') + f, import.meta.url));
await writeFile(new URL('../dist/site.webmanifest', import.meta.url), JSON.stringify({
  name: HOME.site.title, short_name: 'Syren', start_url: '/', display: 'standalone',
  background_color: '#0a0a0a', theme_color: '#0a0a0a',
  icons: [192, 512].map((n) => ({ src: `/brand/syren-icon-dark-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
}, null, 1));
// Which release the site shows, so the admin can tell when a publish is live.
const saved = await readFile(new URL('../data/release.json', import.meta.url), 'utf8').then(JSON.parse).catch(() => ({ id: null }));
await writeFile(new URL('../dist/release.json', import.meta.url),
  JSON.stringify(release ? { id: release.id, created_at: release.created_at } : saved));

// The Constellation view (3D graph of the entries): three.js and
// 3d-force-graph in one file, loaded only when the view opens.
await esbuild({
  entryPoints: [new URL('./constellation-entry.mjs', import.meta.url).pathname],
  bundle: true, format: 'esm', minify: true, target: 'es2020', logLevel: 'warning',
  outfile: new URL('../dist/vendor/constellation/graph.mjs', import.meta.url).pathname,
});

// The admin at /admin: one page plus the Supabase client library.
await mkdir(new URL('../dist/admin/', import.meta.url), { recursive: true });
for (const f of await readdir(new URL('../admin/', import.meta.url)))
  await copyFile(new URL('../admin/' + f, import.meta.url), new URL('../dist/admin/' + f, import.meta.url));
await copyFile(new URL('../node_modules/@supabase/supabase-js/dist/umd/supabase.js', import.meta.url),
  new URL('../dist/admin/supabase.js', import.meta.url));
await copyFile(new URL('../node_modules/marked/lib/marked.umd.js', import.meta.url), new URL('../dist/admin/marked.js', import.meta.url));
console.log(`Built dist/index.html: ${DATA.length} entries, ${MAP.pts.length} map points, ${html.length} bytes.`);

// The Story view's source: the release's Story text when it carries it (the
// admin's Story editor), else story/manuscript.md (Markdown, one "## "
// heading per section) and story/back-cover.md.
const read = (path) => readFile(new URL('../' + path, import.meta.url), 'utf8');
const story = codex.STORY_TEXT && codex.BOOK
  ? buildStoryFrom({
      book: codex.BOOK,
      parts: STORY.sections.map((s) => ({ slug: s.s, title: s.t, group: groupOfKind(s.k), md: codex.STORY_TEXT[s.s], pl: (codex.STORY_TEXT_PL || {})[s.s] })),
    })
  : buildStory({ manuscript: await read('story/manuscript.md'), backCover: await read('story/back-cover.md') });
await writeFile(new URL('../dist/story.json', import.meta.url), JSON.stringify(story));
console.log(`Built dist/story.json: ${story.pages.length} pages, from ${codex.STORY_TEXT ? 'the release' : 'story/manuscript.md'}.`);
