const H={'content-type':'application/json; charset=utf-8','cache-control':'no-store'};
const J=(d,s=200)=>new Response(JSON.stringify(d),{status:s,headers:H});
const now=()=>Date.now(),DAY=864e5,TZ=3*36e5; // Iraq = UTC+3
const q=(env,sql,...a)=>env.DB.prepare(sql).bind(...a);
const esc=x=>String(x==null?'':x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function norm(ip){ // IPv6: compare only the first 64 bits
  if(!ip.includes(':'))return ip;
  const [a,b]=ip.split('::'),h=a?a.split(':'):[],t=b?b.split(':'):[];
  const full=b===undefined?h:[...h,...Array(Math.max(0,8-h.length-t.length)).fill('0'),...t];
  return full.slice(0,4).map(x=>x.replace(/^0+(?=.)/,'')).join(':')+'::/64';
}
function auth(r,env){
  const t=(r.headers.get('authorization')||'').replace(/^Bearer /,''),p=env.ADMIN_PASSWORD||'';
  if(!p||t.length!==p.length)return false;
  let d=0;for(let i=0;i<p.length;i++)d|=t.charCodeAt(i)^p.charCodeAt(i);return d===0;
}
const gen=()=>{const A='ABCDEFGHJKMNPQRSTUVWXYZ23456789',s=[...crypto.getRandomValues(new Uint8Array(8))].map(x=>A[x%A.length]).join('');return `TONY-${s.slice(0,4)}-${s.slice(4)}`};
const https=x=>{x=String(x||'').trim();return /^https:\/\//.test(x)?x.slice(0,500):''};
const s=(x,n)=>String(x||'').trim().slice(0,n);
const page=(t,body)=>new Response(`<!DOCTYPE html><html lang="ckb" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(t)}</title><style>body{margin:0 auto;background:#070a12;color:#e9edf7;font:16px/1.8 Vazirmatn,Tahoma,sans-serif;padding:18px;max-width:900px}video{width:100%;border-radius:14px;background:#000}pre{background:#111828;border:1px solid #202a44;border-radius:14px;padding:16px;overflow:auto;direction:ltr;text-align:left;max-height:70vh;white-space:pre;font-size:13px}button{background:linear-gradient(120deg,#f5c451,#ff9d2e);border:0;border-radius:12px;padding:12px 28px;font:inherit;font-weight:700;cursor:pointer;color:#1a1200}</style></head><body><h2>${esc(t)}</h2>${body}</body></html>`,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store'}});
const COPY=`document.getElementById('b').onclick=async()=>{const t=document.getElementById('k').textContent;try{await navigator.clipboard.writeText(t)}catch(e){const a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();document.execCommand('copy');a.remove()}document.getElementById('m').textContent='کۆپی کرا ✓'}`;

// VIP check: code must exist, not be expired, and belong to this IP (first use locks it)
async function check(req,env,code){
  const c=String(code||'').trim().toUpperCase(),ip=norm(req.headers.get('cf-connecting-ip')||'');
  if(!/^[\w-]{4,40}$/.test(c)||!ip)return 'invalid';
  const row=await q(env,'SELECT * FROM codes WHERE code=?',c).first();
  if(!row||(row.expires&&row.expires<now()))return 'invalid';
  if(!row.ip){
    await q(env,'UPDATE codes SET ip=?,bound_at=? WHERE code=? AND ip IS NULL',ip,now(),c).run();
    if((await q(env,'SELECT ip FROM codes WHERE code=?',c).first()).ip!==ip)return 'other_ip';
  }else if(row.ip!==ip)return 'other_ip';
  return 'ok';
}

export default{async fetch(req,env,ctx){
  const u=new URL(req.url),p=u.pathname,rawIp=req.headers.get('cf-connecting-ip')||'';

  if(p==='/api/posts')return J((await q(env,'SELECT id,ts,title,descr AS "desc",level,url FROM posts ORDER BY ts DESC LIMIT 60').all()).results);

  if(p==='/api/visit'&&req.method==='POST'){
    let b={};try{b=await req.json()}catch(e){}
    const cf=req.cf||{};
    if(rawIp){
      await q(env,'INSERT OR REPLACE INTO online_ips(ip,ts) VALUES(?,?)',rawIp,now()).run();
      if(!(await q(env,'SELECT 1 FROM visits WHERE ip=? AND ts>? LIMIT 1',rawIp,now()-18e5).first())){
        await q(env,'INSERT INTO visits(ts,ip,country,city,ua,path,ref) VALUES(?,?,?,?,?,?,?)',now(),rawIp,cf.country||'',cf.city||'',s(req.headers.get('user-agent'),200),s(b.path||'/',100),s(b.ref,200)).run();
        if(Math.random()<.02)ctx.waitUntil(q(env,'DELETE FROM visits WHERE ts<?',now()-30*DAY).run());
      }
    }
    return J({ok:1});
  }
  if(p==='/api/ping'&&req.method==='POST'){
    if(rawIp){await q(env,'INSERT OR REPLACE INTO online_ips(ip,ts) VALUES(?,?)',rawIp,now()).run();if(Math.random()<.02)ctx.waitUntil(q(env,'DELETE FROM online_ips WHERE ts<?',now()-36e5).run())}
    return J({ok:1});
  }

  if(p==='/api/vip'&&req.method==='POST'){
    let c='';try{c=String((await req.json()).code||'').trim().toUpperCase()}catch(e){}
    const st=await check(req,env,c);if(st!=='ok')return J({error:st},403);
    const C=encodeURIComponent(c);
    const rows=(await q(env,'SELECT id,kind,title,url,code,file FROM vip_items ORDER BY ts DESC LIMIT 60').all()).results;
    return J({items:rows.map(i=>({id:i.id,kind:i.kind,title:i.title,url:i.file?`${u.origin}/watch/${i.id}?c=${C}`:i.code?`${u.origin}/code/${i.id}?c=${C}`:i.url}))});
  }

  // viewer pages: video player / copyable code (same code+IP check)
  let m=p.match(/^\/(watch|code)\/([\w-]+)$/);
  if(m){
    const c=u.searchParams.get('c'),st=await check(req,env,c);
    if(st!=='ok')return page('نەتوانرا بکرێتەوە',`<p>${st==='other_ip'?'ئەم کۆدە بۆ IPیەکی تر بەستراوەتەوە.':'کۆدەکە هەڵەیە یان بەسەرچووە.'}</p>`);
    const it=await q(env,'SELECT * FROM vip_items WHERE id=?',m[2]).first(),C=encodeURIComponent(String(c).trim().toUpperCase());
    if(m[1]==='watch'&&it&&it.file)return page(it.title,`<video controls controlsList="nodownload" playsinline src="/file/${encodeURIComponent(it.file)}?c=${C}"></video>`);
    if(m[1]==='code'&&it&&it.code)return page(it.title,`<pre id="k">${esc(it.code)}</pre><p><button id="b">کۆپی کردن</button> <span id="m"></span></p><script>${COPY}</script>`);
    return page('نەدۆزرایەوە','<p>ئەم ناوەڕۆکە نەماوە.</p>');
  }
  m=p.match(/^\/file\/([\w.-]+)$/);
  if(m){
    if((await check(req,env,u.searchParams.get('c')))!=='ok')return new Response('forbidden',{status:403});
    const o=await env.BUCKET.get(m[1],{range:req.headers});if(!o)return new Response('not found',{status:404});
    const h=new Headers();o.writeHttpMetadata(h);h.set('etag',o.httpEtag);h.set('accept-ranges','bytes');h.set('cache-control','private, no-store');
    if(o.range){const off=o.range.offset||0,len=o.range.length==null?o.size-off:o.range.length;h.set('content-range',`bytes ${off}-${off+len-1}/${o.size}`);h.set('content-length',String(len))}
    return new Response(o.body,{status:o.range?206:200,headers:h});
  }

  if(p.startsWith('/api/admin/')){
    if(!auth(req,env))return J({error:'auth'},401);
    const a=p.slice(11),day=()=>Math.floor((now()+TZ)/DAY)*DAY-TZ;
    if(a==='data'){
      const cnt=async t=>(await q(env,'SELECT COUNT(DISTINCT ip) AS n FROM visits WHERE ts>?',t).first()).n,d30=now()-30*DAY;
      const [online,today,d7,d30n,total,codes,visits,countries,cities,posts,vip]=await Promise.all([
        q(env,'SELECT COUNT(*) AS n FROM online_ips WHERE ts>?',now()-6e4).first().then(r=>r.n),cnt(day()),cnt(now()-7*DAY),cnt(d30),
        q(env,'SELECT COUNT(*) AS n FROM visits').first().then(r=>r.n),
        q(env,'SELECT code,created,expires,ip,bound_at,note FROM codes ORDER BY created DESC LIMIT 200').all(),
        q(env,'SELECT ts,ip,country,city,ua,path FROM visits ORDER BY ts DESC LIMIT 100').all(),
        q(env,'SELECT country,COUNT(DISTINCT ip) AS n FROM visits WHERE ts>? GROUP BY country ORDER BY n DESC LIMIT 15',d30).all(),
        q(env,'SELECT country,city,COUNT(DISTINCT ip) AS n FROM visits WHERE ts>? GROUP BY country,city ORDER BY n DESC LIMIT 15',d30).all(),
        q(env,'SELECT id,title,level FROM posts ORDER BY ts DESC LIMIT 60').all(),
        q(env,'SELECT id,kind,title,url,file,code IS NOT NULL AS has_code FROM vip_items ORDER BY ts DESC LIMIT 60').all()]);
      return J({stats:{online,today,last7:d7,last30:d30n,total},codes:codes.results,visits:visits.results,countries:countries.results,cities:cities.results,posts:posts.results,vip:vip.results});
    }
    if(a==='up/part'&&req.method==='PUT'){
      const k=u.searchParams.get('key')||'';if(!/^[\w.-]+$/.test(k))return J({error:'bad'},400);
      const part=await env.BUCKET.resumeMultipartUpload(k,u.searchParams.get('uploadId')||'').uploadPart(+u.searchParams.get('n'),await req.arrayBuffer());
      return J({partNumber:part.partNumber,etag:part.etag});
    }
    let b={};try{b=await req.json()}catch(e){}
    const id='a'+now()+Math.random().toString(36).slice(2,5);
    if(a==='up/start'){
      const ext=(s(b.name,100).match(/\.(mp4|mov|webm|m4v|mkv)$/i)||[0,'mp4'])[1].toLowerCase(),key=`${now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
      const mp=await env.BUCKET.createMultipartUpload(key,{httpMetadata:{contentType:ext==='webm'?'video/webm':ext==='mov'?'video/quicktime':'video/mp4'}});
      return J({key,uploadId:mp.uploadId});
    }
    if(a==='up/done'&&/^[\w.-]+$/.test(String(b.key))){
      await env.BUCKET.resumeMultipartUpload(b.key,String(b.uploadId)).complete(b.parts);
      await q(env,'INSERT INTO vip_items(id,ts,kind,title,url,code,file) VALUES(?,?,?,?,?,?,?)',id,now(),'video',s(b.title,80)||'ڤیدیۆ','',null,b.key).run();
      return J({ok:1});
    }
    if(a==='post'&&s(b.title,80)){await q(env,'INSERT INTO posts(id,ts,title,descr,level,url) VALUES(?,?,?,?,?,?)',id,now(),s(b.title,80),s(b.desc,300),s(b.level,20)||'وانە',https(b.url)).run();return J({ok:1})}
    if(a==='vip'&&s(b.title,80)){
      const k=['video','indicator','rules'].includes(b.kind)?b.kind:'indicator';
      await q(env,'INSERT INTO vip_items(id,ts,kind,title,url,code,file) VALUES(?,?,?,?,?,?,?)',id,now(),k,s(b.title,80),https(b.url),s(b.code,20000)||null,null).run();return J({ok:1});
    }
    if(a==='del'&&['posts','vip_items'].includes(b.t)){
      if(b.t==='vip_items'){const r=await q(env,'SELECT file FROM vip_items WHERE id=?',String(b.id)).first();if(r&&r.file)await env.BUCKET.delete(r.file)}
      await q(env,`DELETE FROM ${b.t} WHERE id=?`,String(b.id)).run();return J({ok:1});
    }
    if(a==='code'){
      const c=(s(b.code,40)||gen()).toUpperCase();if(!/^[\w-]{4,40}$/.test(c))return J({error:'bad'},400);
      const exp=now()+Math.max(1,+b.days||30)*DAY;
      try{await q(env,'INSERT INTO codes(code,created,expires,note) VALUES(?,?,?,?)',c,now(),exp,s(b.note,60)).run()}catch(e){return J({error:'exists'},409)}
      return J({code:c,expires:exp});
    }
    if(a==='revoke'){await q(env,'DELETE FROM codes WHERE code=?',String(b.code)).run();return J({ok:1})}
    if(a==='reset'){await q(env,'UPDATE codes SET ip=NULL,bound_at=NULL WHERE code=?',String(b.code)).run();return J({ok:1})}
    return J({error:'bad'},400);
  }
  return env.ASSETS.fetch(req);
}};
