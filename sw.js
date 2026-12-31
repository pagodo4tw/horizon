// Guarda o jogo inteiro no aparelho para abrir sem internet.
// Uma versão nova assume assim que termina de baixar, mesmo com outras abas abertas.
const PREFIXO='horizon-sunset-run-',CACHE=PREFIXO+'4f63b013396b';
const SEM_RECARGA=['164df57ef66a','4e6485ed695a','67dcf626d691','782b381b3ac3'];
const ARQUIVOS=["./", "index.html", "app.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener('install',e=>e.waitUntil(
  caches.open(CACHE).then(c=>c.addAll(ARQUIVOS.map(u=>new Request(u,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const antigos=(await caches.keys()).filter(n=>n.startsWith(PREFIXO)&&n!==CACHE);
  await Promise.all(antigos.map(n=>caches.delete(n)));
  await self.clients.claim();
  // As páginas novas recarregam sozinhas no menu. As destas versões não sabem fazer isso.
  // Sem await: a navegação só é aceita depois que esta ativação termina.
  if(antigos.some(n=>SEM_RECARGA.includes(n.slice(PREFIXO.length))))recarrega();
})()));
async function recarrega(){
  for(let i=0;i<50&&self.registration.active?.state!=='activated';i++)await new Promise(r=>setTimeout(r,100));
  for(const aba of await self.clients.matchAll({type:'window'}))aba.navigate(aba.url).catch(()=>{});
}
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
  e.respondWith(caches.open(CACHE).then(async c=>
    (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'&&await c.match('./'))||fetch(e.request)));
});
