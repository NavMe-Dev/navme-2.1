"""Bounded shared-campus matcher using disk-backed full features and compact retrieval."""
import gc
import json
import mmap
import os
import re
import shutil
import threading
import zipfile
from pathlib import Path

import cv2
import numpy as np
from server import Locator

ROOT = Path(__file__).resolve().parent

def registry():
    maps = json.loads(os.environ['PHOTO_MAPS']) if os.environ.get('PHOTO_MAPS') else json.loads((ROOT/'maps.json').read_text())
    if not maps or any(not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,79}', key) for key in maps):
        raise ValueError('Invalid map registry')
    return maps

def data_root():
    return Path(os.environ.get('PHOTO_DATA_DIR', ROOT/'indexes'))

def release_pages(array):
    mapping = getattr(array, '_mmap', None)
    if mapping is not None and hasattr(mapping, 'madvise') and hasattr(mmap, 'MADV_DONTNEED'):
        mapping.madvise(mmap.MADV_DONTNEED)

def prepare(index, dest, campus):
    dest.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(index) as archive:
        for name in ['descriptors.npy','points.npy','offsets.npy','refs.npy','building.npy']:
            if name not in archive.namelist():
                if name == 'building.npy' and campus == 'gcu': continue
                raise ValueError(f'Missing {name}')
            with archive.open(name) as source, (dest/name).open('wb') as target:
                shutil.copyfileobj(source,target,1024*1024)
    if (dest/'building.npy').exists() and str(np.load(dest/'building.npy',allow_pickle=False)) != campus:
        raise ValueError('Index belongs to another campus')
    desc=np.load(dest/'descriptors.npy',mmap_mode='r',allow_pickle=False)
    offsets=np.load(dest/'offsets.npy',allow_pickle=False)
    coarse,owners=[],[]
    for i,(start,end) in enumerate(zip(offsets[:-1],offsets[1:])):
        selected=np.linspace(start,end-1,min(64,end-start),dtype=np.int64)
        coarse.append(desc[selected]);owners.extend([i]*len(selected))
    np.save(dest/'coarse.npy',np.concatenate(coarse))
    np.save(dest/'owners.npy',np.array(owners,dtype=np.int32))
    (dest/'ready.json').write_text(json.dumps({'building':campus,'faces':len(offsets)-1}))
    release_pages(desc)

class DiskLocator(Locator):
    def __init__(self, directory, campus):
        ready=json.loads((directory/'ready.json').read_text())
        if ready['building'] != campus: raise ValueError('Wrong campus index')
        self.building=campus
        self.desc=np.load(directory/'descriptors.npy',mmap_mode='r',allow_pickle=False)
        self.points=np.load(directory/'points.npy',mmap_mode='r',allow_pickle=False)
        self.offsets=np.load(directory/'offsets.npy',allow_pickle=False)
        self.refs=json.loads(str(np.load(directory/'refs.npy',allow_pickle=False)))
        self.owner=np.load(directory/'owners.npy',allow_pickle=False)
        coarse=np.load(directory/'coarse.npy',allow_pickle=False)
        self.search=cv2.FlannBasedMatcher(dict(algorithm=6,table_number=4,key_size=16,multi_probe_level=1),{})
        self.search.add([coarse]);self.search.train()
        self.lock=threading.Lock()
    def match(self,image):
        try: return super().match(image)
        finally:
            release_pages(self.desc);release_pages(self.points)

class CampusPool:
    def __init__(self):
        self.maps=registry();self.active=None;self.campus=None;self.lock=threading.Lock()
        for campus in self.maps:
            ready=data_root()/campus/'ready.json'
            if not ready.exists(): raise RuntimeError(f'Prepare {campus} before starting')
    def get(self,campus):
        if campus not in self.maps: raise KeyError(campus)
        if self.campus != campus:
            self.active=None;self.campus=None;gc.collect()
            self.active=DiskLocator(data_root()/campus,campus);self.campus=campus
        return self.active
