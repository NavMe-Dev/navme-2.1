import {openPak,output,sources} from './campus-paks.mjs';
import fs from 'node:fs';
import {buffer} from 'node:stream/consumers';
import sharp from 'sharp';

// Sequential ZIP reads, bounded decode jobs. Only retain small RGB samples
// for the overview. Close views reference the original JPEG files.
sharp.cache(false);
sharp.concurrency(1);
fs.mkdirSync(output,{recursive:true});
for (const source of sources) {
  const file=output+source.id+'.rgb';
  if (fs.existsSync(file)) continue;
  const {zip,textures}=await openPak(source);
  const fd=fs.openSync(file+'.partial','w');
  const jobs=textures.entries();
  let done=0;
  async function worker() {
    for (const [id,entry] of jobs) {
      const jpeg=await buffer(await zip.openReadStreamPromise(entry));
      const pixels=await sharp(jpeg).resize(96,96,{fit:'fill'}).removeAlpha().toColourspace('srgb').raw().toBuffer();
      fs.writeSync(fd,pixels,0,pixels.length,id*pixels.length);
      if (++done%500===0) console.log(source.name,done,textures.size);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  fs.closeSync(fd);
  zip.close();
  fs.renameSync(file+'.partial',file);
  console.log(source.name,done,'sampled');
}
