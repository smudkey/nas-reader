const endpoint='https://api.github.com/repos/smudkey/nas-reader/releases/latest';
function parse(tag){
 const match=/^v?(\d+)\.(\d+)\.(\d+)(?:-r(\d+))?$/i.exec(tag);
 if(!match)throw new Error('暂时无法识别发行版本。');
 return match.slice(1).map(n=>Number(n||0));
}
export function releaseInfo(current,release){
 if(release.draft||release.prerelease)throw new Error('暂无正式发行版。');
 const next=parse(release.tag_name),installed=parse(current);
 const diff=next.map((n,i)=>n-installed[i]).find(n=>n!==0)??0;
 const apk=release.assets?.some(asset=>asset.state==='uploaded'&&asset.size>0&&/\.apk$/i.test(asset.name));
 return {newer:diff>0,apk:!!apk,tag:release.tag_name};
}
export function setupUpdates(version,reader){
 const check=document.getElementById('check-release'),open=document.getElementById('open-release');
 const status=document.getElementById('release-result');
 document.getElementById('app-update').hidden=false;
 document.getElementById('about-summary').textContent='账户状态、版本、检查更新';
 check.onclick=async()=>{
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  check.disabled=true;open.hidden=true;status.classList.remove('error');status.textContent='正在检查更新…';
  try{
   const res=await fetch(endpoint,{credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
   if(!res.ok)throw new Error(String(res.status));
   const info=releaseInfo(version,await res.json());
   status.textContent=!info.newer?'当前已是最新版本。':info.apk?'发现新版本 '+info.tag+'，请下载 APK 覆盖安装。':'已发布 '+info.tag+'，暂未提供安卓安装包。';
   open.hidden=!info.newer;
  }catch{
   status.classList.add('error');status.textContent='暂时无法检查更新。请检查网络或直接查看发行页。';open.hidden=false;
  }finally{clearTimeout(timer);check.disabled=false;}
 };
 open.onclick=async()=>{
  try{await reader.openReleasePage();}
  catch{status.textContent='请在浏览器打开 https://github.com/smudkey/nas-reader/releases/latest';}
 };
}
