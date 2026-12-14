export function durationAxis(values:number[]){
 const peak=values.reduce((a,b)=>Math.max(a,b),0);
 const [unit,divisor]=peak>=3600?['小时',3600] as const:peak>=60?['分钟',60] as const:['秒',1] as const;
 const top=peak/divisor;
 const step=top<=2&&divisor>1 ? .25 : top<=10 ? 1 : Math.pow(10,Math.max(0,Math.floor(Math.log10(top))-1));
 const ceiling=Math.max(2*step,Math.ceil(top/(step*2))*step*2);
 return {unit,ceiling,ratio:(seconds:number)=>seconds/(ceiling*divisor)};
}

export function trendPeriod(daily:Record<string,number>){
 const entries=Object.entries(daily);
 const monthly=entries.length>100;
 const yearly=entries.length>3653;
 const points=new Map<string,number>();
 for(const [day,value] of entries){
  const period=yearly?day.slice(0,4):monthly?day.slice(0,7):day;
  points.set(period,(points.get(period)??0)+value);
 }
 return {unit:yearly?'年':monthly?'月':'日',points:[...points]};
}
