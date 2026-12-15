import {useState,useEffect,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {Wifi,ShieldCheck,TriangleAlert,Smartphone,Server,ChevronRight,Activity,Info,CheckCircle2,BookOpen,
 Circle,CircleX,X,LockKeyhole,UserRound,KeyRound,Eye,EyeOff} from 'lucide-react';
import {connectionModes,parseNasOrigin} from './origin.mjs';
import {saveMode} from './local-collection.mjs';
import './connections.css';

function Mesh(){
 return <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
  {[0,1,2,3,4,5,6,7,8].map(i=><circle key={i} cx={4+8*(i%3)} cy={4+8*Math.floor(i/3)} r="2.7" opacity={[1,3,4,5].includes(i)?1:.34}/>)}
 </svg>;
}
const options={
 lan:{name:'家庭局域网',short:'家庭 Wi-Fi',icon:Wifi,example:'192.168.1.20:8765',description:'通过家中 Wi-Fi 连接 NAS 私有地址。',hint:'填写家中 NAS 的内网 IP 和端口。HTTP 未加密，仅限可信网络。'},
 tailscale:{name:'Tailscale 专网',short:'Tailscale',icon:Mesh,example:'100.101.102.103:8765',description:'在外使用，手机和 NAS 需接入同一专网。',hint:'先连接手机上的 Tailscale，再填写 NAS 的专网 IP 或 MagicDNS 名称和端口。'},
 https:{name:'HTTPS',short:'HTTPS',icon:ShieldCheck,example:'https://books.example.com',description:'适合外网访问，需要可信证书。',hint:'使用受信任的 HTTPS 地址，也支持 Tailscale Serve。'},
 public:{name:'公网 HTTP',short:'公网 HTTP',icon:TriangleAlert,example:'http://books.example.com:8765',description:'高级选项 · 明文传输，默认关闭。',hint:'明文连接，仅本次前台使用。不会自动重连或同步，建议使用 HTTPS。'}
};
function Sheet({title,close,children}){
 const ref=useRef();
 useEffect(()=>{const dialog=ref.current;dialog.showModal();return()=>dialog.close();},[]);
 return <dialog className="nas-sheet" ref={ref} aria-labelledby="sheet-title" onCancel={close} onClick={e=>{if(e.target===ref.current)close();}}>
  <div><header><h3 id="sheet-title">{title}</h3><button type="button" onClick={close} aria-label="关闭"><X/></button></header>{children}</div>
 </dialog>;
}

function Connection({reader,initial,refresh}){
 const [profile,setProfile]=useState(initial),[mode,setMode]=useState(initial.mode||'lan');
 const [address,setAddress]=useState(initial.addresses?.[mode]||initial.origin||'');
 const [username,setUsername]=useState(localStorage.getItem('reader:username')||'admin');
 const [password,setPassword]=useState(''),[visible,setVisible]=useState(false);
 const [busy,setBusy]=useState(''),[result,setResult]=useState(null),[sheet,setSheet]=useState('');
 const [risk,setRisk]=useState(false),[automatic,setAutomatic]=useState(!!initial.autoEnabled);
 const addr=useRef(),status=useRef();
 const {name,short,icon:Icon,example,hint}=options[mode],isPublic=mode==='public';
 const clear=()=>{setPassword('');setVisible(false);setRisk(false);setSheet('');setResult(null);};
 const choose=key=>{clear();setMode(key);setAddress(profile.addresses[key]||'');window.scrollTo(0,0);};
 const close=()=>{setRisk(false);setSheet('');};
 const local=async()=>{await reader.endTemporary();saveMode('local');location.replace('/index.html#library');};
 useEffect(()=>{
  const update=()=>{if(!document.hidden)reader.getProfile().then(setProfile).catch(()=>{});else clear();};
  document.addEventListener('visibilitychange',update);
  window.addEventListener('hashchange',clear);
  return()=>{document.removeEventListener('visibilitychange',update);window.removeEventListener('hashchange',clear);};
 },[]);
 function report(text,state='error'){
  setResult({text,state});
  requestAnimationFrame(()=>status.current?.scrollIntoView({block:'nearest'}));
 }
 async function run(action,confirmedOrigin){
  if(busy)return;
  let origin;
  try{origin=parseNasOrigin(address,mode);}
  catch(error){report(error.message);addr.current.focus();return;}
  const params={origin,mode};
  if(action==='login'){
   if(!username.trim())return report('请输入书库账号。');
   if(isPublic){
    if(!password)return report('公网 HTTP 每次登录都需要填写密码。');
    if(!risk||confirmedOrigin!==origin){setSheet(origin);return;}
   }
  }
  close();setBusy(action);setResult(null);
  try{
   if(action==='test'){
    const {needsSetup}=await reader.testConnection(params);
    report(needsSetup?'服务可访问，请先在网页端完成首次设置。':'书库服务可访问。'+(isPublic?'登录前需要单独确认。':'可使用书库账号登录。'),needsSetup?'warn':'ok');
   }else if(action==='save'){
    const next=await reader.saveProfile(params);
    setProfile(next);setAddress(origin);setPassword('');
    report('地址已保存，登录后才会使用该地址。','saved');void refresh();
   }else{
    const name=username.trim().toLowerCase(),supplied=password;
    setPassword('');setVisible(false);
    const next=await reader.loginNas({...params,username:name,password:supplied,link:automatic&&!isPublic,confirmedOrigin});
    const {value:identity}=await reader.offlineRequest({path:'/api/mobile/identity'});
    if((identity.username||'admin')!==name)throw Error('账号不符，请重新登录。');
    localStorage.setItem('reader:partition',identity.role==='reader'?identity.library:'');
    localStorage.setItem('reader:username',name);
    saveMode('nas');setProfile(next);
    location.replace('/index.html#library');
   }
  }catch(e){report(String(e.code)==='401'?'请检查账号和密码，或重新登录。':e.message||'无法连接 NAS。');}
  finally{setBusy('');}
 }
 const StatusIcon=result?.state==='error'||isPublic?TriangleAlert:result?CheckCircle2:Info;
 return <div className="nas-connect" data-mode={mode}>
  <form onSubmit={e=>{e.preventDefault();void run('login');}}>
   <fieldset disabled={!!busy||profile.temporary}>
    <div className="nas-card">
     <button type="button" className="nas-switch" onClick={()=>setSheet('methods')} aria-haspopup="dialog">
      <i><Icon/></i><strong>{name}</strong><span>切换方式<ChevronRight/></span>
     </button>
     <div className="nas-route" data-ready={result?.state==='ok'}>
      <span><Smartphone/>本机</span><b/><span><Icon/>{short}</span><b/><span><Server/>NAS 书库</span>
     </div>
     <div className="nas-fields">
      <header><label htmlFor="nas-endpoint">书库地址</label>
       <button type="button" onClick={()=>run('test')}><Activity/>{busy==='test'?'测试中…':result?.state==='error'?'重试连接':'测试连接'}</button>
      </header>
      <div className="nas-input"><input ref={addr} id="nas-endpoint" type="text" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false}
       maxLength={255} placeholder={example} value={address} onChange={e=>{clear();setAddress(e.target.value);}}/>
       {address&&<button type="button" aria-label="清空地址" onClick={()=>{clear();setAddress('');addr.current.focus();}}><CircleX/></button>}
      </div>
      <p ref={status} role="status" className="nas-hint" data-state={result?.state}><StatusIcon/>{result?.text||hint}</p>
     </div>
    </div>
    {!profile.temporary&&<div className="nas-card nas-fields">
     <header><strong>书库账号</strong><small><LockKeyhole/>不保存密码</small></header>
     <label htmlFor="account-name">账号</label>
     <div className="nas-input"><UserRound/><input id="account-name" autoComplete="username" value={username} maxLength={40} onFocus={e=>e.target.select()} onChange={e=>{clear();setUsername(e.target.value);}}/></div>
     <label htmlFor="account-secret">密码</label>
     <div className="nas-input"><KeyRound/><input id="account-secret" autoComplete="off" type={visible?'text':'password'} placeholder={isPublic?'请输入密码':'已有登录会话可留空'} value={password} maxLength={4096} onChange={e=>setPassword(e.target.value)}/>
      <button type="button" aria-label={visible?'隐藏密码':'显示密码'} onClick={()=>setVisible(!visible)}>{visible?<EyeOff/>:<Eye/>}</button>
     </div>
     <div className="nas-actions">
      <button className="secondary" type="button" onClick={()=>run('save')}>{busy==='save'?'保存中…':'仅保存地址'}</button>
      <button className="primary" type="submit">{busy==='login'?'正在登录…':isPublic?'临时登录':'登录并同步'}</button>
     </div>
    </div>}
   </fieldset>
  </form>
  <button type="button" disabled={!!busy} className="nas-local" onClick={local}><BookOpen/>{profile.temporary?'结束本次连接，返回本地书库':'使用本地书库'}</button>
  {!isPublic&&<div className="nas-card nas-fields">
   <label className="nas-auto">智能切换<input type="checkbox" role="switch" checked={automatic} disabled={!!busy}
    onChange={async e=>{
     try{const next=await reader.setAutomatic({enabled:e.target.checked});setAutomatic(next.autoEnabled);setProfile(next);}
     catch(error){report(error.message);}
    }}/></label>
   <p className="settings-help">优先家庭局域网，其次 Tailscale、HTTPS。开启后，登录新地址时关联同一书库及账号，共用下载和阅读记录。{profile.linked>=2?'已关联 '+profile.linked+' 个地址。':'请先分别登录两个地址。'}</p>
  </div>}
  {sheet==='methods'?<Sheet title="选择连接方式" close={close}>
   {connectionModes.map(key=>{
    const {icon:Symbol,name,description}=options[key],Selected=key===mode?CheckCircle2:Circle;
    return <button type="button" key={key} data-mode={key} className="nas-method" aria-pressed={key===mode} onClick={()=>key===mode?close():choose(key)}>
     <i><Symbol/></i><span><strong>{name}</strong><small>{description}</small></span><Selected/>
    </button>;
   })}
   <p>每种方式可保存一个地址。切换后需重新验证，不会自动改用公网 HTTP。</p>
  </Sheet>:sheet&&<Sheet title="允许本次公网 HTTP 登录？" close={close}>
   <strong className="nas-target">{sheet}</strong>
   <p className="nas-hint" data-state="warn"><TriangleAlert/>连接未加密，沿途网络可能读取或篡改账号、密码与书库内容。</p>
   <p>授权仅限上述地址，切到后台或退出即失效。不会自动重连或在后台上传图书和笔记。</p>
   <label className="settings-check"><input type="checkbox" checked={risk} onChange={e=>setRisk(e.target.checked)}/>我了解风险，仅本次允许</label>
   <button type="button" className="primary" onClick={()=>choose('https')}>改用 HTTPS</button>
   <button type="button" className="secondary" disabled={!risk} onClick={()=>run('login',sheet)}>仅本次登录</button>
  </Sheet>}
 </div>;
}

export async function mountConnection(form,reader,refresh){
 const initial=await reader.getProfile();
 const root=document.createElement('div');
 form.replaceWith(root);
 root.closest('.settings-detail').classList.add('nas-settings');
 createRoot(root).render(<Connection reader={reader} initial={initial} refresh={refresh}/>);
}
