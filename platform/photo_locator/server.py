"""Campus scan retrieval from panorama faces; estimates a scan, not a precise device pose."""
import argparse
import base64
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

cv2.setNumThreads(2)
MAX_BODY = 8 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 24_000_000


def features(image):
    h, w = image.shape[:2]
    if max(h, w) > 800:
        image = cv2.resize(image, (round(w * 800 / max(h, w)), round(h * 800 / max(h, w))))
    k, d = cv2.ORB_create(nfeatures=600).detectAndCompute(image, None)
    return np.float32([p.pt for p in k]).reshape(-1, 2), d


def build(assets, index, building):
    metadata = assets / 'scans.json'
    if not metadata.exists(): metadata = assets / 'meta.json'
    data = json.loads(metadata.read_text())
    scans = data.get('scans', data.get('sweeps', []))
    registration_file = assets / 'registration.json'
    positions = {}
    if registration_file.exists():
        registration = json.loads(registration_file.read_text())
        positions = {str(s['matterport_id']): s['originalPosition'] for s in registration['scans']}
    descriptors, points, refs, offsets = [], [], [], [0]
    for i, scan in enumerate(scans):
        for face in 'fblr':
            path = assets / 'tiles' / f"{scan['id']:03d}" / '1' / f'{face}0_0.webp'
            img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
            if img is None:
                continue
            xy, desc = features(img)
            if desc is None or len(desc) < 50:
                continue
            descriptors.append(desc)
            points.append(xy)
            offsets.append(offsets[-1] + len(desc))
            refs.append({'scan_id': str(scan.get('matterport_id') or scan['id']),
                         'display_id': str(scan['id']), 'face': face,
                         **positions.get(str(scan.get('matterport_id')), {k:scan[k] for k in ('x','y','z')})})
        if (i + 1) % 100 == 0:
            print(f'Indexed {i+1}/{len(scans)} scans', flush=True)
    if not descriptors:
        raise RuntimeError('No valid panorama faces found')
    index.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(index, descriptors=np.concatenate(descriptors), points=np.concatenate(points),
                        offsets=np.array(offsets), refs=np.array(json.dumps(refs)), building=np.array(building))
    print(f'Index ready: {len(refs)} faces, {len(scans)} scans', flush=True)


class Locator:
    def __init__(self, index):
        data = np.load(index, allow_pickle=False)
        self.building = str(data['building']) if 'building' in data else 'gcu'
        self.desc, self.points, self.offsets = data['descriptors'], data['points'], data['offsets']
        self.refs = json.loads(str(data['refs']))
        self.owner = np.repeat(np.arange(len(self.refs)), np.diff(self.offsets))
        self.search = cv2.FlannBasedMatcher(dict(algorithm=6, table_number=4, key_size=16, multi_probe_level=1), {})
        self.search.add([self.desc])
        self.search.train()
        self.lock = threading.Lock()

    def match(self, image):
        xy, desc = features(image)
        if desc is None or len(desc) < 40:
            return {'success': False, 'message': 'Point at a distinctive sign or doorway and try again.'}
        votes = {}
        for pair in self.search.knnMatch(desc, k=2):
            if len(pair) == 2 and pair[0].distance < .78 * pair[1].distance:
                owner = int(self.owner[pair[0].trainIdx])
                votes[owner] = votes.get(owner, 0) + 1
        ranked = {}
        for ref in sorted(votes, key=votes.get, reverse=True)[:16]:
            start, end = self.offsets[ref:ref+2]
            good = [p[0] for p in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(desc, self.desc[start:end], k=2)
                    if len(p) == 2 and p[0].distance < .72 * p[1].distance]
            if len(good) < 16:
                continue
            a = np.float32([xy[m.queryIdx] for m in good])
            b = np.float32([self.points[start+m.trainIdx] for m in good])
            _, mask = cv2.findHomography(a, b, cv2.RANSAC, 4.0)
            score = int(mask.sum()) if mask is not None else 0
            # Require geometric agreement and features spread across the frame.
            if score < 16 or score / len(good) < .45:
                continue
            inliers = a[mask.ravel().astype(bool)]
            if np.ptp(inliers[:, 0]) < 50 or np.ptp(inliers[:, 1]) < 50:
                continue
            meta = self.refs[ref]
            if score > ranked.get(meta['scan_id'], (0, None))[0]:
                ranked[meta['scan_id']] = (score, meta)
        candidates = sorted(ranked.values(), key=lambda x: x[0], reverse=True)
        if not candidates:
            return {'success': False, 'message': 'No confident panorama match. Try another view.'}
        score, best = candidates[0]
        # Adjacent scans can see the same doorway; reject competing distant/floor matches.
        for other_score, other in candidates[1:]:
            distance = sum((best[k]-other[k])**2 for k in ('x','y','z')) ** .5
            if (distance > 4 or abs(best['z']-other['z']) > 1.5) and score < other_score * 1.3:
                return {'success': False, 'message': 'This view matches multiple locations. Try a different sign.'}
        return {**best, 'success': True, 'confidence': min(.99, score/50),
                'estimated': True, 'inliers': score, 'building': self.building}


def serve(index, port):
    locator = Locator(index)
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, data):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == '/health':
                self.reply(200, {'ready': True, 'faces': len(locator.refs), 'building': locator.building})
            else:
                self.reply(404, {'success': False})

        def do_POST(self):
            if self.path != '/localize':
                self.reply(404, {'success': False}); return
            if not locator.lock.acquire(blocking=False):
                self.reply(429, {'success': False, 'message': 'Positioning is busy. Try again shortly.'}); return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= MAX_BODY:
                    self.reply(413, {'success': False}); return
                data = json.loads(self.rfile.read(length))
                if data.get('building') != locator.building:
                    self.reply(400, {'success': False, 'message': 'Photo campus does not match this service.'}); return
                raw = base64.b64decode(data['image'], validate=True)
                with Image.open(io.BytesIO(raw)) as photo:
                    photo = ImageOps.exif_transpose(photo)
                    photo.thumbnail((800, 800))
                    gray = np.asarray(photo.convert('L'))
                self.reply(200, locator.match(gray))
            except Exception as exc:
                print(f'Photo rejected: {type(exc).__name__}', flush=True)
                self.reply(400, {'success': False, 'message': 'Could not read this photo. Please try again.'})
            finally:
                locator.lock.release()
        def log_message(self, *args):
            pass  # Do not persist visitor photos or locations.
    print(f'{locator.building} photo locator ready on 127.0.0.1:{port}', flush=True)
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--index', type=Path, required=True)
    parser.add_argument('--assets', type=Path)
    parser.add_argument('--building', choices=['gcu','uncc-main-campus'], default='gcu')
    parser.add_argument('--build', action='store_true')
    parser.add_argument('--port', type=int, default=8792)
    args = parser.parse_args()
    if args.build:
        if not args.assets:
            parser.error('--build requires --assets')
        build(args.assets, args.index, args.building)
    else:
        serve(args.index, args.port)
