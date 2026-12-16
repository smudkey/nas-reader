// Network events may arrive before Android has installed the replacement route.
// Retry only a read, never the sync/upload operation that follows it.
export function createCatalogRecovery({select,read,enabled,wait=()=>new Promise(resolve=>setTimeout(resolve,900))}){
 let current;
 return {
  get pending(){return !!current;},
  cancel(){current=null;},
  async load(limit,force=false){
   const ticket={};
   current=ticket;
   const active=()=>current===ticket&&enabled();
   try{
    for(let attempt=0;attempt<2&&active();attempt++){
     try{
      await select(force||attempt>0);
      if(!active())return;
      const result=await read(limit);
      if(active())return result;
     }catch(error){
      if(!active())return;
      if(attempt||!['route','network','timeout','dns'].includes(String(error?.code)))throw error;
      await wait();
     }
    }
   }finally{
    if(current===ticket)current=null;
   }
  }
 };
}
