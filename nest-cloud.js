/* Nest standalone: runs the same page on Supabase instead of Claude artifacts.
   It provides window.claude.use('db'|'user'|'assets'|'downloads') with the same shape the page already uses. */
(function(){
  'use strict';
  const CFG=window.NEST_CFG||{};
  window.NEST_APP=true;
  const he=()=>{try{return (localStorage.getItem('ourhome:lang')||'he')==='he'}catch(e){return true}};
  const T=(h,e)=>he()?h:e;
  if(!CFG.url||!CFG.key||!window.supabase){console.warn('Nest: missing config');return}
  const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storageKey:'nest-auth'}});
  window.NEST_SB=sb;
  let HH=null,MID=null,UID=null;
  const store=new Map();                       // path -> data
  const subs=new Set();                        // {kind:'doc'|'col', path, cb, q}
  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  const colOf=p=>p.split('/').slice(0,-1).join('/');
  const idOf=p=>p.split('/').pop();

  /* ---------- small overlay for sign-in and choosing a home ---------- */
  const css=`#nestGate{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;background:linear-gradient(#bfeaf7,#eef7f7 60%,#f6efe0);font:16px/1.5 Assistant,system-ui,sans-serif;color:#14313b;direction:${he()?'rtl':'ltr'}}
#nestGate .box{width:min(420px,100%);background:#fff;border-radius:24px;padding:26px 22px;box-shadow:0 20px 40px -24px #0e3a4a88}
#nestGate h1{font-family:"Frank Ruhl Libre",serif;font-weight:500;font-size:34px;margin:0 0 6px}
#nestGate p{margin:0 0 16px;color:#5b7780}
#nestGate input{width:100%;font:inherit;font-size:17px;padding:13px 14px;border-radius:14px;border:1.5px solid #cfe3e6;background:#f7fbfb;margin:6px 0 12px;box-sizing:border-box}
#nestGate input.code{letter-spacing:.35em;text-align:center;font-size:24px}
#nestGate button{width:100%;font:inherit;font-weight:700;min-height:50px;border:0;border-radius:999px;background:#0e7490;color:#fff;margin-top:8px;cursor:pointer;padding:0 18px;text-align:center;display:block}
#nestGate button.ghost{background:#e3f2f3;color:#0e7490}
#nestGate button:disabled{opacity:.6}
#nestGate .err{color:#b3364f;font-size:14px;min-height:20px;margin:4px 0 0}
#nestGate .mut{font-size:14px;color:#5b7780}
#nestGate .logo{width:64px;height:64px;border-radius:18px;display:block;margin:0 0 14px}`;
  let gate=null;
  function show(html){if(!gate){const st=document.createElement('style');st.textContent=css;document.head.appendChild(st);gate=document.createElement('div');gate.id='nestGate';document.body.appendChild(gate)}gate.innerHTML=`<div class="box"><img class="logo" src="icons/icon-192.png" alt="">${html}</div>`;return gate}
  function hide(){if(gate){gate.remove();gate=null}}
  const $g=s=>gate&&gate.querySelector(s);
  const errTo=(m)=>{const e=$g('.err');if(e)e.textContent=m};
  const msg=e=>{const s=(e&&e.message)||String(e||'');
    if(/code not found/i.test(s))return T('לא מצאנו בית עם הקוד הזה','No home with that code');
    if(/home is full/i.test(s))return T('בבית הזה כבר יש שניים','This home already has two people');
    if(/expired|invalid/i.test(s))return T('הקוד לא נכון או שפג תוקפו. אפשר לבקש קוד חדש','The code is wrong or expired. Ask for a new one');
    if(/rate|too many|security purposes/i.test(s))return T('יותר מדי ניסיונות. מחכים דקה ומנסים שוב','Too many tries. Wait a minute and try again');
    return s||T('משהו השתבש','Something went wrong')};

  function signIn(){return new Promise(resolve=>{
    let email='';
    const step1=()=>{show(`<h1>Nest</h1><p>${T('נכנסים עם המייל. נשלח אליך קוד של 6 ספרות.','Sign in with your email. We will send you a 6-digit code.')}</p><form id="f1"><input type="email" name="email" required autocomplete="email" inputmode="email" placeholder="you@example.com" value="${email}"><button>${T('לשלוח קוד','Send code')}</button><p class="err"></p></form>`);
      $g('#f1').onsubmit=async ev=>{ev.preventDefault();const b=$g('button');b.disabled=true;email=ev.target.email.value.trim();
        const {error}=await sb.auth.signInWithOtp({email,options:{shouldCreateUser:true}});
        if(error){b.disabled=false;errTo(msg(error));return}step2()}};
    const step2=()=>{show(`<h1>${T('בדקו את המייל','Check your email')}</h1><p>${T('הקלידו את הקוד שנשלח אל','Type the code we sent to')} <b dir="ltr">${email}</b></p><form id="f2"><input class="code" name="code" required inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••••"><button>${T('להיכנס','Sign in')}</button><button type="button" class="ghost" id="back">${T('מייל אחר או קוד חדש','Another email or a new code')}</button><p class="err"></p></form>`);
      $g('#back').onclick=step1;
      $g('#f2').onsubmit=async ev=>{ev.preventDefault();const b=$g('button');b.disabled=true;
        const {data,error}=await sb.auth.verifyOtp({email,token:ev.target.code.value.replace(/\s/g,''),type:'email'});
        if(error||!data.session){b.disabled=false;errTo(msg(error));return}resolve(data.session)}};
    step1()})}

  async function myHome(){const {data,error}=await sb.from('household_members').select('household_id,member_id').eq('user_id',UID).limit(1);if(error)throw error;return data&&data[0]}

  function chooseHome(){return new Promise(resolve=>{
    const menu=()=>{show(`<h1>${T('ברוכים הבאים','Welcome')}</h1><p>${T('פותחים בית חדש, או נכנסים לבית שבן או בת הזוג כבר פתחו.','Open a new home, or join the one your partner opened.')}</p><button id="join">${T('יש לי קוד הזמנה','I have an invite code')}</button><button class="ghost" id="imp">${T('להעביר את Nest הקודם','Move our previous Nest')}</button><button class="ghost" id="new">${T('לפתוח בית חדש','Open a new home')}</button><p class="err"></p>`);
      $g('#join').onclick=join;$g('#new').onclick=async()=>{try{const {data,error}=await sb.rpc('create_home',{});if(error)throw error;resolve(data[0])}catch(e){errTo(msg(e))}};$g('#imp').onclick=imp};
    const join=()=>{show(`<h1>${T('קוד הזמנה','Invite code')}</h1><p>${T('הקוד מופיע אצל מי שפתח את הבית.','The code is shown to whoever opened the home.')}</p><form id="fj"><input class="code" name="code" required maxlength="12" autocapitalize="characters" placeholder="ABC123"><button>${T('להיכנס הביתה','Come in')}</button><button type="button" class="ghost" id="bk">${T('חזרה','Back')}</button><p class="err"></p></form>`);
      $g('#bk').onclick=menu;$g('#fj').onsubmit=async ev=>{ev.preventDefault();const b=$g('button');b.disabled=true;try{const {data,error}=await sb.rpc('join_home',{p_code:ev.target.code.value});if(error)throw error;resolve(data[0])}catch(e){b.disabled=false;errTo(msg(e))}}};
    const imp=()=>{show(`<h1>${T('העברת Nest','Move Nest')}</h1><p>${T('בוחרים את קובץ ההעברה ששלחתי לך. התמונות והשירים עולים איתו.','Pick the move file I sent you. Photos and songs come along.')}</p><input type="file" id="file" accept=".json,application/json" multiple><p class="mut" id="who"></p><button id="go" disabled>${T('להעביר','Move it')}</button><button type="button" class="ghost" id="bk">${T('חזרה','Back')}</button><p class="err"></p>`);
      let pack=null;$g('#bk').onclick=menu;
      const parts={};let total=0;
      $g('#file').onchange=async ev=>{try{for(const f of ev.target.files){const o=JSON.parse(await f.text());if(o&&o.part){total=o.total;parts[o.part]=o.chunk}else pack=o}
        if(!pack&&total&&Object.keys(parts).length===total)pack=JSON.parse(Array.from({length:total},(_,i)=>parts[i+1]).join(''));
        if(!pack){$g('#who').textContent=T(`התקבלו ${Object.keys(parts).length} מתוך ${total} חלקים`,`Got ${Object.keys(parts).length} of ${total} parts`);return}
        const h=(pack.docs.find(d=>d.path==='home/main')||{}).data||{},P=h.people||{};
        $g('#who').innerHTML=`${T('מי אני?','Who am I?')} <label><input type="radio" name="me" value="${h.a}" checked> ${(P.a||{}).name||'A'}</label> &nbsp; <label><input type="radio" name="me" value="${h.b}"> ${(P.b||{}).name||'B'}</label>`;$g('#go').disabled=false}catch(e){errTo(T('הקובץ לא נקרא','Could not read that file'))}};
      $g('#go').onclick=async()=>{const b=$g('#go');b.disabled=true;const me=(gate.querySelector('input[name=me]:checked')||{}).value;
        try{const {data,error}=await sb.rpc('create_home',{p_member_id:me});if(error)throw error;const home=data[0];HH=home.household_id;
          const media=pack.media||[];let i=0;
          for(const m of media){i++;b.textContent=T(`מעלה ${i} מתוך ${media.length}…`,`Uploading ${i} of ${media.length}…`);const bin=Uint8Array.from(atob(m.b64),c=>c.charCodeAt(0));const {error:ue}=await sb.storage.from('media').upload(HH+'/'+m.name,new Blob([bin],{type:m.type}),{contentType:m.type,upsert:true});if(ue)throw ue}
          b.textContent=T('שומר את הבית…','Saving the home…');
          const rows=pack.docs.map(d=>({household_id:HH,path:d.path,data:d.data}));for(let k=0;k<rows.length;k+=200){const {error:de}=await sb.from('docs').upsert(rows.slice(k,k+200));if(de)throw de}
          resolve(home)}catch(e){b.disabled=false;b.textContent=T('להעביר','Move it');errTo(msg(e))}}};
    menu()})}

  /* ---------- data ---------- */
  function snapDoc(path){const d=store.get(path);return {id:idOf(path),exists:d!==undefined,data:()=>clone(d),metadata:{fromCache:false}}}
  function snapCol(sub){let docs=[];for(const [p,d] of store)if(colOf(p)===sub.path)docs.push({id:idOf(p),exists:true,data:()=>clone(d),_d:d});
    if(sub.q&&sub.q.order){const [f,dir]=sub.q.order;docs.sort((a,b)=>{const x=a._d[f],y=b._d[f];return (x>y?1:x<y?-1:0)*(dir==='desc'?-1:1)})}
    if(sub.q&&sub.q.limit)docs=docs.slice(0,sub.q.limit);return {docs,size:docs.length,empty:!docs.length,metadata:{fromCache:false}}}
  function emit(path){for(const s of subs){try{if(s.kind==='doc'&&s.path===path)s.cb(snapDoc(path));else if(s.kind==='col'&&s.path===colOf(path))s.cb(snapCol(s))}catch(e){console.warn(e)}}scanMedia()}
  async function put(path,data){store.set(path,clone(data));emit(path);const {error}=await sb.from('docs').upsert({household_id:HH,path,data,updated_at:new Date().toISOString()});if(error)throw error}
  async function del(path){store.delete(path);emit(path);const {error}=await sb.from('docs').delete().eq('household_id',HH).eq('path',path);if(error)throw error}
  const merge=(a,b)=>{const o={...(a||{})};for(const k in b){const v=b[k];if(v&&v.__delete__)delete o[k];else o[k]=v}return o};
  function docRef(path){return {id:idOf(path),path,
    get:async()=>snapDoc(path),
    set:async(data,opt)=>put(path,opt&&opt.merge?merge(store.get(path),data):data),
    update:async data=>{if(!store.has(path))throw new Error('not found');return put(path,merge(store.get(path),data))},
    delete:async()=>del(path),
    onSnapshot:(cb,err)=>{const s={kind:'doc',path,cb};subs.add(s);setTimeout(()=>cb(snapDoc(path)),0);return ()=>subs.delete(s)}}}
  function query(path,q={}){return {
    orderBy:(f,dir='asc')=>query(path,{...q,order:[f,dir]}),
    limit:n=>query(path,{...q,limit:n}),
    where:()=>query(path,q),
    doc:id=>docRef(path+'/'+(id||('x'+Math.random().toString(36).slice(2,12)))),
    get:async()=>snapCol({path,q}),
    onSnapshot:(cb,err)=>{const s={kind:'col',path,cb,q};subs.add(s);setTimeout(()=>cb(snapCol(s)),0);return ()=>subs.delete(s)}}}
  const DB={doc:docRef,collection:p=>query(p)};

  async function loadAll(){let from=0;for(;;){const {data,error}=await sb.from('docs').select('path,data').eq('household_id',HH).range(from,from+999);if(error)throw error;for(const r of data)store.set(r.path,r.data);if(data.length<1000)break;from+=1000}
    sb.channel('docs-'+HH).on('postgres_changes',{event:'*',schema:'public',table:'docs',filter:'household_id=eq.'+HH},pl=>{
      if(pl.eventType==='DELETE'){const p=pl.old&&pl.old.path;if(p&&store.has(p)){store.delete(p);emit(p)}return}
      const r=pl.new;if(!r||r.household_id!==HH)return;const before=JSON.stringify(store.get(r.path));if(before===JSON.stringify(r.data))return;store.set(r.path,r.data);emit(r.path)}).subscribe(st=>{if(st==='CHANNEL_ERROR'||st==='TIMED_OUT')setTimeout(resync,4000)});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)resync()})}
  let rs=0;async function resync(){if(Date.now()-rs<3000)return;rs=Date.now();try{const {data,error}=await sb.from('docs').select('path,data').eq('household_id',HH);if(error)return;const seen=new Set();for(const r of data){seen.add(r.path);if(JSON.stringify(store.get(r.path))!==JSON.stringify(r.data)){store.set(r.path,r.data);emit(r.path)}}for(const p of [...store.keys()])if(!seen.has(p)){store.delete(p);emit(p)}}catch(e){}}

  /* ---------- media: private files, short-lived links ---------- */
  const signed=new Map(); // name -> {url,exp}
  const want=new Set();let signT=0;
  const BLOB=/^\/_blob\/([\w.-]+)$/;
  const urlFor=name=>{const s=signed.get(name);return s&&s.exp>Date.now()+60000?s.url:null};
  window.NEST_MED=u=>{const m=BLOB.exec(u||'');return m?urlFor(m[1]):null};
  function need(name){if(!urlFor(name)){want.add(name);clearTimeout(signT);signT=setTimeout(signNow,30)}}
  async function signNow(){const names=[...want];want.clear();if(!names.length||!HH)return;
    const {data,error}=await sb.storage.from('media').createSignedUrls(names.map(n=>HH+'/'+n),60*60*24*6);if(error||!data)return;
    data.forEach((r,i)=>{if(r&&r.signedUrl)signed.set(names[i],{url:r.signedUrl,exp:Date.now()+1000*60*60*24*6-60000})});fixAll()}
  function scanMedia(){const txt=JSON.stringify([...store.values()]);const re=/\/_blob\/([\w.-]+)/g;let m;while((m=re.exec(txt)))need(m[1])}
  const PH='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  function fixEl(el){for(const at of ['src','href']){const v=el.getAttribute&&el.getAttribute(at);if(!v)continue;const m=BLOB.exec(v);if(!m)continue;const u=urlFor(m[1]);
    const tg=el.tagName.toLowerCase();el.dataset.nfix='1';if(u)el.setAttribute(at,u);else{el.dataset.blob=v;if(tg==='img'||tg==='image')el.setAttribute(at,PH);need(m[1])}}
    if(el.dataset&&el.dataset.blob){const m=BLOB.exec(el.dataset.blob),u=m&&urlFor(m[1]);if(u){const tg=el.tagName.toLowerCase();el.setAttribute(tg==='image'||tg==='a'?'href':'src',u);delete el.dataset.blob}}}
  function fixAll(){document.querySelectorAll('img,image,audio,source,video,a').forEach(fixEl)}
  new MutationObserver(ms=>{for(const m of ms){if(m.type==='attributes')fixEl(m.target);else m.addedNodes.forEach(n=>{if(n.nodeType!==1)return;fixEl(n);n.querySelectorAll&&n.querySelectorAll('img,image,audio,source,video,a').forEach(fixEl)})}}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href']});

  const EXT={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','video/mp4':'mp4','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/mpeg':'mp3','audio/wav':'wav','audio/aac':'aac','video/webm':'webm','audio/webm':'webm'};
  const ASSETS={upload:async(blob,opt={})=>{const type=opt.type||blob.type||'application/octet-stream';const ext=EXT[type]||((blob.name||'').split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'');
      const name=(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2))+'.'+ext;
      const {error}=await sb.storage.from('media').upload(HH+'/'+name,blob,{contentType:type,upsert:false});if(error)throw Object.assign(new Error(error.message),{code:'upstream_error'});
      want.add(name);await signNow();return {id:name,url:'/_blob/'+name,sizeBytes:blob.size,contentType:type}},
    list:async()=>{const {data}=await sb.storage.from('media').list(HH,{limit:1000});return {assets:(data||[]).map(f=>({id:f.name,url:'/_blob/'+f.name,contentType:(f.metadata||{}).mimetype||'',sizeBytes:(f.metadata||{}).size||0,createdAt:f.created_at})),usage:{files:(data||[]).length,bytes:0,maxFiles:100000,maxBytes:1e12}}},
    delete:async ref=>{const name=String(ref).replace('/_blob/','');const {error}=await sb.storage.from('media').remove([HH+'/'+name]);if(error)throw error;return {deleted:true}}};
  const USER={id:async()=>MID,me:async()=>({id:MID,name:''}),isOwner:async()=>true,canEdit:async()=>true,can:async()=>true,profiles:async()=>({})};
  const DLS={save:async({filename,data,type})=>{const b=new Blob([data],{type:type||'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=filename||'nest.json';document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}};

  /* ---------- start ---------- */
  let ready=null;
  function boot(){if(ready)return ready;ready=(async()=>{
    let {data:{session}}=await sb.auth.getSession();if(!session)session=await signIn();UID=session.user.id;
    let h=await myHome();if(!h){h=await chooseHome()}HH=h.household_id;MID=h.member_id;
    show(`<h1>Nest</h1><p>${T('מדליקים את האורות…','Turning on the lights…')}</p>`);
    await loadAll();scanMedia();hide();return true})();return ready}
  window.claude={use:async name=>{await boot();return name==='db'?DB:name==='user'?USER:name==='assets'?ASSETS:name==='downloads'?DLS:null}};
  window.NEST_SIGNOUT=async()=>{await sb.auth.signOut();location.reload()};
  if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
