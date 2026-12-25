"""Mesure le tempo des titres des sélections Deezer et écrit server/discovery/data/bpm.json.

    python3 -m venv /tmp/bpm && /tmp/bpm/bin/pip install essentia numpy     (il faut aussi ffmpeg)
    /tmp/bpm/bin/python scripts/bpm.py

À relancer de temps en temps : Deezer renouvelle ses playlists. Les tempos déjà connus sont gardés,
seuls les nouveaux titres sont mesurés. Un titre au rythme peu net est écarté, jamais deviné.
"""
import json, os, re, subprocess, time, urllib.request
from multiprocessing import Pool

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'discovery')
OUT = os.path.join(ROOT, 'data', 'bpm.json')
SOURCES = ['genres.js', 'moods.js', 'decades.js', 'styles.js', 'genre-pages.js']
MIN_CONFIDENCE = 2      # en dessous, une mesure sur deux environ diffère du tempo donné par Deezer
BPM_MIN, BPM_MAX = 40, 210
HALVED = {'8971095722', '4614433924', '6678712824'}    # drum and bass, jungle : 160 à 186 bpm, souvent mesurés à la moitié
BATCH = 4               # playlists par lot : les adresses d'extraits expirent en un quart d'heure


def playlists():
    ids = []
    for name in SOURCES:
        with open(os.path.join(ROOT, name), encoding='utf-8') as f:
            ids += re.findall(r'\b\d{8,11}\b', re.sub(r'//.*', '', f.read()))
    return [i for i in dict.fromkeys(ids) if i != '86400000']     # un jour en millisecondes, pas une playlist


def tracks(playlist):
    for _ in range(5):
        try:
            with urllib.request.urlopen(f'https://api.deezer.com/playlist/{playlist}/tracks?limit=200', timeout=20) as r:
                d = json.load(r)
            if 'data' in d:
                return {str(t['id']): t['preview'] for t in d['data'] if t.get('preview')}
        except (OSError, ValueError):
            pass
        time.sleep(4)       # quota Deezer : 50 appels par 5 s
    print('sans réponse', playlist, flush=True)
    return {}


def measure(item):
    track, url = item
    import numpy as np, essentia
    essentia.log.infoActive = essentia.log.warningActive = False
    import essentia.standard as es
    try:
        audio = urllib.request.urlopen(url, timeout=30).read()
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '44100', '-f', 'f32le', 'pipe:1'],
                             input=audio, capture_output=True).stdout
        pcm = np.frombuffer(raw, np.float32)
        if len(pcm) < 44100 * 8:
            return track, None
        bpm, _, confidence, _, _ = es.RhythmExtractor2013(method='multifeature')(pcm)
    except Exception as e:
        print('échec', track, str(e)[:80], flush=True)
        return track, None
    return track, round(float(bpm)) if confidence >= MIN_CONFIDENCE and BPM_MIN <= round(float(bpm)) <= BPM_MAX else None


def save(known):
    with open(OUT, 'w') as f:
        json.dump(dict(sorted(known.items(), key=lambda x: int(x[0]))), f, separators=(',', ':'))


if __name__ == '__main__':
    known = {}
    if os.path.exists(OUT):
        with open(OUT) as f:
            known = json.load(f)
    ids, seen = playlists(), set(known)
    with Pool(5, maxtasksperchild=300) as pool:
        for n in range(0, len(ids), BATCH):
            todo, halved = {}, set()
            for p in ids[n:n + BATCH]:
                new = {k: u for k, u in tracks(p).items() if k not in seen}
                todo.update(new)
                if p in HALVED:
                    halved.update(new)
                time.sleep(.3)
            for track, bpm in pool.imap_unordered(measure, todo.items(), 8):
                seen.add(track)
                if bpm:
                    known[track] = bpm * 2 if track in halved and 80 <= bpm <= 93 else bpm
            save(known)
            print(min(n + BATCH, len(ids)), '/', len(ids), 'playlists,', len(known), 'tempos', flush=True)
