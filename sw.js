// Guarda o jogo inteiro no aparelho para abrir sem internet.
// Uma versão nova só entra depois de fechar todas as janelas do jogo.
const PREFIXO='horizon-sunset-run-',CACHE=PREFIXO+'67dcf626d691';
const ARQUIVOS=["./", "index.html", "app.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener('install',e=>e.waitUntil(
  caches.open(CACHE).then(c=>c.addAll(ARQUIVOS.map(u=>new Request(u,{cache:'reload'}))))));
self.addEventListener('activate',e=>e.waitUntil(
  caches.keys().then(nomes=>Promise.all(nomes.filter(n=>n.startsWith(PREFIXO)&&n!==CACHE).map(n=>caches.delete(n))))
    .then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(caches.open(CACHE).then(async c=>
    (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'&&await c.match('./'))||fetch(e.request)));
});
