"""Mesure le tempo et l'énergie des titres des sélections Deezer : server/discovery/data/bpm.json et energy.json.

    python3 -m venv /tmp/bpm && /tmp/bpm/bin/pip install essentia numpy     (il faut aussi ffmpeg)
    /tmp/bpm/bin/python scripts/bpm.py              (--energie : sans mesurer de nouveau tempo)

À relancer de temps en temps : Deezer renouvelle ses playlists. Les tempos déjà connus sont gardés,
seuls les nouveaux titres sont mesurés. Un titre au rythme peu net est écarté, jamais deviné.

L'énergie sert à la page Courir : un slow et un tube punk ont parfois le même tempo. C'est la force des
aigus (percussions, guitares) plus le nombre d'attaques par seconde. Essai du 25/12/2026 sur 59 titres
classés à la main : à partir de 20, on garde 9 titres pour courir sur 10 et 1 slow sur 6. Mesurée
seulement aux tempos d'une foulée, simple ou double.
"""
import json, os, re, subprocess, sys, time, urllib.request
from multiprocessing import Pool

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'server', 'discovery')
OUT = os.path.join(ROOT, 'data', 'bpm.json')
ENERGY = os.path.join(ROOT, 'data', 'energy.json')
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


def stride(bpm):
    return bpm is not None and (67 <= bpm <= 95 or 134 <= bpm <= 190)


def energy_of(pcm):
    import numpy as np, essentia.standard as es
    n = len(pcm) // 2048
    power = np.abs(np.fft.rfft(pcm[:n * 2048].reshape(n, 2048) * np.hanning(2048), axis=1)) ** 2
    high = power[:, np.fft.rfftfreq(2048, 1 / 44100) > 2000].sum() / max(power.sum(), 1e-9)
    treble = 10 * np.log10(max(float(np.mean(pcm ** 2)) * high, 1e-9))
    return max(0, round(float(treble + 3 * es.OnsetRate()(pcm)[1])) + 30)


def measure(item):
    """→ (titre, tempo ou None, énergie ou None) ; `known` : tempo déjà mesuré."""
    track, (url, known, halved) = item
    import numpy as np, essentia
    essentia.log.infoActive = essentia.log.warningActive = False
    import essentia.standard as es
    try:
        audio = urllib.request.urlopen(url, timeout=30).read()
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', 'pipe:0', '-ac', '1', '-ar', '44100', '-f', 'f32le', 'pipe:1'],
                             input=audio, capture_output=True).stdout
        pcm = np.frombuffer(raw, np.float32)
        if len(pcm) < 44100 * 8:
            return track, known, None
        bpm = known
        if bpm is None:
            raw_bpm, _, confidence, _, _ = es.RhythmExtractor2013(method='multifeature')(pcm)
            bpm = round(float(raw_bpm))
            bpm = bpm if confidence >= MIN_CONFIDENCE and BPM_MIN <= bpm <= BPM_MAX else None
            if bpm and halved and 80 <= bpm <= 93:
                bpm *= 2
        return track, bpm, energy_of(pcm) if stride(bpm) else None
    except Exception as e:
        print('échec', track, str(e)[:80], flush=True)
        return track, known, None


def load(path):
    if not os.path.exists(path):
        return {}
    with open(path) as f:
        return json.load(f)


def save(path, known):
    with open(path, 'w') as f:
        json.dump(dict(sorted(known.items(), key=lambda x: int(x[0]))), f, separators=(',', ':'))


if __name__ == '__main__':
    only_energy = '--energie' in sys.argv
    known, energy = load(OUT), load(ENERGY)
    ids, seen = playlists(), set()
    with Pool(6, maxtasksperchild=300) as pool:
        for n in range(0, len(ids), BATCH):
            todo = {}
            for p in ids[n:n + BATCH]:
                for k, url in tracks(p).items():
                    bpm = known.get(k)
                    if k in seen or (only_energy if bpm is None else not stride(bpm) or k in energy):
                        continue
                    seen.add(k)
                    todo[k] = (url, bpm, p in HALVED)
                time.sleep(.3)
            for track, bpm, power in pool.imap_unordered(measure, todo.items(), 8):
                if bpm:
                    known[track] = bpm
                if power is not None:
                    energy[track] = power
            save(OUT, known)
            save(ENERGY, energy)
            print(min(n + BATCH, len(ids)), '/', len(ids), 'playlists,', len(known), 'tempos,', len(energy), 'énergies', flush=True)
