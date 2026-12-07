// Staff app service worker (v13, 2026-11-27). The app shell and every library are pre-cached, so the app opens with no
// signal (cold start LIVE from the phone copy). Same-origin files: network first with a 4 s cap, then the cache (a weak
// signal at the gate must not hang the app). Map tiles for the Fort Adams / Newport area are kept as they are viewed
// (never fetched in bulk: OSM tile policy), up to TILE_MAX. Supabase and everything else cross-origin go straight to the network.
const C='audrain-staff-v13', TILES='audrain-staff-tiles-v1', TILE_MAX=1500;
const FILES=['./','./index.html','./demo.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./apple-touch-icon.png','./sb.js','./staff-hub.js',
  './vendor/supabase-js/supabase.js','./vendor/leaflet/leaflet.js','./vendor/jsqr/jsQR.js','./vendor/qrcode-generator/qrcode.js',
  '../shared/pass.js','../vendor/noble-ed25519/index.js'];
const BOX={s:41.43,n:41.51,w:-71.37,e:-71.26};   // Newport: Fort Adams, Bellevue Ave, the harbor lots
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)));self.skipWaiting();});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('audrain-staff-')&&k!==C&&k!==TILES).map(k=>caches.delete(k)))));self.clients.claim();});
function tileInBox(u){
  const m=/\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(u.pathname); if(!m) return false;
  const z=+m[1], x=+m[2], y=+m[3], n=Math.pow(2,z); if(z<11) return true;
  const w=x/n*360-180, e=(x+1)/n*360-180, lat=t=>Math.atan(Math.sinh(Math.PI*(1-2*t/n)))*180/Math.PI, no=lat(y), so=lat(y+1);
  return e>=BOX.w && w<=BOX.e && no>=BOX.s && so<=BOX.n;
}
async function trimTiles(c){ const ks=await c.keys(); for(let i=0;i<ks.length-TILE_MAX;i++) await c.delete(ks[i]); }
function tile(req){
  return caches.open(TILES).then(c=>c.match(req).then(hit=>hit||fetch(req).then(res=>{ if(res.ok){ c.put(req,res.clone()).then(()=>trimTiles(c)).catch(()=>{}); } return res; })));
}
function local(e){
  const req=e.request, nav=req.mode==='navigate';
  const fromCache=()=>caches.match(req,{ignoreSearch:nav}).then(r=>r||(nav?caches.match('./index.html').then(x=>x||caches.match('./')):undefined));
  const net=fetch(req).then(res=>{ if(res.ok){ const copy=res.clone(); caches.open(C).then(c=>c.put(req,copy)).catch(()=>{}); } return res; });
  return new Promise(resolve=>{
    let done=false; const finish=r=>{ if(!done&&r){ done=true; resolve(r); } };
    const timer=setTimeout(()=>fromCache().then(finish),4000);
    net.then(r=>{ clearTimeout(timer); finish(r); }).catch(()=>{ clearTimeout(timer); fromCache().then(r=>{ if(r) finish(r); else if(!done){ done=true; resolve(Response.error()); } }); });
  });
}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET') return;
  const u=new URL(e.request.url);
  if(u.hostname==='tile.openstreetmap.org'){ if(tileInBox(u)) e.respondWith(tile(e.request)); return; }
  if(u.origin!==location.origin) return;
  e.respondWith(local(e));
});
