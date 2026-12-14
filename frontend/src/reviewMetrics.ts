export type Period='week'|'month'|'year';
export type Range={start:string;end:string};
export type RecordRow={title:string;days:Record<string,number>};
export type Totals={daily:Record<string,number>;titles:Record<string,string>;per_book:Record<string,{seconds:number}>;words?:number};
const day=86400000;
const iso=(t:number)=>new Date(t).toISOString().slice(0,10);
export function periodDates(today:string,unit:Period,offset:number){
 const date=new Date(today+'T00:00:00Z');
 const y=date.getUTCFullYear(),m=date.getUTCMonth();
 const first=(n:number)=>unit==='year'?Date.UTC(y+n,0,1):unit==='month'?Date.UTC(y,m+n,1):
  date.getTime()+day*(7*n-(date.getUTCDay()+6)%7);
 const start=first(offset),stop=first(offset+1)-day;
 const end=Math.min(stop,date.getTime());
 const prev=first(offset-1);
 // Compare year-to-date by calendar date, including years either side of a leap day.
 const comparable=unit==='year'?Math.min(Date.UTC(y-1,m,date.getUTCDate()),Date.UTC(y-1,m+1,0)):prev+(end-start);
 const prevEnd=offset===0&&end<stop?Math.min(start-day,comparable):start-day;
 return {current:{start:iso(start),end:iso(end)},previous:{start:iso(prev),end:iso(prevEnd)}};
}
export function localTotals(rows:RecordRow[],range:Range):Totals{
 const daily:Record<string,number>={},titles:Record<string,string>={},per_book:Totals['per_book']={};
 rows.forEach(({title,days},i)=>{
  let seconds=0;
  for(const [key,value] of Object.entries(days)){
   if(key<range.start||key>range.end)continue;
   daily[key]=(daily[key]??0)+value;seconds+=value;
  }
  if(seconds>0){titles[i]=title;per_book[i]={seconds};}
 });
 return {daily,titles,per_book};
}
export function review(data:Totals,range:Range,goal:number){
 const days:{date:string;seconds:number}[]=[];
 let seconds=0,active=0,longest=0,streak=0,achieved=0;
 for(let t=Date.parse(range.start);t<=Date.parse(range.end);t+=day){
  const date=iso(t),value=data.daily[date]??0;
  days.push({date,seconds:value});
  seconds+=value;
  if(value>0){active++;streak++;}else streak=0;
  if(value>=goal*60)achieved++;
  longest=Math.max(longest,streak);
 }
 const best=days.reduce((max,item)=>item.seconds>max.seconds?item:max,days[0]);
 const books=Object.entries(data.per_book).filter(([,value])=>value.seconds>0)
  .map(([id,value])=>({title:data.titles[id]||'图书记录',seconds:value.seconds}))
  .sort((a,b)=>b.seconds-a.seconds);
 return {seconds,active,longest,achieved,best,books,days,words:data.words};
}
