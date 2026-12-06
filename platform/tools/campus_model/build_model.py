"""Build a photograph-textured NavMe campus from a processed campus asset directory."""
import argparse
import ctypes
import functools
import gzip
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree


def write_buffer(path, arrays):
    with path.open('wb') as raw, gzip.GzipFile(fileobj=raw,mode='wb',compresslevel=2,mtime=0) as stream:
        for array in arrays:
            stream.write(array.tobytes())


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('assets',type=Path)
    parser.add_argument('output',type=Path)
    args=parser.parse_args()
    source=args.assets/'surface-v1'
    out=args.output
    out.mkdir(parents=True,exist_ok=True)
    (out/'photos').mkdir(exist_ok=True)
    manifest=json.loads((source/'manifest.json').read_text())
    metadata=json.loads((args.assets/'meta.json').read_text())
    scans=metadata['sweeps']
    (out/'scan-links.json').write_text(json.dumps(metadata['edges'],separators=(',',':')))
    eyes=np.array([[s['x'],s['y'],s['z']] for s in scans],'f')
    yaw=np.deg2rad([s.get('panoYaw',0) for s in scans])
    faces='frblud'
    available=[i for i,s in enumerate(scans) if all((args.assets/'tiles'/f"{s['id']:03}"/'1'/f'{f}0_0.webp').is_file() for f in faces)]
    if not available: raise ValueError('No complete panorama captures found')

    @functools.lru_cache(maxsize=48)
    def atlas(i):
        name=out/'photos'/f'{i}.jpg'
        if not name.exists():
            canvas=Image.new('RGB',(1536,1024))
            for j,f in enumerate(faces):
                file=args.assets/'tiles'/f"{scans[i]['id']:03}"/'1'/f'{f}0_0.webp'
                with Image.open(file) as im: canvas.paste(im.convert('RGB').resize((512,512)),((j%3)*512,(j//3)*512))
            canvas.save(name,quality=90,subsampling=0)
        with Image.open(name) as im: return np.asarray(im.convert('RGB'))

    def photo_colors(i,points):
        x,y,z=(points-eyes[i]).T
        c,s=np.cos(yaw[i]),np.sin(yaw[i]);x,y=c*x-s*y,s*x+c*y
        axis=np.abs([x,y,z]).argmax(axis=0)
        f=np.where(axis==0,np.where(x>=0,0,2),np.where(axis==1,np.where(y<0,1,3),np.where(z>=0,4,5)))
        den=np.maximum(np.maximum.reduce([abs(x),abs(y),abs(z)]),1.e-6)
        u=np.choose(f,[-y,-x,y,x,-y,-y])/den
        v=np.choose(f,[z,z,z,z,-x,x])/den
        col=np.clip(((u+1)*256).astype(int),0,511)+(f%3)*512
        row=np.clip(((1-v)*256).astype(int),0,511)+(f//3)*512
        return atlas(i)[row,col]

    def batch_data(batch):
        return np.frombuffer(gzip.decompress((source/batch['geometry']).read_bytes()),'<f4').reshape(-1,5)

    with tempfile.TemporaryDirectory() as tmp:
        libfile=Path(tmp)/'visibility.so'
        subprocess.run(['c++','-std=c++17','-O3','-shared','-fPIC',str(Path(__file__).with_name('visibility.cpp')),'-o',str(libfile)],check=True)
        lib=ctypes.CDLL(str(libfile))
        ptr=ctypes.c_void_p;integer=ctypes.c_int
        lib.initialize.argtypes=[ptr,integer];lib.calibrate.argtypes=[ptr,integer]
        lib.select_scans.argtypes=[ptr,integer,ptr,ptr,integer,ptr]
        packed=np.empty((manifest['triangles'],3,3),'f')
        off=0
        for tile in manifest['tiles']:
            for batch in tile['batches']:
                xyz=batch_data(batch)[:,:3].reshape(-1,3,3)
                packed[off:off+len(xyz)]=xyz;off+=len(xyz)
        assert off==len(packed)
        lib.initialize(packed.ctypes.data,off)
        lib.calibrate(eyes.ctypes.data,len(eyes))
        scan_ids=np.array(available,dtype='i')
        index=cKDTree(eyes[scan_ids])
        used=set();covered=0;off=0;tiles=[]
        for number,tile in enumerate(manifest['tiles']):
            n=sum(b['vertices']//3 for b in tile['batches'])
            tri=packed[off:off+n];off+=n
            k=min(6,len(scan_ids))
            nearest=scan_ids[index.query(tri.mean(axis=1),k=k)[1]].astype('i')
            assignment=np.full(n,-1,'i')
            lib.select_scans(tri.ctypes.data,n,eyes.ctypes.data,nearest.ctypes.data,k,assignment.ctypes.data)
            covered+=int((assignment>=0).sum())
            order=assignment.argsort(kind='stable')
            groups,counts=np.unique(assignment[order],return_counts=True)
            colors=np.zeros((n,3,3),'B')
            begin=0
            for b in tile['batches']:
                count=b['vertices']//3
                missing=np.where(assignment[begin:begin+count]<0)[0]
                if len(missing):
                    uv=batch_data(b).reshape(-1,3,5)[missing,:,3:]
                    with Image.open(source/b['texture']) as image:
                        im=np.asarray(image.convert('RGB'));h,w=im.shape[:2]
                        colors[begin+missing]=im[np.clip(((1-uv[:,:,1])*h).astype(int),0,h-1),np.clip((uv[:,:,0]*w).astype(int),0,w-1)]
                begin+=count
            for i in groups[groups>=0]:
                used.add(int(i));mask=assignment==i
                colors[mask]=photo_colors(int(i),tri[mask].reshape(-1,3)).reshape(-1,3,3)
            xyz=tri.reshape(-1,3);lo=xyz.min(axis=0);hi=xyz.max(axis=0)
            span=np.maximum(hi-lo,1.e-5)
            def quantize(points):return np.rint(np.clip((points-lo)/span,0,1)*65535).astype('<u2')
            stem=tile['id']
            write_buffer(out/(stem+'.bin.gz'),[quantize(tri[order]),colors[order]])
            # Per-tile vertex clustering preserves each tile's full spatial extent.
            cells=np.floor(xyz/.65).astype(np.int64)
            cells-=cells.min(axis=0)
            codes=(cells[:,0]*(cells[:,1].max()+1)+cells[:,1])*(cells[:,2].max()+1)+cells[:,2]
            _,inv,num=np.unique(codes,return_inverse=True,return_counts=True)
            def average(array):return np.stack([np.bincount(inv,weights=v)/num for v in array.T],axis=1)
            lod=average(xyz);rgb=np.rint(average(colors.reshape(-1,3))).astype('B')
            indices=inv.reshape(-1,3)
            indices=indices[(indices[:,0]!=indices[:,1])&(indices[:,0]!=indices[:,2])&(indices[:,1]!=indices[:,2])].astype('<u4')
            if not len(indices):
                lod=xyz;rgb=colors.reshape(-1,3);indices=np.arange(len(xyz),dtype='<u4').reshape(-1,3)
            write_buffer(out/(stem+'.lod.gz'),[quantize(lod),rgb,indices])
            tiles.append(dict(id=stem,min=lo.tolist(),max=hi.tolist(),n=n*3,groups=list(zip(groups.tolist(),(counts*3).tolist())),lod=len(lod),indices=indices.size))
            if number%40==0:print(f'{number+1}/{len(manifest["tiles"])} tiles',flush=True)
        result=dict(tiles=tiles,scans=[[*map(float,eye),float(y)] for eye,y in zip(eyes,yaw)],triangles=off,photoTriangles=covered,usedScans=len(used),availableScans=len(available))
        (out/'model.json').write_text(json.dumps(result,separators=(',',':')))
        print(f'{off} triangles, {covered} photo-textured, {len(used)} contributing scans',flush=True)

if __name__=='__main__':main()
