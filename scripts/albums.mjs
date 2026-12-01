#!/usr/bin/env node
// Add, remove and reorder albums in data/site.json. No dependencies.
//
//   node scripts/albums.mjs                 open the album manager in the browser (http://localhost:4342)
//   node scripts/albums.mjs list
//   node scripts/albums.mjs add --title "Ana & Ben" --category weddings --type Wedding \
//        --venue "Fort Canning Park" --photos public/photos/ana-ben        (a folder, or a .txt of URLs)
//   node scripts/albums.mjs photos <slug> --photos public/photos/ana-ben-more   add photos to an album
//        (add --replace to swap the whole set instead of adding to it)
//   node scripts/albums.mjs remove <slug>
//   node scripts/albums.mjs landing <slug> on|off     show or hide it on the landing page
//   node scripts/albums.mjs move <slug> <position>    1 = first
//   node scripts/albums.mjs top <slug> <n> <n> <n>     the album's top 3 by photo number (1 = its first photo), in order:
//        first, main, last. The landing page shows them; the main one becomes the cover. `top <slug> clear` undoes it.
//   node scripts/albums.mjs cloud [<slug>]            copy an album's photos (or every album's) to Cloudinary
//   node scripts/albums.mjs publish                   put the album changes on the live site (the Publish button)
//
// Photos and Cloudinary: once .env holds your CLOUDINARY_URL (see scripts/cloudinary.mjs), photos added with `add` or
// `photos` are uploaded there and the album keeps their Cloudinary addresses. Without it they stay as given (a
// project folder or web addresses). `cloud` moves what is already in data/site.json, including the stand-ins still
// on the old site's servers.
//
// Publishing: every change saves only to data/site.json on this Mac. Publish commits that one file and pushes it to
// GitHub; Vercel (once the repo is imported there) puts each push live in about a minute. Nothing else in the project
// is committed by it.
//
// Every change first copies the current file to data/site.backup.json, so the last change can be undone
// with: cp data/site.backup.json data/site.json
import { readFileSync, writeFileSync, copyFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec, execFile } from 'node:child_process';
import { cloudConfig, toCloud, isCloud } from './cloudinary.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'site.json');
const BACKUP = join(ROOT, 'data', 'site.backup.json');
const IMG = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);

const load = () => JSON.parse(readFileSync(FILE, 'utf8'));
const save = (d) => { copyFileSync(FILE, BACKUP); writeFileSync(FILE, JSON.stringify(d, null, 2) + '\n'); };
const slugify = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fail = (m) => { throw new Error(m); };
const CLOUD = cloudConfig(ROOT);
const say = (m) => console.log(m);
/** With Cloudinary set up, upload the photos and use their addresses; without it, keep them as they are. */
const upload = (list, slug) => (CLOUD ? toCloud(CLOUD, ROOT, list, slug, say) : list);

/** A folder inside the project (photos sorted by name), a .txt of URLs, or a list of URLs/paths. */
function readPhotos(src) {
  if (!src) return [];
  if (Array.isArray(src)) return src.map((s) => s.trim()).filter(Boolean);
  const abs = join(ROOT, src);
  if (existsSync(abs) && statSync(abs).isDirectory()) {
    return readdirSync(abs).filter((f) => IMG.has(extname(f).toLowerCase()))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((f) => '/' + relative(ROOT, join(abs, f)).split('\\').join('/'));
  }
  if (existsSync(abs)) return readPhotos(readFileSync(abs, 'utf8').split('\n'));
  return readPhotos(String(src).split(/[\n,]/));
}

async function add(d, o) {
  const title = (o.title || '').trim() || fail('An album needs a title.');
  const category = o.category || 'weddings';
  d.categories.some((c) => c.slug === category)
    || fail(`Unknown category "${category}". Use one of: ${d.categories.map((c) => c.slug).join(', ')}.`);
  let slug = slugify(o.slug || title) || fail('Could not make a web address from that title.');
  if (d.albums.some((a) => a.slug === slug)) slug += '-' + slugify(o.type || category);
  d.albums.some((a) => a.slug === slug) && fail(`An album called "${slug}" already exists.`);
  const photos = await upload(readPhotos(o.photos), slug);
  const venues = (o.venue || '').split(/\s*[;,]\s*/).filter(Boolean);
  const cover = o.cover || photos[0] || null;
  const album = {
    slug, title, category,
    type: o.type || d.categories.find((c) => c.slug === category).label.replace(/s$/, ''),
    hero: o.hero || cover, focus: o.focus || '50% 40%',
    venue: venues.join(', ') || null, venues,
    date: o.date || null, count: photos.length,
    selected: o.landing === true || o.landing === 'on' || o.landing === 'true',
    story: o.story || null, accentFallback: null,
    cover, featured: photos.filter((p) => p !== cover).slice(0, 2),
    photos, chapters: [],
  };
  d.albums.unshift(album); // newest first
  return album;
}
const find = (d, slug) => d.albums.find((a) => a.slug === slug) || fail(`No album called "${slug}".`);
/** Add photos to an album that already exists (or, with replace, swap its whole set). Photos already in it are skipped. */
async function addPhotos(d, slug, src, replace) {
  const a = find(d, slug); let incoming = readPhotos(src);
  const bad = incoming.find((p) => !/^https?:\/\//.test(p) && !existsSync(join(ROOT, p)));
  bad && fail(`"${bad}" is not a web address, and there is no folder or file with that name in the project.`);
  incoming.length || fail('No photos found. Give a folder inside the project, or one photo address per line.');
  incoming = await upload(incoming, a.slug);
  const before = replace ? [] : a.photos;
  const fresh = [...new Set(incoming)].filter((p) => !before.includes(p));
  if (replace) a.chapters = [];
  a.photos = [...before, ...fresh]; a.count = a.photos.length;
  if (!a.cover) a.cover = a.photos[0];
  if (!a.featured?.length) a.featured = a.photos.filter((p) => p !== a.cover).slice(0, 2);
  return { album: a, added: fresh.length };
}
/** Copy an album's photos to Cloudinary: every photo field (cover, hero, trio, featured, photos) gets the new address. */
async function cloud(d, slug) {
  CLOUD || fail('Cloudinary is not set up yet: copy .env.example to .env and paste your CLOUDINARY_URL into it.');
  const a = find(d, slug);
  const all = [...new Set([a.cover, a.hero, ...(a.trio || []), ...(a.featured || []), ...a.photos].filter((p) => p && !isCloud(p)))];
  if (!all.length) return { album: a, moved: 0 };
  say(`${a.title}: ${all.length} photos to copy`);
  const moved = await toCloud(CLOUD, ROOT, all, a.slug, say);
  const map = new Map(all.map((p, i) => [p, moved[i]])), swap = (p) => map.get(p) || p;
  a.cover = swap(a.cover); a.hero = swap(a.hero);
  if (a.trio) a.trio = a.trio.map(swap);
  a.featured = (a.featured || []).map(swap); a.photos = a.photos.map(swap);
  return { album: a, moved: all.length };
}
/** The album's top 3, in order (first, main, last): the landing page's three, the main one as cover and hero.
 *  An empty list clears them, and the site falls back to the cover and featured photos. */
function top(d, slug, picks) {
  const a = find(d, slug);
  if (!picks.length) { delete a.trio; return a; }
  picks.length === 3 || fail('Pick exactly three photos: first, main and last.');
  new Set(picks).size === 3 || fail('Pick three different photos.');
  picks.forEach((p) => a.photos.includes(p) || fail('That photo is not in this album.'));
  a.trio = picks; a.cover = picks[1]; a.hero = picks[1]; a.featured = [picks[0], picks[2]];
  return a;
}
// ---------------------------------------------------------------- publishing (data/site.json only)
const git = (...a) => new Promise((done) => execFile('git', a, { cwd: ROOT }, (err, out, errOut) => done({ ok: !err, out: `${out}${errOut}`.trim() })));
/** Album changes not yet on GitHub: an edited site.json, or an album commit made but not pushed. */
async function unpublished() {
  const changed = (await git('status', '--porcelain', '--', 'data/site.json')).out !== '';
  const ahead = await git('rev-list', '--count', '@{u}..HEAD');
  return changed || (ahead.ok && Number(ahead.out) > 0);
}
async function publish() {
  if ((await git('status', '--porcelain', '--', 'data/site.json')).out) {
    const when = new Date().toLocaleString('en-SG', { dateStyle: 'medium', timeStyle: 'short' });
    const c = await git('commit', '-m', `Albums updated (${when})`, '--', 'data/site.json');
    c.ok || fail(`Could not save the change: ${c.out.split('\n').pop()}`);
  }
  const ahead = await git('rev-list', '--count', '@{u}..HEAD');
  if (ahead.ok && Number(ahead.out) === 0) return 'Nothing new to publish: the live site already has every change.';
  const p = await git('push');
  p.ok || fail(`Saved on this Mac, but GitHub refused it: ${p.out.split('\n').pop()} Try again in a moment, or ask Claude.`);
  return 'Published. The live site updates in about a minute (once the repo is connected to Vercel).';
}

const remove = (d, slug) => { const a = find(d, slug); d.albums = d.albums.filter((x) => x !== a); return a; };
const landing = (d, slug, on) => { const a = find(d, slug); a.selected = on; return a; };
function move(d, slug, pos) {
  const a = find(d, slug);
  d.albums = d.albums.filter((x) => x !== a);
  d.albums.splice(Math.max(0, Math.min(d.albums.length, pos - 1)), 0, a);
  return a;
}

// ---------------------------------------------------------------- command line
const [cmd, ...rest] = process.argv.slice(2);
const flags = {}; const args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[i + 1]?.startsWith('--') || rest[i + 1] === undefined ? true : rest[++i];
  else args.push(rest[i]);
}
try {
  const d = load();
  if (cmd === 'list') {
    for (const [i, a] of d.albums.entries()) {
      console.log(`${String(i + 1).padStart(2)}  ${a.selected ? '●' : '○'}  ${a.slug.padEnd(28)} ${a.category.padEnd(9)} ${a.type.padEnd(14)} ${a.photos.length || a.count} photos`);
    }
    console.log('\n● = on the landing page');
  } else if (cmd === 'add') { const a = await add(d, flags); save(d); console.log(`Added "${a.title}" as ${a.slug} (${a.photos.length} photos).`); }
  else if (cmd === 'photos') { const r = await addPhotos(d, args[0], flags.photos, !!flags.replace); save(d); console.log(`${r.album.title}: ${r.added} added, ${r.album.photos.length} photos in all.`); }
  else if (cmd === 'remove') { const a = remove(d, args[0]); save(d); console.log(`Removed "${a.title}". Undo: cp data/site.backup.json data/site.json`); }
  else if (cmd === 'landing') { const a = landing(d, args[0], args[1] !== 'off'); save(d); console.log(`${a.title}: ${a.selected ? 'on' : 'off'} the landing page.`); }
  else if (cmd === 'move') { const a = move(d, args[0], Number(args[1]) || 1); save(d); console.log(`Moved "${a.title}" to position ${d.albums.indexOf(a) + 1}.`); }
  else if (cmd === 'top') {
    const a = find(d, args[0]);
    const picks = args[1] === 'clear' ? [] : args.slice(1).map((n) => a.photos[Number(n) - 1] || fail(`There is no photo ${n} in ${a.title} (it has ${a.photos.length}).`));
    top(d, a.slug, picks); save(d); console.log(picks.length ? `${a.title}: top 3 set (photos ${args.slice(1).join(', ')}).` : `${a.title}: top 3 cleared.`);
  }
  else if (cmd === 'cloud') {
    // one album at a time, saving after each, so a stop halfway keeps what was already copied
    for (const a of args[0] ? [find(d, args[0])] : [...d.albums]) {
      const r = await cloud(d, a.slug); save(d); say(r.moved ? `${r.album.title}: copied ${r.moved}.` : `${r.album.title}: already on Cloudinary.`);
    }
  }
  else if (cmd === 'publish') say(await publish());
  else if (!cmd || cmd === 'admin') serve();
  else fail(`Unknown command "${cmd}". Open this file to see the commands.`);
} catch (e) { console.error(e.message); process.exit(1); }

// ---------------------------------------------------------------- album manager (local only)
function serve() {
  const PORT = 4342;
  const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  createServer((req, res) => {
    // Local tool: only this machine may talk to it, and only from its own page.
    if (req.headers.host !== `localhost:${PORT}` && req.headers.host !== `127.0.0.1:${PORT}`) return json(res, 403, { error: 'Local only.' });
    if (req.method === 'GET' && req.url === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(PAGE); }
    if (req.method === 'GET' && req.url === '/api') return unpublished().then((u) => json(res, 200, { ...load(), unpublished: u }));
    if (req.method === 'POST' && req.url === '/api') {
      if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'JSON only.' });
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 2e6) req.destroy(); });
      req.on('end', async () => {
        try {
          const { action, slug, ...o } = JSON.parse(body); const d = load();
          let note = null;
          if (action === 'add') await add(d, o);
          else if (action === 'photos') { const r = await addPhotos(d, slug, o.photos, !!o.replace); note = `${r.album.title}: ${r.added} added, ${r.album.photos.length} photos in all.`; }
          else if (action === 'remove') remove(d, slug);
          else if (action === 'landing') landing(d, slug, !!o.on);
          else if (action === 'move') move(d, slug, o.position);
          else if (action === 'top') { const a = top(d, slug, o.photos || []); note = a.trio ? `${a.title}: top 3 saved.` : `${a.title}: top 3 cleared.`; }
          else if (action === 'publish') { note = await publish(); return json(res, 200, { ...load(), note, unpublished: await unpublished() }); }
          else fail('Unknown action.');
          save(d); json(res, 200, { ...d, note, unpublished: true });
        } catch (e) { json(res, 400, { error: e.message }); }
      });
      return;
    }
    json(res, 404, { error: 'Not found.' });
  }).listen(PORT, '127.0.0.1', () => {
    console.log(`Album manager: http://localhost:${PORT}  (Ctrl+C to stop)`);
    if (process.platform === 'darwin' && !flags['no-open']) exec(`open http://localhost:${PORT}`);
  });
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Albums · Shawnys Captures</title>
<style>
:root{--paper:#FAF6EE;--deep:#F2ECDF;--line:#E3DACA;--ink:#211C17;--quiet:#645A4F;--terracotta:#B0452A}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:400 16px/1.5 'Libre Franklin',system-ui,sans-serif}
main{max-width:1080px;margin:0 auto;padding:48px 24px 96px}h1{font:400 40px/1.1 Georgia,serif;margin:0 0 8px}h2{font:400 24px/1.2 Georgia,serif;margin:48px 0 16px}
p{margin:0;color:var(--quiet)}ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
li{display:grid;grid-template-columns:72px 1fr auto;gap:16px;align-items:center;padding:12px 0;border-bottom:1px solid var(--line)}
li img{width:72px;height:54px;object-fit:cover;border-radius:6px;background:var(--deep)}li small{color:var(--quiet);display:block}
li form.more{grid-column:1/-1;margin:4px 0 8px}li form.more textarea{min-height:88px}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
button,.b{font:500 14px/1 inherit;min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #cfc5b4;background:var(--paper);color:var(--ink);cursor:pointer}
button:hover{background:var(--deep)}button.on{background:var(--ink);border-color:var(--ink);color:var(--paper)}
button.primary{background:var(--terracotta);border-color:var(--terracotta);color:var(--paper);min-height:44px;padding:0 20px}
button.danger{color:var(--terracotta)}:focus-visible{outline:2px solid var(--terracotta);outline-offset:2px}
form{display:grid;grid-template-columns:1fr 1fr;gap:16px;background:var(--deep);padding:24px;border-radius:16px}
label{display:grid;gap:6px;font-weight:500;font-size:14px}label.wide{grid-column:1/-1}label span{font-weight:400;color:var(--quiet)}
input,select,textarea{font:400 16px/1.4 inherit;padding:10px 12px;border:1px solid #cfc5b4;border-radius:8px;background:var(--paper);color:var(--ink);width:100%}
textarea{min-height:120px;font-size:14px}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:24px;flex-wrap:wrap}.pub{display:grid;justify-items:end;gap:6px}
.pub small{color:var(--quiet)}.pub small.due{color:var(--terracotta)}button:disabled{opacity:.45;cursor:default}#msg{min-height:24px;margin-top:16px;color:var(--terracotta)}
.grid{grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px;margin:4px 0 8px}
.grid button{position:relative;padding:0;min-height:0;border-radius:8px;overflow:hidden;aspect-ratio:1;border:2px solid transparent;background:var(--deep)}
.grid button img{width:100%;height:100%;object-fit:cover;display:block}
.grid button.star{border-color:var(--terracotta)}
.grid button b{position:absolute;top:6px;left:6px;min-width:26px;height:26px;padding:0 6px;border-radius:999px;background:var(--terracotta);color:var(--paper);font:600 13px/26px inherit;text-align:center}
.pick{grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.pick p{font-size:14px}
@media(max-width:640px){form{grid-template-columns:1fr}li{grid-template-columns:56px 1fr}li .row{grid-column:1/-1}}
</style>
<main>
<div class="top"><div><h1>Albums</h1>
<p>Changes save straight to data/site.json on this Mac. The filled dot means the album shows full-screen on the landing page.</p></div>
<div class="pub"><button id="pub" class="primary">Publish to the live site</button><small id="pubNote"></small></div></div>
<p id="msg" role="status"></p>
<ul id="list"></ul>
<h2>Add an album</h2>
<form id="f">
  <label>Title<input name="title" required placeholder="Ana &amp; Ben"></label>
  <label>Category<select name="category" id="cat"></select></label>
  <label>Type <span>the small label, e.g. Wedding, Pre-wedding, Maternity</span><input name="type"></label>
  <label>Venue <span>separate several with commas</span><input name="venue"></label>
  <label class="wide">Photos <span>a folder inside the project (e.g. public/photos/ana-ben), or one photo address per line. The first is the cover.</span><textarea name="photos"></textarea></label>
  <label class="row" style="display:flex"><input type="checkbox" name="landing" style="width:auto"> Show on the landing page</label>
  <div style="text-align:right"><button class="primary">Add album</button></div>
</form>
</main>
<script type="module">
const $=s=>document.querySelector(s),msg=$('#msg');
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function post(body){const r=await fetch('/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const d=await r.json();if(!r.ok){msg.textContent=d.error;return null}return d}
let open=null,last=null,picking=null,picks=[];
// a small square of each photo: Cloudinary makes one on request; other addresses are shown as they are
const thumb=p=>/^https:\\/\\/res\\.cloudinary\\.com\\/[^/]+\\/image\\/upload\\/v\\d/.test(p)?p.replace('/upload/','/upload/f_auto,q_auto,c_fill,w_240,h_240/'):p;
function draw(d){last=d;
  const pb=$('#pub'),pn=$('#pubNote');pb.disabled=!d.unpublished;pn.className=d.unpublished?'due':'';
  pn.textContent=d.unpublished?'You have changes that are not on the live site yet.':'Everything here is on the live site.';
  $('#cat').innerHTML=d.categories.map(c=>'<option value="'+c.slug+'">'+esc(c.label)+'</option>').join('');
  $('#list').innerHTML=d.albums.map((a,i)=>'<li><img src="'+esc(a.cover||'')+'" alt=""><div><strong>'+esc(a.title)+'</strong><small>'+esc(a.category)+' · '+esc(a.type)+' · '+(a.photos.length||a.count)+' photos'+(a.venue?' · '+esc(a.venue):'')+'</small></div><div class="row">'
    +'<button data-a="photos" data-s="'+a.slug+'" aria-expanded="'+(open===a.slug)+'">Add photos</button>'
    +'<button data-a="top" data-s="'+a.slug+'" aria-expanded="'+(picking===a.slug)+'"'+(a.photos.length<3?' disabled':'')+'>'+(a.trio?.length===3?'★ Top 3':'☆ Top 3')+'</button>'
    +'<button data-a="landing" data-s="'+a.slug+'" class="'+(a.selected?'on':'')+'" aria-pressed="'+a.selected+'">'+(a.selected?'● On landing':'○ Landing')+'</button>'
    +'<button data-a="up" data-s="'+a.slug+'" data-p="'+i+'" aria-label="Move '+esc(a.title)+' up"'+(i?'':' disabled')+'>↑</button>'
    +'<button data-a="down" data-s="'+a.slug+'" data-p="'+(i+2)+'" aria-label="Move '+esc(a.title)+' down"'+(i<d.albums.length-1?'':' disabled')+'>↓</button>'
    +'<button data-a="remove" data-s="'+a.slug+'" data-t="'+esc(a.title)+'" class="danger">Remove</button></div>'
    +(open===a.slug?'<form class="more" data-s="'+a.slug+'"><label class="wide">Photos to add to '+esc(a.title)+' <span>a folder inside the project (e.g. public/photos/'+a.slug+'), or one photo address per line. Ones already in the album are skipped.</span><textarea name="photos" required></textarea></label>'
      +'<label class="row" style="display:flex"><input type="checkbox" name="replace" style="width:auto"> Replace the current set instead of adding to it</label><div style="text-align:right"><button class="primary">Add photos</button></div></form>':'')
    +(picking===a.slug?'<div class="pick"><p>Tap three photos in order: first, main, last. The landing page shows them, and the main one becomes the cover. They save as soon as the third is picked.</p><button data-a="clear" data-s="'+a.slug+'">Clear</button></div>'
      +'<div class="grid">'+a.photos.map((p,n)=>{const k=picks.indexOf(p);return '<button type="button" data-a="pick" data-s="'+a.slug+'" data-u="'+esc(p)+'" class="'+(k>=0?'star':'')+'" aria-pressed="'+(k>=0)+'" aria-label="Photo '+(n+1)+(k>=0?', top '+(k+1):'')+'"><img src="'+esc(thumb(p))+'" alt="" loading="lazy">'+(k>=0?'<b>★ '+(k+1)+'</b>':'')+'</button>'}).join('')+'</div>':'')
    +'</li>').join('')||'<li>No albums yet.</li>';
}
$('#list').onclick=async e=>{const b=e.target.closest('button');if(!b)return;const {a,s,p,t}=b.dataset;let d;
  if(a==='photos'){open=open===s?null:s;draw(last);if(open)$('form.more textarea').focus();return}
  if(a==='top'){picking=picking===s?null:s;const al=last.albums.find(x=>x.slug===s);picks=picking?(al.trio||[]).filter(x=>al.photos.includes(x)):[];msg.textContent='';draw(last);return}
  if(a==='pick'){const u=b.dataset.u,k=picks.indexOf(u);if(k>=0)picks.splice(k,1);else if(picks.length<3)picks.push(u);else{msg.textContent='Three are picked. Tap one of them to swap it out.';return}
    if(picks.length===3&&k<0){d=await post({action:'top',slug:s,photos:picks});if(d){msg.textContent=d.note;draw(d)}return}
    draw(last);msg.textContent=picks.length?picks.length+' of 3 picked.':'';return}
  if(a==='clear'){picks=[];d=await post({action:'top',slug:s,photos:[]});if(d){msg.textContent=d.note;draw(d)}return}
  if(a==='remove'){if(!confirm('Remove "'+t+'" from the site? The photo files are not deleted.'))return;d=await post({action:'remove',slug:s});if(d)msg.textContent='Removed '+t+'.'}
  else if(a==='landing')d=await post({action:'landing',slug:s,on:!b.classList.contains('on')});
  else d=await post({action:'move',slug:s,position:+p});
  if(d)draw(d)};
$('#list').addEventListener('submit',async e=>{e.preventDefault();const f=e.target,o=Object.fromEntries(new FormData(f));
  const d=await post({action:'photos',slug:f.dataset.s,photos:o.photos,replace:!!o.replace});if(d){open=null;draw(d);msg.textContent=d.note}});
$('#f').onsubmit=async e=>{e.preventDefault();const o=Object.fromEntries(new FormData(e.target));o.landing=!!o.landing;
  const d=await post({action:'add',...o});if(d){draw(d);e.target.reset();msg.textContent='Added '+o.title+'.'}};
$('#pub').onclick=async()=>{const b=$('#pub');b.disabled=true;b.textContent='Publishing…';
  const d=await post({action:'publish'});b.textContent='Publish to the live site';if(d){draw(d);msg.textContent=d.note}else b.disabled=false};
draw(await (await fetch('/api')).json());
</script></html>`;
