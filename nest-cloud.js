/* Nest standalone: runs the same page on Supabase instead of Claude artifacts.
   It provides window.claude.use('db'|'user'|'assets'|'downloads') with the same shape the page already uses. */
(function(){
  'use strict';
  const CFG=window.NEST_CFG||{};
  window.NEST_APP=true;
  const he=()=>{try{return (localStorage.getItem('ourhome:lang')||'he')==='he'}catch(e){return true}};
  const T=(h,e)=>he()?h:e;
  if(!CFG.url||!CFG.key||!window.supabase||/@@/.test(CFG.url)){console.warn('Nest: missing config');return}
  const HP=new URLSearchParams((location.hash||'').replace(/^#/,''));
  const AUTHP=(HP.get('access_token')||HP.get('error_description'))?HP:null;
  if(AUTHP)history.replaceState(null,'',location.pathname+location.search);
  const sb=window.supabase.createClient(CFG.url,CFG.key,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:'implicit',storageKey:'nest-auth'}});
  window.NEST_SB=sb;
  let HH=null,MID=null,UID=null;
  const store=new Map();                       // path -> data
  const subs=new Set();                        // {kind:'doc'|'col', path, cb, q}
  const clone=o=>o==null?o:JSON.parse(JSON.stringify(o));
  const colOf=p=>p.split('/').slice(0,-1).join('/');
  const idOf=p=>p.split('/').pop();

  /* ---------- small overlay for sign-in and choosing a home ---------- */
  const css=`#nestGate{position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:24px;overflow-y:auto;-webkit-overflow-scrolling:touch;background:linear-gradient(#bfeaf7,#eef7f7 60%,#f6efe0);font:16px/1.5 Assistant,system-ui,sans-serif;color:#14313b;direction:${he()?'rtl':'ltr'}}
#nestGate .box{width:min(420px,100%);background:#fff;border-radius:24px;padding:26px 22px;box-shadow:0 20px 40px -24px #0e3a4a88}
#nestGate h1{font-family:"Frank Ruhl Libre",serif;font-weight:500;font-size:34px;margin:0 0 6px}
#nestGate p{margin:0 0 16px;color:#5b7780}
#nestGate input{width:100%;font:inherit;font-size:17px;padding:13px 14px;border-radius:14px;border:1.5px solid #cfe3e6;background:#f7fbfb;margin:6px 0 12px;box-sizing:border-box}
#nestGate input[type=radio]{width:auto;margin:0 6px;padding:0;vertical-align:middle;accent-color:#0e7490}
#nestGate input[type=file]{font-size:14px}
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
    if(/invalid login credentials/i.test(s))return T('המייל או הסיסמה לא נכונים','Wrong email or password');
    if(/email not confirmed/i.test(s))return T('צריך קודם ללחוץ על קישור האישור במייל (בודקים גם בספאם)','First tap the confirmation link in the email (check spam too)');
    if(/already (been )?registered/i.test(s))return T('כבר יש חשבון עם המייל הזה. נכנסים עם הסיסמה.','That email already has an account. Sign in with your password.');
    if(/password/i.test(s)&&/(at least|should|weak|short)/i.test(s))return T('סיסמה של 6 תווים לפחות','Use a password of at least 6 characters');
    if(/same.*password|different from the old/i.test(s))return T('הסיסמה החדשה צריכה להיות שונה מהקודמת','The new password must be different');
    if(/code not found/i.test(s))return T('לא מצאנו בית עם הקוד הזה','No home with that code');
    if(/home is full/i.test(s))return T('בבית הזה כבר יש שניים','This home already has two people');
    if(/expired|invalid/i.test(s))return T('הקוד לא נכון או שפג תוקפו. אפשר לבקש קוד חדש','The code is wrong or expired. Ask for a new one');
    if(/rate|too many|security purposes/i.test(s))return T('יותר מדי ניסיונות. מחכים דקה ומנסים שוב','Too many tries. Wait a minute and try again');
    return s||T('משהו השתבש','Something went wrong')};

  const esc=v=>String(v||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const HOME=location.origin+location.pathname;
  const EM=`type="email" name="email" required autocomplete="username" inputmode="email" autocapitalize="off" placeholder="you@example.com" dir="ltr"`;
  function signIn(note){return new Promise(resolve=>{
    let email='';
    const login=err=>{show(`<h1>Nest</h1><p>${T('נכנסים עם המייל והסיסמה שלך.','Sign in with your email and password.')}</p><form id="fl"><input ${EM}><input type="password" name="pw" required autocomplete="current-password" placeholder="${T('סיסמה','Password')}" dir="ltr"><button>${T('להיכנס','Sign in')}</button><button type="button" class="ghost" id="su">${T('פעם ראשונה? ליצור חשבון','First time? Create an account')}</button><button type="button" class="ghost" id="fg">${T('שכחתי סיסמה','Forgot password')}</button><p class="err"></p></form>`);
      const f=$g('#fl');f.email.value=email;if(err)errTo(err);
      $g('#su').onclick=()=>{email=f.email.value.trim();signup()};
      $g('#fg').onclick=()=>{email=f.email.value.trim();forgot()};
      f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button');b.disabled=true;email=f.email.value.trim();
        const {data,error}=await sb.auth.signInWithPassword({email,password:f.pw.value});
        if(error||!data.session){b.disabled=false;errTo(msg(error));return}resolve(data.session)}};
    const signup=()=>{show(`<h1>${T('חשבון חדש','New account')}</h1><p>${T('בוחרים מייל וסיסמה (6 תווים לפחות). נשלח מייל אחד לאישור.','Pick an email and a password (6+ characters). We send one email to confirm it.')}</p><form id="fs"><input ${EM}><input type="password" name="pw" required minlength="6" autocomplete="new-password" placeholder="${T('סיסמה חדשה','New password')}" dir="ltr"><button>${T('ליצור חשבון','Create account')}</button><button type="button" class="ghost" id="bk">${T('כבר יש לי חשבון','I already have an account')}</button><p class="err"></p></form>`);
      const f=$g('#fs');f.email.value=email;$g('#bk').onclick=()=>{email=f.email.value.trim();login()};
      f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button');b.disabled=true;email=f.email.value.trim();const pw=f.pw.value;
        const {data,error}=await sb.auth.signUp({email,password:pw,options:{emailRedirectTo:HOME}});
        if(error){b.disabled=false;errTo(msg(error));return}
        if(data.session){resolve(data.session);return}
        if(data.user&&Array.isArray(data.user.identities)&&!data.user.identities.length){b.disabled=false;errTo(msg('already registered'));return}
        sent(pw)}};
    const sent=pw=>{show(`<h1>${T('בדקו את המייל','Check your email')}</h1><p>${T('שלחנו קישור אישור אל','We sent a confirmation link to')} <b dir="ltr">${esc(email)}</b>. ${T('לוחצים עליו (גם אם הוא נפתח בדפדפן אחר), חוזרים לכאן ולוחצים להיכנס. לא הגיע? בודקים בספאם.','Tap it (even if it opens in another browser), then come back here and sign in. Nothing? Check spam.')}</p><button id="ok">${T('אישרתי, להיכנס','Confirmed, sign in')}</button><button class="ghost" id="bk">${T('חזרה','Back')}</button><p class="err"></p>`);
      $g('#bk').onclick=()=>login();
      $g('#ok').onclick=async()=>{const b=$g('#ok');b.disabled=true;const {data,error}=await sb.auth.signInWithPassword({email,password:pw});if(error||!data.session){b.disabled=false;errTo(msg(error));return}resolve(data.session)}};
    const forgot=()=>{show(`<h1>${T('שכחתי סיסמה','Forgot password')}</h1><p>${T('נשלח קישור למייל. פותחים אותו ובוחרים סיסמה חדשה.','We will email you a link. Open it and pick a new password.')}</p><form id="ff"><input ${EM}><button>${T('לשלוח קישור','Send link')}</button><button type="button" class="ghost" id="bk">${T('חזרה','Back')}</button><p class="err"></p></form>`);
      const f=$g('#ff');f.email.value=email;$g('#bk').onclick=()=>{email=f.email.value.trim();login()};
      f.onsubmit=async ev=>{ev.preventDefault();const b=f.querySelector('button');b.disabled=true;email=f.email.value.trim();
        const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:HOME});
        if(error){b.disabled=false;errTo(msg(error));return}
        show(`<h1>${T('נשלח','Sent')}</h1><p>${T('פותחים את הקישור במייל ובוחרים סיסמה חדשה. אחר כך נכנסים כאן איתה.','Open the link in the email and pick a new password. Then sign in here with it.')}</p><button id="bk">${T('חזרה לכניסה','Back to sign in')}</button>`);$g('#bk').onclick=()=>login()}};
    login(note)})}
  function newPassword(){return new Promise(resolve=>{show(`<h1>${T('סיסמה חדשה','New password')}</h1><p>${T('בוחרים סיסמה חדשה (6 תווים לפחות).','Pick a new password (6+ characters).')}</p><form id="fn"><input type="password" name="pw" required minlength="6" autocomplete="new-password" placeholder="${T('סיסמה חדשה','New password')}" dir="ltr"><button>${T('לשמור','Save')}</button><p class="err"></p></form>`);
    $g('#fn').onsubmit=async ev=>{ev.preventDefault();const b=ev.target.querySelector('button');b.disabled=true;const {error}=await sb.auth.updateUser({password:ev.target.pw.value});if(error){b.disabled=false;errTo(msg(error));return}resolve()}})}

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
  async function put(path,data){const isNew=!store.has(path),prev=store.get(path);store.set(path,clone(data));emit(path);const {error}=await sb.from('docs').upsert({household_id:HH,path,data,updated_at:new Date().toISOString()});if(error)throw error;maybePush(path,data,isNew,prev)}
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

  /* ---------- phone notifications (Web Push) ---------- */
  const isIOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  const standalone=()=>!!(navigator.standalone||(window.matchMedia&&matchMedia('(display-mode: standalone)').matches));
  const pushOK=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
  const ub64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'==='.slice((s.length+3)%4)),c=>c.charCodeAt(0));
  let PSTATE='unsupported',VKEY=null;
  async function fn(body){const {data,error}=await sb.functions.invoke('push',{body});if(error){let m=error.message;try{const j=await error.context.json();m=j.error||m}catch(e){}throw new Error(m)}return data}
  const PURL=CFG.url+'/functions/v1/push';
  async function fnKA(body){const {data:{session}}=await sb.auth.getSession();if(!session)throw new Error('no session');
    const r=await fetch(PURL,{method:'POST',keepalive:true,headers:{'Content-Type':'application/json',apikey:CFG.key,Authorization:'Bearer '+session.access_token},body:JSON.stringify(body)});
    const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j}
  async function getKey(){if(!VKEY){try{VKEY=localStorage.getItem('nest-vapid')}catch(e){}}if(!VKEY){VKEY=(await fn({action:'key'})).key;try{localStorage.setItem('nest-vapid',VKEY)}catch(e){}}return VKEY}
  async function curSub(){const reg=await navigator.serviceWorker.getRegistration();return reg?reg.pushManager.getSubscription():null}
  async function saveSub(sub){const j=sub.toJSON();const {error}=await sb.from('push_subs').upsert({user_id:UID,endpoint:j.endpoint,household_id:HH,member_id:MID,sub:j},{onConflict:'user_id,endpoint'});if(error)throw error}
  async function refreshPush(){
    if(isIOS&&!standalone())PSTATE='install';
    else if(!pushOK())PSTATE='unsupported';
    else if(Notification.permission==='denied')PSTATE='denied';
    else if(Notification.permission==='granted'&&await curSub().catch(()=>null))PSTATE='on';
    else PSTATE='off';
    try{window.NEST_HOOK&&window.NEST_HOOK.rerender()}catch(e){}return PSTATE}
  async function enablePush(){
    if(!pushOK())throw new Error('unsupported');
    const perm=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(perm!=='granted'){await refreshPush();throw new Error('denied')}
    const reg=await navigator.serviceWorker.register('sw.js');await navigator.serviceWorker.ready;
    const key=await getKey();let sub=await reg.pushManager.getSubscription();
    if(sub){const cur=sub.options&&sub.options.applicationServerKey;const same=cur&&btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')===key;if(!same){await sub.unsubscribe();sub=null}}
    if(!sub)sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:ub64(key)});
    await saveSub(sub);hideAsk();await refreshPush()}
  const sameKey=(sub,key)=>{const cur=sub&&sub.options&&sub.options.applicationServerKey;return !!cur&&btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')===key};
  const lsAge=k=>{try{const v=+localStorage.getItem(k);return v?Date.now()-v:Infinity}catch(e){return Infinity}};
  async function initPush(){await refreshPush();
    if(PSTATE==='on'){try{const sub=await curSub(),key=await getKey();if(sameKey(sub,key))await saveSub(sub);else await enablePush()}catch(e){console.warn('push repair',e)}}
    else if(PSTATE==='off'){
      if(pushOK()&&Notification.permission==='granted'){try{await enablePush()}catch(e){console.warn('push repair',e);setTimeout(showAsk,2500)}}
      else if(lsAge('nest-push-ask')>2*864e5)setTimeout(showAsk,2500)}
    else if((PSTATE==='install'||PSTATE==='denied')&&lsAge('nest-push-hint')>864e5)setTimeout(()=>showAsk(PSTATE),2500);
    refreshPartner()}
  /* the partner's notification state, for the settings screen */
  let PARTNER=null;
  async function refreshPartner(){try{const r=await fn({action:'status'});PARTNER=(r&&r.partners&&r.partners[0])||null;window.NEST_HOOK&&window.NEST_HOOK.rerender()}catch(e){}}
  const clearBadge=()=>{try{navigator.clearAppBadge&&navigator.clearAppBadge().catch(()=>{})}catch(e){}};clearBadge();document.addEventListener('visibilitychange',()=>{if(!document.hidden)clearBadge()});
  window.NEST_PUSH={state:()=>PSTATE,enable:enablePush,test:()=>fn({action:'test'}),partner:()=>PARTNER,refreshPartner};
  const EVC=new Set(['sends','qa','memories','jar','recipes','flavors','night','wishes','songs','dates']);
  const say=(m,k)=>{try{window.NEST_HOOK&&window.NEST_HOOK.toast&&window.NEST_HOOK.toast(m,k)}catch(e){}};
  let lastOk=0;
  function pushFeedback(r){const P=(window.NEST_HOOK&&window.NEST_HOOK.partner())||{name:'',g:'x'},f=P.g==='f',n=P.name||T('בן/בת הזוג','your partner');
    const later=T(`${f?'היא תראה':'הוא יראה'} את זה כש${f?'תיכנס':'ייכנס'} לאפליקציה`,`they will see it when they open the app`);
    if(!r){say(T(`לא הצלחתי לשלוח התראה לטלפון של ${n}. ${later}`,`Could not notify ${n}'s phone. ${later}`),'err');return}
    if(!r.of){say(T(`ל${n} עוד אין התראות פעילות בטלפון, אז ${later}`,`${n} has no phone notifications on yet, so ${later}`),'err');return}
    if(r.sent<r.of){const c=(r.results||[]).find(x=>!(x===200||x===201));say(T(`ההתראה לא הגיעה לטלפון של ${n} (קוד ${c}). ${later}`,`The notification did not reach ${n}'s phone (code ${c}). ${later}`),'err');return}
    if(Date.now()-lastOk>6000){lastOk=Date.now();say(T(`🔔 נשלח לטלפון של ${n}`,`🔔 Sent to ${n}'s phone`))}}
  function sendPush(cat,body,url){const b={action:'notify',cat,body,url};
    fnKA(b).catch(()=>fn(b)).then(r=>{pushFeedback(r);refreshPartner()}).catch(e=>{console.warn('push',e);pushFeedback(null)})}
  function maybePush(path,data,isNew,prev){try{
    const col=colOf(path),H=window.NEST_HOOK;if(!H||!data)return;
    if(EVC.has(col)&&isNew&&data.by===MID){setTimeout(()=>{const e=H.events().find(x=>x.at===data.at&&x.by===MID);
      if(e)sendPush(e.cat,e.txt,'#'+e.v);else sendPush('other',T('יש משהו חדש בבית שלכם','Something new at home'),'#home')},300);return}
    if(path==='members/'+MID&&data.mood&&(!prev||prev.mood!==data.mood)){setTimeout(()=>{const txt=H.moodText(MID);if(txt)sendPush('mood',txt,'#home')},300)}
  }catch(e){}}
  let ask=null;
  function hideAsk(){if(ask){ask.remove();ask=null}}
  function showAsk(kind){kind=kind||'off';if(ask||PSTATE!==kind||document.getElementById('nestGate'))return;
    const P=(window.NEST_HOOK&&window.NEST_HOOK.partner())||{name:'',g:'x'};
    const st=document.createElement('style');st.textContent=`#nestAsk{position:fixed;left:12px;right:12px;bottom:calc(96px + env(safe-area-inset-bottom));z-index:9000;background:#fff;border-radius:20px;padding:14px 16px;box-shadow:0 16px 36px -18px #0e3a4a99;font:15px/1.45 Assistant,system-ui,sans-serif;color:#14313b;direction:${he()?'rtl':'ltr'};max-width:460px;margin:0 auto}
#nestAsk p{margin:0 0 10px}#nestAsk .b{display:flex;gap:8px}#nestAsk button{flex:1;font:inherit;font-weight:700;min-height:44px;border:0;border-radius:999px;text-align:center;padding:0 12px;display:block;background:#0e7490;color:#fff;cursor:pointer}#nestAsk button.g{background:#e3f2f3;color:#0e7490}`;
    document.head.appendChild(st);ask=document.createElement('div');ask.id='nestAsk';
    const who=P.name?T(`כש${P.name} ${P.g==='f'?'שולחת':'שולח'} לך משהו`,`when ${P.name} sends you something`):T('כשמשהו חדש מגיע','when something new arrives');
    if(kind!=='off'){const msg=kind==='install'?T('כדי לקבל התראות גם כשהאפליקציה סגורה, פותחים את Nest מהאייקון במסך הבית ולא מ-Safari.','To get notifications when the app is closed, open Nest from its Home Screen icon, not from Safari.'):T('ההתראות של Nest חסומות בטלפון. פותחים הגדרות ← התראות ← Nest ומאפשרים.','Nest notifications are blocked. Open Settings → Notifications → Nest and allow them.');
      ask.innerHTML=`<p>🔔 ${msg}</p><div class="b"><button id="aN">${T('הבנתי','Got it')}</button></div>`;document.body.appendChild(ask);
      ask.querySelector('#aN').onclick=()=>{try{localStorage.setItem('nest-push-hint',String(Date.now()))}catch(e){}hideAsk()};return}
    ask.innerHTML=`<p>🔔 ${T('לקבל התראה לטלפון','Get a phone notification')} ${who}?</p><div class="b"><button id="aY">${T('להפעיל','Turn on')}</button><button class="g" id="aN">${T('לא עכשיו','Not now')}</button></div>`;
    document.body.appendChild(ask);
    ask.querySelector('#aN').onclick=()=>{try{localStorage.setItem('nest-push-ask',String(Date.now()))}catch(e){}hideAsk()};
    ask.querySelector('#aY').onclick=()=>{try{localStorage.setItem('nest-push-ask',String(Date.now()))}catch(e){}enablePush().catch(e=>{hideAsk();console.warn(e)})}}

  /* ---------- start ---------- */
  let ready=null;
  function boot(){if(ready)return ready;ready=(async()=>{
    let {data:{session}}=await sb.auth.getSession();let note='';
    if(AUTHP){if(AUTHP.get('access_token')){const r=await sb.auth.setSession({access_token:AUTHP.get('access_token'),refresh_token:AUTHP.get('refresh_token')||''});
        if(!r.error&&r.data&&r.data.session){session=r.data.session;if(AUTHP.get('type')==='recovery')await newPassword()}}
      else note=T('הקישור כבר לא בתוקף. נכנסים עם הסיסמה או מבקשים קישור חדש.','That link has expired. Sign in with your password or ask for a new link.')}
    if(!session)session=await signIn(note);UID=session.user.id;
    let h=await myHome();if(!h){h=await chooseHome()}HH=h.household_id;MID=h.member_id;
    show(`<h1>Nest</h1><p>${T('מדליקים את האורות…','Turning on the lights…')}</p>`);
    await loadAll();scanMedia();hide();setTimeout(()=>initPush().catch(()=>{}),800);return true})();return ready}
  window.claude={use:async name=>{await boot();return name==='db'?DB:name==='user'?USER:name==='assets'?ASSETS:name==='downloads'?DLS:null}};
  window.NEST_SIGNOUT=async()=>{await sb.auth.signOut();location.reload()};
  if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('sw.js').catch(()=>{}));
})();
