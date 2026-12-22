import type {CatalogBook} from './catalogFacets';

export const defaultTopics=['投资理财','AI 与编程','商业管理','思维与心理','医学健康','科学通识'];
const patterns=[
 /投资|理财|基金|股票|金融|财务|财报|金钱|资产配置|财富|证券|交易策略|经济学|巴菲特/i,
 /人工智能|大模型|编程|代码|程序员?|开发者|算法|深度学习|机器学习|智能体|\b(ai|python|java|codex|token|agent|javascript|llm)\b/i,
 /商业|管理|组织|经营|创业|营销|领导力|战略|企业|公司|\bceo\b/i,
 /心理|逻辑|认知|思维|决策|思考|行为科学/i,
 /医学|健康|临床|急救|营养|疾病|睡眠/i,
 /科学|宇宙|物理|数学|天文|生物|地球|化学|自然史/i
];
const tagHints:[RegExp,string][]=[[/智能体|\bagent\b/i,'智能体'],[/实战|实操|案例|agent skills/i,'实战'],[/\bcodex\b/i,'Codex'],[/组织/,'组织变革'],[/金钱/,'行为金融'],[/\btoken\b/i,'大模型'],[/大模型|\bllm\b/i,'大模型'],[/基金/,'基金'],[/财务自由/,'家庭财务'],[/心理/,'心理学'],[/逻辑/,'逻辑学'],[/宇宙|天文/,'天文学'],[/入门/,'入门']];

// Manual batch suggestions are previews; automatic import uses separate, conservative rules on NAS and Android.
export function suggestTopic(book:CatalogBook&{description?:string;hints?:string[]},choices:string[]){
 const title=book.title.normalize('NFKC');
 const hints=[book.series,book.description,book.author,...(book.tags??[]),...(book.hints??[])].filter(Boolean);
 const ranked=defaultTopics.map((topic,i)=>{
  const pattern=patterns[i];
  const strong=i===2&&/组织|企业|经营|管理|\bCEO\b/i.test(title)||i===0&&/金钱|财务/.test(title);
  return {topic,score:(pattern.test(title)?3:0)+Math.min(3,hints.filter(text=>pattern.test(text!)).length)+(strong?2:0)};
 }).filter(item=>choices.includes(item.topic)).sort((a,b)=>b.score-a.score);
 const best=ranked[0];
 const topic=best&&best.score>=3&&best.score!==(ranked[1]?.score??0)?best.topic:'';
 const tags=[...new Set(tagHints.filter(([re,label])=>re.test(title)&&!book.tags?.includes(label)).map(([,label])=>label))].slice(0,Math.max(0,3-(book.tags?.length??0)));
 return {topic,tags};
}
