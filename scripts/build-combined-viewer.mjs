import {cpSync, mkdirSync, writeFileSync} from 'node:fs';

const out='combined-dist';
mkdirSync(out,{recursive:true});
for(const asset of ['wayfinding','campus-model/overview','NavMe_wb.png','lift-route.js','preview-schedule.mjs','combined-scanpoints.js','mapsets','maps','triple','ar-floor-layers.svg','ar-nav-phone.svg']){
  cpSync('dashboard/public/'+asset,out+'/'+asset,{recursive:true});
}
function entry(folder,edit){
  mkdirSync(folder,{recursive:true});
  writeFileSync(folder+'/index.html',`<!doctype html><meta charset="utf-8"><title>UNCC combined wayfinding</title><script>
const url=new URL('/wayfinding/',location.origin);
url.search=location.search;
url.hash=location.hash;
url.searchParams.set('mp','1');
url.searchParams.set('b','uncc-main-campus');
url.searchParams.set('tourProvider','navme');
${edit?"url.searchParams.set('editScans','1');":''}
location.replace(url);
</script>`);
}
entry(out,false);
entry(out+'/scanpoint-editor',true);
