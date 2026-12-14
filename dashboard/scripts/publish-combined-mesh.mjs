import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// Called by the local combined editor after a successful save. Both profiles
// remain independent; deployment publishes these files with the viewer.
export function publishCombinedMesh(profile, bytes, revision, elevators) {
  if (!['default','step_free'].includes(profile)) throw Error('Unknown mesh profile');
  const directory = new URL('../public/triple/', import.meta.url);
  const file = fileURLToPath(new URL(profile+'.navmesh', directory));
  const manifest = fileURLToPath(new URL('profiles.json', directory));
  const profiles = JSON.parse(fs.readFileSync(manifest,'utf8'));
  const row = profiles.find(item=>item.id===profile);
  if (!row) throw Error('Missing combined mesh publication profile');
  fs.writeFileSync(file+'.tmp',bytes);
  fs.renameSync(file+'.tmp',file);
  Object.assign(row,{revision,media_url:'/triple/'+profile+'.navmesh?v='+revision,metadata:{...row.metadata,elevators}});
  fs.writeFileSync(manifest+'.tmp',JSON.stringify(profiles));
  fs.renameSync(manifest+'.tmp',manifest);
}
