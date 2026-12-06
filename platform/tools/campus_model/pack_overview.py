"""Pack the campus model's overview tiles for the wayfinding dollhouse."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path


def pack(source, output):
    model = json.loads((source / 'model.json').read_text())
    output.mkdir(parents=True, exist_ok=True)
    packages = []
    # Interleave spatial tiles so that the first response shows campus-wide coverage.
    for group in range(8):
        tiles = []
        data = bytearray()
        for tile in model['tiles'][group::8]:
            chunk = gzip.decompress((source / (tile['id'] + '.lod.gz')).read_bytes())
            if len(chunk) != 9 * tile['lod'] + 4 * tile['indices']:
                raise ValueError('Invalid overview tile ' + tile['id'])
            tiles.append({key: tile[key] for key in ('id', 'min', 'max', 'lod', 'indices')})
            data.extend(chunk)
        if not tiles:
            continue
        compressed = gzip.compress(data, compresslevel=6, mtime=0)
        digest = hashlib.sha256(compressed).hexdigest()[:12]
        name = f'overview-{group}-{digest}.bin.gz'
        (output / name).write_bytes(compressed)
        packages.append(dict(file=name, tiles=tiles))
    manifest = dict(scanCount=len(model['scans']), firstScan=model['scans'][0][:3], packages=packages)
    (output / 'manifest.json').write_text(json.dumps(manifest, separators=(',', ':')))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    pack(args.source, args.output)
