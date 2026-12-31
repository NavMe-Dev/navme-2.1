// Split along scan boundaries instead of dropping entire long partitions.
// Only use registered wall segments, preserving gaps such as door openings.
export function clipWalls(lines,covered){
  const result=[],seen=new Set();
  for(let i=0;i<lines.length;i+=4){
    const [x,z,u,v]=lines.slice(i,i+4),dx=u-x,dz=v-z;
    const length=Math.hypot(dx,dz),n=Math.ceil(length/.08);
    if(length<.48)continue;
    let start=-1;
    for(let j=0;j<=n;j++){
      const t=(j+.5)/n;
      if(j<n&&!covered(x+t*dx,z+t*dz)){
        if(start<0)start=j;
        continue;
      }
      if(start<0)continue;
      if((j-start)*length/n>=.45){
        const segment=[x+dx*start/n,z+dz*start/n,x+dx*j/n,z+dz*j/n].map(a=>Math.round(a*100)/100);
        const key=[segment.slice(0,2).join(','),segment.slice(2).join(',')].sort().join('/');
        if(!seen.has(key)){seen.add(key);result.push(...segment)}
      }
      start=-1;
    }
  }
  return result;
}
