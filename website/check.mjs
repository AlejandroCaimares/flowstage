import assert from 'node:assert/strict'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
const root=join(import.meta.dirname,'app')
const read=file=>readFileSync(join(root,file),'utf8')
const files=readdirSync(root)
const sitemap=read('sitemap.xml')
const guide=read('llms.txt')
const pages=files.filter(f=>f.endsWith('.html'))
for(const file of pages.filter(name=>name.startsWith('compare-'))){
 const vendor=file.slice(8,-5)
 const panel=read('index.html').split('id="workflow-'+vendor+'"')[1].split('class="full-comparison"')[0]
 for(const html of [panel,read(file)]){
  if(vendor==='claude-design'){
   assert(html.includes('Built-in cross-device replay')&&!html.includes('plan-match'))
  }else{
   const prices=[...html.matchAll(/class="plan-value"><b>\$(\d+)<\/b>/g)].map(m=>Number(m[1]))
   assert.deepEqual(prices,[0,0,({figma:12,paper:16,subframe:20,magicpath:7,'magic-patterns':20})[vendor]])
   assert.equal(html.includes('Plan terms ↗'),html!==panel)
  }
 }
 assert(read('index.html').includes('data-vendor="'+vendor+'"'),vendor)
}
assert(!read('index.html').includes('id="scrub"'))
const brew=JSON.parse(read('tour/__fs/manifest.json')).flows.find(flow=>flow.id==='order-latte')
assert(read('index.html').includes(brew.steps.length+' steps on '+brew.surfaces.length+' devices'))
assert.equal(Object.keys(JSON.parse(read('../../package.json')).dependencies||{}).length,0)
const titles=new Set(),descriptions=new Set()
for(const file of pages){
 const html=read(file)
 const title=html.match(/<title>(.+?)<\/title>/)?.[1]
 const description=html.match(/name="description" content="([^"]+)"/)?.[1]
 const url=html.match(/rel="canonical" href="([^"]+)"/)?.[1]
 assert(title && !titles.has(title),file)
 assert(description && !descriptions.has(description),file)
 assert(url && sitemap.includes('<loc>'+url+'</loc>') && guide.includes('('+url+')'),file)
 assert.equal(html.match(/<h1>/g)?.length,1,file)
 JSON.parse(html.match(/ld\+json">(.+?)<\/script>/)[1])
 titles.add(title)
 descriptions.add(description)
 for(const [,href] of html.matchAll(/<[a-z][^>]*? (?:href|src)="([^"]+)"/g)){
  if(href.startsWith('https:')||href.startsWith('http:'))continue
  const [path,hash]=href.replace(/\?[^#]*/, '').split('#')
  const target=path==='./'?'index.html':path||file
  assert(existsSync(join(root,target)),file+' → '+href)
  if(hash&&!hash.startsWith('/'))assert(read(target).includes('id="'+hash+'"'),file+' → '+href)
 }
}
assert.equal(sitemap.match(/<loc>/g).length,pages.length)
console.log(pages.length+' pages checked for unique metadata, structured data, sitemap, agent index and local links')
