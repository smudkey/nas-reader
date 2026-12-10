import {chooseProgress,clearMatchingProgressConflict} from './offline-state.mjs';
import {epubStartCfi,textReadingAnchor} from './reading-location.mjs';

export const progressConflicts=entries=>entries.filter(entry=>!entry.book?.removed&&!!clearMatchingProgressConflict(entry.state)?.conflict);

export function progressChoiceHref(conflicts){
 return '#'+new URLSearchParams({progress:conflicts.length===1?String(conflicts[0].key):''});
}

export function readProgressChoice(hash){
 const params=new URLSearchParams(hash.replace(/^#/,'').split('?')[0]);
 return params.has('progress')?{key:params.get('progress')??''}:null;
}

export function progressConflictRevision(state){
 if(!state?.conflict)return '';
 return JSON.stringify([state.draft?.id??null,state.status??null,state.position??null,
  state.conflict.status??null,state.conflict.progress?.updated??null,state.conflict.progress?.position??null]);
}

export function confirmedProgress(state,revision,keepPhone,id){
 if(!revision||revision!==progressConflictRevision(state))return state;
 return chooseProgress(state,keepPhone,id);
}

export function progressLocation(position,status){
 if(status==='finished')return '已读完';
 if(!position||!Object.keys(position).length)return '尚无阅读记录';
 const {fraction,section,mode}=position;
 const percentage=Number.isFinite(fraction)?Math.round(Math.max(0,Math.min(1,fraction))*100)+'%':'';
 const original=mode==='original'&&Number.isInteger(section)?'原第 '+(section+1)+' 页':'';
 return [original,percentage].filter(Boolean).join(' · ')||(Number.isInteger(section)?'第 '+(section+1)+' 节':'已记录阅读位置');
}

export function progressComparison(a,aStatus,b,bStatus){
 const simple=[progressLocation(a,aStatus),progressLocation(b,bStatus)];
 if(simple[0]!==simple[1])return simple;
 const more=(position,status)=>{
  const anchor=textReadingAnchor(position);
  if(anchor)return '第 '+(anchor.section+1)+' 节 · '+(anchor.paragraph<0?'篇首':'第 '+(anchor.paragraph+1)+' 段 · 段内位置 '+(anchor.offset+1));
  const cfi=epubStartCfi(position?.cfi);
  if(cfi)return 'EPUB 位置 '+cfi;
  if(Number.isFinite(position?.fraction))return (position.fraction*100).toFixed(3).replace(/\.?0+$/u,'')+'%'+(Number.isInteger(position.section)?' · 第 '+(position.section+1)+' 节':'');
  return progressLocation(position,status);
 };
 const precise=[more(a,aStatus),more(b,bStatus)];
 if(precise[0]!==precise[1])return simple.map((label,index)=>label===precise[index]?label:label+' · '+precise[index]);
 const mode=position=>({text:'文字重排',epub:'EPUB 原书',original:'PDF 原页'})[position?.mode];
 return precise.map((label,index)=>[label,mode(index===0?a:b)].filter(Boolean).join(' · '));
}
