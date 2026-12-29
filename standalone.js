/* مكتبتي — standalone runtime: stands in for Claude's storage so the same app runs on its own.
   Data lives on this device; optionally synced through a private GitHub Gist (token kept on the device only). */
(function(){
  var K='mylib.gh';
  function get(){try{return JSON.parse(localStorage.getItem(K)||'{}')}catch(e){return {}}}
  function put(v){try{localStorage.setItem(K,JSON.stringify(v))}catch(e){}}
  var API='https://api.github.com';
  async function gh(path,opt){opt=opt||{};var c=get();var h={'Authorization':'Bearer '+c.token,'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};if(opt.body)h['Content-Type']='application/json';
    var r=await fetch(API+path,{method:opt.method||'GET',body:opt.body,headers:h,cache:'no-store'});
    if(!r.ok){var e=new Error('github '+r.status);e.status=r.status;throw e}return r.status===204?null:r.json()}
  async function findOrCreate(){var c=get();if(c.gist)return c.gist;
    for(var page=1;page<6;page++){var a=await gh('/gists?per_page=100&page='+page);var g=a.find(function(x){return x.description==='mylib-data'});
      if(g){c.gist=g.id;c.user=g.owner.login;put(c);return g.id}if(a.length<100)break}
    var n=await gh('/gists',{method:'POST',body:JSON.stringify({description:'mylib-data',public:false,files:{'mylib.json':{content:'{"docs":{}}'},'plan.json':{content:'{}'}}})});
    c.gist=n.id;c.user=n.owner.login;put(c);return n.id}
  var docs={},plan=null,cb=null,timer=null,dirty=false,pushing=null,changed={};
  async function remoteDocs(){var id=await findOrCreate();var g=await gh('/gists/'+id);var f=g.files['mylib.json'];
    var txt=f?(f.truncated?await (await fetch(f.raw_url,{cache:'no-store'})).text():f.content):'{}';try{return (JSON.parse(txt||'{}').docs)||{}}catch(e){return {}}}
  async function pull(){var r=await remoteDocs();
    /* never let an empty sync file wipe a library that is on this device: upload it instead */
    if(!Object.keys(r).length&&Object.keys(docs).length){Object.keys(docs).forEach(function(k){changed[k]=1});schedule();return null}
    docs=r;var c=get();c.last=new Date().toISOString();put(c);return docs}
  async function push(){dirty=false;var id=get().gist;if(!id)return;
    /* merge: start from what is saved now, apply only what changed here, so a device never overwrites another's books */
    var keys=Object.keys(changed);changed={};var merged;
    try{merged=await remoteDocs()}catch(e){keys.forEach(function(k){changed[k]=1});dirty=true;if(window.__syncErr)window.__syncErr(e);return}
    keys.forEach(function(k){if(k in docs)merged[k]=docs[k];else delete merged[k]});docs=merged;
    var files={'mylib.json':{content:JSON.stringify({v:1,saved:new Date().toISOString(),docs:docs})}};
    if(plan)files['plan.json']={content:JSON.stringify(plan)};
    pushing=gh('/gists/'+id,{method:'PATCH',body:JSON.stringify({files:files})}).then(function(){var c=get();c.last=new Date().toISOString();put(c);if(window.__syncOk)window.__syncOk()}).catch(function(e){keys.forEach(function(k){changed[k]=1});dirty=true;if(window.__syncErr)window.__syncErr(e)}).finally(function(){pushing=null});return pushing}
  function schedule(){dirty=true;clearTimeout(timer);timer=setTimeout(push,2500)}
  function snap(){var arr=Object.keys(docs).map(function(id){var v=docs[id];return {id:id,data:function(){return JSON.parse(JSON.stringify(v))}}});
    return {metadata:{hasPendingWrites:false,fromCache:false},size:arr.length,docs:arr}}
  var coll={doc:function(k){return {set:async function(v){docs[k]=JSON.parse(JSON.stringify(v));changed[k]=1;schedule()},delete:async function(){delete docs[k];changed[k]=1;schedule()}}},
    onSnapshot:function(fn,err){cb=fn;if(!get().token){setTimeout(function(){err&&err(new Error('local'))},0);return function(){}}
      pull().then(function(r){fn(snap())}).catch(function(e){err&&err(e)});return function(){}}};
  var nul={doc:function(){return {set:async function(){},delete:async function(){}}}};
  var db={collection:function(p){return p.indexOf('data/users/')===0?coll:nul},
    doc:function(p){return {set:async function(v){if(p==='plan/today'){plan=v;if(get().token&&get().gist)schedule()}}}}};

  /* ---- bring-your-own AI: Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible service ---- */
  var AK='mylib.ai';
  function aiGet(){try{return JSON.parse(localStorage.getItem(AK)||'{}')}catch(e){return {}}}
  var PROV={anthropic:{name:'Claude',model:'claude-sonnet-5-5'},openai:{name:'ChatGPT',model:'gpt-4o-mini'},gemini:{name:'Gemini',model:'gemini-2.5-flash'},custom:{name:'المساعد',model:''}};
  function aiName(){var c=aiGet();return c.key?(c.prov==='custom'&&c.name?c.name:(PROV[c.prov]||PROV.custom).name):''}
  function b64(file){return new Promise(function(ok,no){var r=new FileReader();r.onload=function(){var u=String(r.result);ok({url:u,mime:u.slice(5,u.indexOf(';')),data:u.slice(u.indexOf(',')+1)})};r.onerror=no;r.readAsDataURL(file)})}
  function err(code,msg){var e=new Error(msg||code);e.code=code;return e}
  async function call(prompt,o){o=o||{};var c=aiGet(),imgs=[];if(o.images)for(var i=0;i<o.images.length;i++)imgs.push(await b64(o.images[i]));
    var model=c.model||(PROV[c.prov]||{}).model,res,j;
    try{
      if(c.prov==='anthropic'){var content=imgs.map(function(x){return {type:'image',source:{type:'base64',media_type:x.mime,data:x.data}}});content.push({type:'text',text:prompt});
        res=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',signal:o.signal,headers:{'content-type':'application/json','x-api-key':c.key,'anthropic-version':'2023-06-01','anthropic-dangerous-direct-browser-access':'true'},body:JSON.stringify({model:model,max_tokens:1600,messages:[{role:'user',content:content}]})});
        j=await res.json();if(!res.ok)throw j;return (j.content||[]).map(function(x){return x.text||''}).join('')}
      if(c.prov==='gemini'){var parts=[{text:prompt}].concat(imgs.map(function(x){return {inline_data:{mime_type:x.mime,data:x.data}}}));
        res=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent?key='+encodeURIComponent(c.key),{method:'POST',signal:o.signal,headers:{'content-type':'application/json'},body:JSON.stringify({contents:[{parts:parts}]})});
        j=await res.json();if(!res.ok)throw j;return (((j.candidates||[])[0]||{}).content||{parts:[]}).parts.map(function(x){return x.text||''}).join('')}
      var base=(c.prov==='custom'&&c.url?c.url:'https://api.openai.com/v1').replace(/\/+$/,'');
      var msg=imgs.length?[{type:'text',text:prompt}].concat(imgs.map(function(x){return {type:'image_url',image_url:{url:x.url}}})):prompt;
      res=await fetch(base+'/chat/completions',{method:'POST',signal:o.signal,headers:{'content-type':'application/json','authorization':'Bearer '+c.key},body:JSON.stringify({model:model,messages:[{role:'user',content:msg}]})});
      j=await res.json();if(!res.ok)throw j;return (((j.choices||[])[0]||{}).message||{}).content||''}
    catch(e){if(e&&e.name==='AbortError')throw err('cancelled');if(res&&res.status===429)throw err('rate_limited');if(res&&(res.status===401||res.status===403))throw err('bad_key');if(e&&e.code)throw e;throw err('failed')}}
  var AI=async function(prompt,o){var t=await call(prompt,o);if(o&&o.onText)o.onText({text:t});return {text:t}};
  AI.json=async function(prompt,o){var t=await call(prompt+'\n\nReply with the JSON only, no other text.',o);var m=t.match(/[\[{][\s\S]*[\]}]/);if(!m)throw err('failed');return JSON.parse(m[0])};
  window.MYLIB_AI={get:aiGet,name:aiName,prov:PROV,save:function(v){try{v&&v.key?localStorage.setItem(AK,JSON.stringify(v)):localStorage.removeItem(AK)}catch(e){}},
    test:async function(v){var old=localStorage.getItem(AK);localStorage.setItem(AK,JSON.stringify(v));try{await call('Reply with the single word: OK')}finally{old?localStorage.setItem(AK,old):localStorage.removeItem(AK)}}};
  /* show the user's own assistant name wherever the interface says Claude (links to claude.ai keep their name) */
  if(aiName()&&aiName()!=='Claude'){var NM=aiName();var st=document.createElement('style');st.textContent='a[href*="claude.ai/new"]{display:none!important}';document.head?document.head.appendChild(st):document.addEventListener('DOMContentLoaded',function(){document.head.appendChild(st)});var fix=function(n){if(n.nodeType===3){if(n.nodeValue.indexOf('Claude')>=0&&!(n.parentElement&&n.parentElement.closest('a[href*="claude.ai"]')))n.nodeValue=n.nodeValue.split('Claude').join(NM)}else if(n.nodeType===1&&!n.closest('a[href*="claude.ai"]')){var w=document.createTreeWalker(n,4),x;while(x=w.nextNode())fix(x)}};
    new MutationObserver(function(ms){ms.forEach(function(m){m.addedNodes.forEach(fix);if(m.type==='characterData')fix(m.target)})}).observe(document.documentElement,{childList:true,subtree:true,characterData:true})}
  window.claude={use:async function(k){return k==='db'?db:k==='user'?{id:async function(){return 'me'}}:k==='sample'?(aiGet().key?AI:null):null}};
  document.addEventListener('visibilitychange',function(){var c=get();if(!c.token)return;
    if(document.visibilityState==='hidden'&&dirty){clearTimeout(timer);push()}
    else if(document.visibilityState==='visible'&&cb&&!dirty&&!pushing){pull().then(function(r){if(r)cb(snap())}).catch(function(){})}});
  window.MYLIB_SYNC={get:get,
    connect:async function(token){put({token:token.trim()});try{await gh('/user');await findOrCreate();return get()}catch(e){put({});throw e}},
    disconnect:function(){put({})},
    planUrl:function(){var c=get();return c.gist&&c.user?'https://gist.githubusercontent.com/'+c.user+'/'+c.gist+'/raw/plan.json':''}};
  if('serviceWorker' in navigator)window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){})});
})();
