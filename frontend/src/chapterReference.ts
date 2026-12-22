// OCR often inserts spaces inside chapter numbers. Keep the matched length
// in source coordinates: render the number separately, never rewrite the line.
export const chapterPattern=/^(?:第[ \t　]*[零〇一二三四五六七八九十百千万两0-9０-９](?:[ \t　]*[零〇一二三四五六七八九十百千万两0-9０-９]){0,13}[ \t　]*(部分|(?:封信|幕)(?=$|[\s:：—–-])|[部篇卷章节節回讲])|(?:chapter|part|book)\s+(?:\d{1,4}|[ivxlcdm]{1,10}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ ‐‑-](?:one|two|three|four|five|six|seven|eight|nine))?)\b)/iu;
// References to other chapters often wrap before the first punctuation
// mark in a PDF. A page-local font estimate is weaker than a prose clause.
export function chapterReference(text:string){
  if(!text.startsWith('第'))return false;
  const prefix=chapterPattern.exec(text);
  if(!prefix)return false;
  const rest=text.slice(prefix[0].length).trimStart();
  return /^(?:和|与|及|以及|到|至|、|或|跟|—|~|～|-)\s*第\s*[零〇一二三四五六七八九十百千万两0-9０-９ ]+\s*[章節节篇卷部回讲]/u.test(rest)||
    /^(?:介绍了|讲述了|讨论了|说明了|分析了|指出了|讲解了|阐述了|涉及了|回顾了|探讨了|给出了|论述了)/u.test(rest)||
    /^(?:中|里|主要|重点|分别|详细|已经|曾经|将会|将|我们|还|则|又|也|所){1,3}(?:介绍|讲述|讨论|说明|分析|提到|指出|讲解|阐述|针对|涉及|回顾|探讨|给出|论述)/u.test(rest);
}
