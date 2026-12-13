/* Nest service worker: the app shell works offline; data always comes fresh from Supabase */
const V='nest-v5';
const SHELL=['./','index.html','nest-cloud.js','config.js','vendor/supabase.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request).then(r=>r||caches.match('index.html'))))});

/* phone notifications */
self.addEventListener('push',e=>{let d={};try{d=e.data?e.data.json():{}}catch(_){d={body:e.data?e.data.text():''}}
  const title=d.title||'Nest',opt={body:d.body||'',icon:'icons/icon-192.png',badge:'icons/icon-192.png',lang:'he',dir:'rtl',data:{url:d.url||'./'}};
  if(d.tag){opt.tag=d.tag;opt.renotify=true}
  e.waitUntil(Promise.all([self.registration.showNotification(title,opt),self.navigator&&self.navigator.setAppBadge?self.navigator.setAppBadge().catch(()=>{}):null]))});
self.addEventListener('notificationclick',e=>{e.notification.close();const url=new URL((e.notification.data&&e.notification.data.url)||'./',self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if(c.url.startsWith(self.registration.scope)&&'focus' in c){return c.focus().then(w=>w&&w.navigate?w.navigate(url).catch(()=>w):w)}}return self.clients.openWindow(url)}))});
