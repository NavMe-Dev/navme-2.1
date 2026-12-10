"""Package/download a hash-verified, campus-specific index without committing binary data."""
import argparse
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urljoin, urlparse
from urllib.request import urlopen

def package(index, directory, building):
    directory.mkdir(parents=True, exist_ok=True)
    parts = []
    with index.open('rb') as source:
        while chunk := source.read(24*1024*1024):
            name = f'part-{len(parts):03d}.bin'
            (directory/name).write_bytes(chunk)
            parts.append({'name': name, 'bytes': len(chunk), 'sha256': hashlib.sha256(chunk).hexdigest()})
    (directory/'manifest.json').write_text(json.dumps({'building':building,'parts':parts}))

def download(url, output, building):
    if urlparse(url).scheme != 'https':
        raise ValueError('Artifact URL must use HTTPS')
    with urlopen(url, timeout=30) as response:
        manifest = json.loads(response.read(256*1024))
    if manifest['building'] != building:
        raise ValueError('Artifact belongs to a different campus')
    output.parent.mkdir(parents=True, exist_ok=True)
    temp = output.with_suffix('.download')
    try:
        with temp.open('wb') as target:
            if sum(p['bytes'] for p in manifest['parts']) > 1024**3:
                raise ValueError('Index exceeds size limit')
            for part in manifest['parts']:
                if Path(part['name']).name != part['name'] or '/' in part['name'] or '\\' in part['name']:
                    raise ValueError('Invalid artifact path')
                digest, size = hashlib.sha256(), 0
                with urlopen(urljoin(url, part['name']), timeout=120) as response:
                    while chunk := response.read(1024*1024):
                        size += len(chunk)
                        if size > part['bytes']: raise ValueError('Artifact too large')
                        digest.update(chunk); target.write(chunk)
                if size != part['bytes'] or digest.hexdigest() != part['sha256']:
                    raise ValueError('Artifact verification failed')
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)

if __name__ == '__main__':
    p=argparse.ArgumentParser();p.add_argument('--index',type=Path,default=Path('photo-index.npz'))
    p.add_argument('--package',type=Path);p.add_argument('--building',default=os.environ.get('PHOTO_BUILDING'))
    p.add_argument('--url',default=os.environ.get('PHOTO_INDEX_MANIFEST_URL'));a=p.parse_args()
    if a.package: package(a.index,a.package,a.building)
    else: download(a.url,a.index,a.building)
