"""Hosted photo locator; run with gunicorn, one worker and a small bounded thread pool."""
import base64
import io
import os
import threading
import time
from collections import OrderedDict
from pathlib import Path

import numpy as np
from flask import Flask, jsonify, request
from PIL import Image, ImageOps
from server import Locator, MAX_BODY

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = MAX_BODY
locator = Locator(Path(os.environ.get('PHOTO_INDEX_PATH', 'photo-index.npz')))
building = os.environ['PHOTO_BUILDING']
if locator.building != building:
    raise RuntimeError('Index campus does not match PHOTO_BUILDING')
origins = {v.strip() for v in os.environ['PHOTO_ALLOWED_ORIGINS'].split(',') if v.strip()}
if not origins or '*' in origins:
    raise RuntimeError('Configure explicit allowed viewer origins')
visits, visits_lock = OrderedDict(), threading.Lock()

@app.before_request
def gate():
    if request.path == '/health':
        return None
    if request.headers.get('Origin') not in origins:
        return jsonify(success=False, message='Viewer origin is not allowed'), 403
    if request.method == 'OPTIONS':
        return '', 204
    # Render's trusted edge appends the real client address last.
    ip = request.headers.get('X-Forwarded-For', request.remote_addr or '').split(',')[-1].strip()
    now = time.monotonic()
    with visits_lock:
        recent = [v for v in visits.pop(ip, []) if now-v < 60]
        if len(recent) >= 12:
            visits[ip] = recent
            return jsonify(success=False, message='Please wait before trying another photo'), 429
        visits[ip] = recent + [now]
        while len(visits) > 2000:
            visits.popitem(last=False)

@app.after_request
def headers(response):
    origin = request.headers.get('Origin')
    if origin in origins:
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Vary'] = 'Origin'
        response.headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS'
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
    response.headers['Cache-Control'] = 'no-store'
    return response

@app.get('/health')
def health():
    return jsonify(ready=True, building=building, faces=len(locator.refs))

@app.route('/localize', methods=['POST', 'OPTIONS'])
def localize():
    if not locator.lock.acquire(blocking=False):
        return jsonify(success=False, message='Positioning is busy. Please retry shortly.'), 429
    try:
        data = request.get_json()
        if not isinstance(data, dict) or data.get('building') != building:
            return jsonify(success=False, message='Wrong campus'), 400
        raw = base64.b64decode(data['image'], validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            if image.width * image.height > 24_000_000:
                return jsonify(success=False, message='Image is too large'), 413
            image = ImageOps.exif_transpose(image)
            image.thumbnail((800, 800))
            gray = np.asarray(image.convert('L'))
        return jsonify(locator.match(gray))
    except Exception:
        return jsonify(success=False, message='Could not read this photo. Please try again.'), 400
    finally:
        locator.lock.release()
