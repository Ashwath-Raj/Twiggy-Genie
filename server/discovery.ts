import express, { type Express } from 'express'
import { z } from 'zod'
import { discover } from './retrieval-hybrid.ts'
import { imageSearch } from './discovery-media.ts'
import { aliasesFor, description, dietaryDefinitions, familyName } from './retrieval-ontology.ts'
import { item, validate, search, memory } from './catalogue.ts'
import { declaration } from './declarations.ts'
import { combine, effective } from './policy.ts'
import { did, fail, filters } from './schema.ts'
import { datasetVersion } from './control-runtime.ts'
import { requireOperator } from './roles.ts'
import { collectionInput, explore } from './discovery-explorer.ts'

const input = z.strictObject({
  query:z.string().trim().min(1).max(100),limit:z.int().min(1).max(100).optional(),
  filters:filters.omit({query:true,limit:true,open_only:true,city:true}).optional(),
})
export function foodGraph(uid:number,id:string) {
  const profile=effective(uid)
  const d=item(id,profile)
  validate(d,profile)
  if(d.price>profile.budget) fail('BUDGET','Outside your budget.')
  const family=familyName(d.name)
  const edges:{from:string;relation:string;to:string;source:string}[]=[]
  const edge=(from:string,relation:string,to:string,source:string)=>edges.push({from,relation,to,source})
  edge(d.restaurant,'SERVES',d.name,d.restaurant_id)
  edge(d.restaurant,'BELONGS_TO',d.cuisine,d.restaurant_id)
  edge(d.name,'DISH_FAMILY',family,d.id)
  edge(d.name,'DIET_CLASS',d.veg_type,d.id)
  for(const a of d.allergens) edge(d.name,'DECLARES_ALLERGEN',a,d.id)
  const aliases=aliasesFor(family+' '+description(family))
  for(const {term,aliases:words} of aliases) {
    edge(family,'RELATED_TERM',term,'curated retrieval vocabulary')
    for(const a of words) edge(a,'ALIAS_OF',term,'curated retrieval vocabulary')
  }
  // A lexical dish name is not an ingredient list. Connect terminology to labels only.
  const terminology:Record<string,string>={peanut:'peanut',paneer:'dairy',egg:'egg',prawn:'shellfish',crab:'shellfish'}
  for(const {term} of aliases) if(terminology[term]) edge(term,'ALLERGEN_TERMINOLOGY',terminology[term],'food vocabulary')
  const m=memory(uid)
  if(m.dishes.includes(d.name))edge('You','PREFERS',d.name,'current account memory')
  if(m.enabled) {
    const fact=m.facts.find(f=>f.kind==='dish' && f.value===d.name)
    for(const order of fact?.orderIds??[])edge('You','ORDERED',d.name,order)
  }
  const peers=search(uid,{cuisine:d.cuisine},100).dishes.filter(x=>familyName(x.name)!==family)
  for(const n of [...new Set(peers.map(x=>familyName(x.name)))].slice(0,3))edge(family,'SHARES_CUISINE',n,d.cuisine)
  return {family,edges,dietaryDefinitions,ingredientEvidence:'The source menu does not list ingredients.'}
}
export function mountDiscovery(app:Express) {
  app.post('/api/discovery/explore', requireOperator, async(req,res)=>{
    const {query,collection}=collectionInput.parse(req.body)
    res.json(await explore(res.locals.uid,collection,query))
  })
  app.post('/api/discovery/search',async(req,res)=>{
    const q=input.parse(req.body)
    const declared=declaration(q.query).restrictions
    if(declared.unresolved) return res.json({query:q.query,hits:[],excluded:['The catalogue cannot verify that restriction.'],backend:'policy',eligibleFamilies:0})
    const limits=combine(declared,{allergens:q.filters?.exclude_allergens??[],diet:q.filters?.diet,budget:q.filters?.max_price})
    const safeFilters={...q.filters,diet:limits.diet,exclude_allergens:limits.allergens,max_price:limits.budget}
    const result=await discover(res.locals.uid,q.query,safeFilters,q.limit)
    const p=effective(res.locals.uid)
    res.json({...result,version:datasetVersion(), filters:{...safeFilters,city:p.city,diet:combine(p,limits).diet,exclude_allergens:combine(p,limits).allergens,max_price:Math.min(p.budget,limits.budget??Infinity),open_only:true}})
  })
  app.get('/api/discovery/graph/:id',(req,res)=>res.json(foodGraph(res.locals.uid,did.parse(req.params.id))))
  app.post('/api/discovery/image/:mode',express.raw({type:['image/png','image/jpeg','image/webp'],limit:'4mb'}),async(req,res)=>{
    const mode=z.enum(['menu','photo']).parse(req.params.mode)
    if(!Buffer.isBuffer(req.body)) fail('IMAGE','Upload PNG, JPEG or WebP image bytes.',415)
    res.json(await imageSearch(res.locals.uid,mode,req.body))
  })
}
