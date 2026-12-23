import sharp from 'sharp'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createWorker } from 'tesseract.js'
import { encodePhoto } from './retrieval-model.ts'
import { familyName, normalizeTerms, translate } from './retrieval-ontology.ts'
import { search } from './catalogue.ts'
import { fail } from './schema.ts'

const photos:string[] = JSON.parse(readFileSync(new URL('../data/discovery/photos.json',import.meta.url),'utf8'))
const modelDir = resolve(dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng')), '4.0.0_best_int')

async function referencePhotos() {
  const root = existsSync('dist/food1.webp') ? 'dist' : 'web/public'
  const output:{family:string;embedding:number[]}[] = []
  for(let i=0;i<photos.length;i++) {
    // One decorative sprite cell is generic fried rice; two more cells represent its exact menu variants.
    if(photos[i]==='Fried Rice') continue
    const image = sharp(resolve(root,'food'+(1+Math.floor(i/16))+'.webp'))
    const {width,height}=await image.metadata()
    const w=Math.floor(width!/4), h=Math.floor(height!/4)
    const crop = await image.extract({left:(i%4)*w,top:(Math.floor(i/4)%4)*h,width:w,height:h}).png().toBuffer()
    output.push({family:photos[i],embedding:await encodePhoto(crop)})
  }
  return output
}
let reference:ReturnType<typeof referencePhotos>|undefined
function cosine(a:number[],b:number[]) {
  let dot=0, an=0,bn=0
  for(let i=0;i<a.length;i++){dot+=a[i]*b[i];an+=a[i]*a[i];bn+=b[i]*b[i]}
  return dot/Math.sqrt(an*bn)
}
async function imageBuffer(buffer:Buffer) {
  try {
    const decoder=sharp(buffer,{limitInputPixels:12_000_000,failOn:'warning',pages:1})
    const meta=await decoder.metadata()
    if(!['png','webp','jpeg'].includes(meta.format??'') || meta.pages && meta.pages>1) throw Error('Unsupported image')
    return await decoder.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).flatten({background:'white'}).png().toBuffer()
  } catch {
    return fail('IMAGE','Choose a valid PNG, JPEG or WebP up to 4 MB and 12 megapixels.',400)
  }
}
let busy=false
export async function imageSearch(uid:number, mode:'menu'|'photo', buffer:Buffer) {
  if(busy) fail('BUSY','Another image is being processed. Try again shortly.',429)
  busy=true
  try {
    const png=await imageBuffer(buffer)
    let ranked:{family:string;score:number}[]=[]
    let text=''
    if(mode==='photo'){
      reference??=referencePhotos().catch(e=>{reference=undefined;throw e})
      const embedding=await encodePhoto(png)
      ranked=(await reference).map(r=>({family:r.family,score:cosine(r.embedding,embedding)})).sort((a,b)=>b.score-a.score)
    }else{
      const worker=await createWorker('eng',1,{langPath:modelDir,cacheMethod:'none'})
      try {text=(await worker.recognize(png)).data.text.slice(0,3000)}finally{await worker.terminate()}
      const recognized=' '+normalizeTerms(text)+' '
      const translated=' '+translate(text)+' '
      ranked=photos.map(family=>({family,score:recognized.includes(' '+normalizeTerms(family)+' ') || translated.includes(' '+translate(family)+' ')?1:0})).filter(r=>r.score>0)
      // Longest match at a position prevents "Masala Dosa" from duplicating "Mysore Masala Dosa".
      ranked=ranked.filter(a=>!ranked.some(b=>a!==b && b.family.includes(a.family) && !recognized.replaceAll(normalizeTerms(b.family),'').includes(normalizeTerms(a.family))))
    }
    const choices=search(uid,{},Number.MAX_SAFE_INTEGER).dishes
    const hits=ranked.flatMap(r=>{
      const dish=choices.find(d=>familyName(d.name)===r.family)
      return dish?[{...r,dish}]:[]
    }).slice(0,mode==='photo'?6:30)
    return {mode,hits,text:mode==='menu'?text:undefined,backend:mode==='menu'?'Tesseract English OCR':'CLIP ViT-B/32 image cosine'}
  }finally{busy=false}
}
