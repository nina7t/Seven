import Foundation
import AVFoundation
import YouTubeKit
import MediaPlayer
import UIKit

// MARK: - Modèles

struct TrackMeta {
    var videoId: String = ""
    var title: String = ""
    var artist: String = ""
    var thumb: String = ""
}

struct UpcomingTrack {
    let videoId: String
    let title: String
    let artist: String
    let thumb: String
}

private struct CachedUrl: Codable {
    let url: String
    let expiresAt: Date
}

// MARK: - AudioEngine
//
// Port iOS du AudioService Android : deux AVPlayer, crossfade equal-power
// (cos/sin), file d'avance native pour la lecture écran éteint, Now Playing +
// Remote Command Center. Tous les callbacks tournent sur le main thread ;
// la session audio .playback + le background mode "audio" gardent le process
// vivant pendant la lecture.

final class AudioEngine: NSObject {

    static let shared = AudioEngine()

    /// Callback vers le plugin Capacitor : (eventName, payload)
    var eventSink: ((_ event: String, _ data: [String: Any]) -> Void)?

    // MARK: Constantes (reprises d'AudioService.java)
    private let fadeInMs: Double = 1200
    private let fadeStepSec: Double = 0.040          // FADE_STEP_MS = 40
    private let requestNextLeadSec: Double = 14.0    // REQUEST_NEXT_LEAD_MS = 14000
    private let checkIntervalSec: Double = 0.3       // CROSSFADE_CHECK_INTERVAL_MS = 300
    private let urlTtlFallbackSec: TimeInterval = 90 * 60
    private let urlSafetyMarginSec: TimeInterval = 5 * 60
    private let urlCacheMax = 200

    // MARK: État
    private var player: AVPlayer?
    private var nextPlayer: AVPlayer?
    private var current = TrackMeta()
    private var nextMeta = TrackMeta()

    private(set) var crossfadeMs: Int = 0
    private var crossfadeRunning = false
    private var fadeOutStarted = false
    private var nextTrackRequested = false
    private var pendingFadeIn = false
    private var fadeGen = 0
    private var playGen = 0

    private var timeObserver: Any?
    // Le lecteur qui a posé timeObserver : AVPlayer.removeTimeObserver lève une NSException
    // (donc plante l'app) si on le retire d'un autre lecteur que celui qui l'a créé.
    private var timeObserverPlayer: AVPlayer?
    private var itemEndObserver: NSObjectProtocol?
    private var itemStatusObs: NSKeyValueObservation?
    private var nextItemStatusObs: NSKeyValueObservation?
    private var rateObs: NSKeyValueObservation?
    private var fadeTimer: Timer?

    private var urlCache: [String: CachedUrl] = [:]
    /// Extractions en cours : un préchargement et un appui sur le même titre n'en lancent qu'une.
    private var resolveWaiters: [String: [(String?, String?, String?) -> Void]] = [:]
    private static let urlCacheKey = "sevenz_audio_urls_v1"
    private var upcoming: [UpcomingTrack] = []

    /// URL primaire + fallback proxy pour l'item courant et le prochain.
    private var currentFallbackUrl: String?
    private var nextFallbackUrl: String?
    private var retriedWithProxy = false
    /// Une URL directe morte (expirée, changement de réseau) est d'abord ré-extraite sur l'iPhone :
    /// le serveur est bloqué par YouTube, il ne vient qu'en dernier.
    private var retriedFresh = false
    /// Lecture bloquée en mise en mémoire tampon : passé ce délai, on considère l'URL morte.
    private var stallWork: DispatchWorkItem?
    private let stallTimeoutSec: Double = 15

    // Valeurs lues par getPosition() (pollé ~1/s par le JS)
    private var lastPosSec: Double = 0
    private var lastDurSec: Double = 0
    private var lastIsPlaying = false
    /// Dernier état réellement envoyé au JS. Distinct de lastIsPlaying, que getPosition()
    /// passe à vrai dès la mise en mémoire tampon : comparé à lui, « ça joue » n'était
    /// jamais envoyé, et le JS ne remettait pas à zéro son compteur de titres en échec.
    private var announcedPlaying = false
    /// La musique doit-elle jouer ? Vrai dès la demande, avant tout son : une pause arrivée pendant
    /// un chargement (bouton, casque débranché, appel) doit encore compter quand le titre est prêt.
    private var wantsPlay = false
    /// Le titre courant n'a pas pu jouer et rien d'autre n'arrive : « lecture » doit le relancer.
    private var failed = false
    /// Un appel a coupé la musique : elle ne reprend après que si elle jouait avant.
    private var resumeAfterInterruption = false

    private lazy var proxyBase: String = AudioEngine.loadProxyBase()

    private override init() {
        super.init()
        loadUrlCache()
        setupAudioObservers()
        setupRemoteCommands()
    }

    // MARK: - Config

    /// Base du backend lue depuis public/config.js embarqué (même valeur que le JS).
    static func resolutionProxyBase() -> String { loadProxyBase() }

    /// Lit `proxyUrl` depuis public/config.js embarqué (même valeur que le JS).
    private static func loadProxyBase() -> String {
        if let url = Bundle.main.url(forResource: "config", withExtension: "js", subdirectory: "public"),
           let text = try? String(contentsOf: url, encoding: .utf8),
           let range = text.range(of: "proxyUrl\\s*:\\s*'([^']+)'", options: .regularExpression) {
            let match = text[range]
            if let q1 = match.firstIndex(of: "'"), let q2 = match.lastIndex(of: "'"), q2 > q1 {
                return String(match[match.index(after: q1)..<q2])
            }
        }
        return "https://seven-hjai.onrender.com/api"
    }

    func setCrossfade(durationMs: Int) {
        crossfadeMs = max(0, durationMs)
        if crossfadeMs <= 0 {
            abortCrossfade()
        }
        debug("[xfade] setCrossfade=\(crossfadeMs)ms")
    }

    func setUpcoming(tracks: [UpcomingTrack]) {
        upcoming = tracks
        preloadFirstUpcoming()
    }

    /// Écran verrouillé, la WebView dort : personne d'autre ne préparera le titre suivant.
    /// Sans adresse prête, l'avance native extrayait APRÈS la fin du titre (5-6 s sans son),
    /// et iOS suspend une appli qui ne joue plus rien : la musique s'arrêtait.
    private func preloadFirstUpcoming() {
        guard let next = upcoming.first, cachedUrl(for: next.videoId) == nil else { return }
        preload(videoId: next.videoId) { _ in }
    }

    func consumeUpcoming(_ videoId: String) {
        if let idx = upcoming.firstIndex(where: { $0.videoId == videoId }) {
            upcoming.remove(at: idx)
        }
    }

    // MARK: - Lecture principale

    /// Joue un videoId : résout l'URL audio via le backend puis lance AVPlayer.
    /// Retourne l'erreur via completion (nil = succès). `gen` protège des appels
    /// obsolètes ("Superseded" côté JS).
    func play(videoId: String, title: String, artist: String, thumb: String,
              completion: @escaping (String?) -> Void) -> Int {
        playGen += 1
        let gen = playGen
        wantsPlay = true
        failed = false
        abortCrossfade()
        // Adresse à extraire (5-6 s) et un titre qui joue : on le laisse jouer jusqu'à ce que
        // le nouveau soit prêt, plutôt que d'imposer un silence. Adresse déjà en cache : le
        // nouveau démarre tout de suite, inutile de garder l'ancien.
        if cachedUrl(for: videoId) == nil, (player?.rate ?? 0) > 0 {
            detachAsOutgoing()
        } else {
            stopCurrent()
        }

        current = TrackMeta(videoId: videoId, title: title, artist: artist, thumb: thumb)
        lastPosSec = 0   // celle de l'ancien titre : « lecture » après un échec s'en servirait
        lastDurSec = 0
        retriedWithProxy = false
        retriedFresh = false

        resolveAudio(videoId: videoId) { [weak self] primary, fallback, err in
            guard let self = self else { return }
            // Un appui plus récent a pris la main : c'est lui qui arrêtera l'ancien titre.
            guard gen == self.playGen else { completion("Superseded"); return }
            if let primary = primary {
                self.currentFallbackUrl = fallback
                self.startPlayback(urlString: primary, autoplay: self.wantsPlay)
                completion(nil)
                self.confirmPause()
            } else {
                self.giveUp()
                completion(err ?? "Résolution impossible")
            }
        }
        return gen
    }

    /// Lecture directe d'une URL (méthode `play` legacy).
    func play(url: String, title: String, artist: String, thumb: String) {
        playGen += 1
        wantsPlay = true
        failed = false
        abortCrossfade()
        stopCurrent()
        current = TrackMeta(videoId: "", title: title, artist: artist, thumb: thumb)
        lastPosSec = 0
        currentFallbackUrl = nil
        retriedWithProxy = true
        retriedFresh = true
        startPlayback(urlString: url, autoplay: true)
    }

    /// Pause demandée pendant le chargement : la page se croit en lecture dès que le titre est
    /// prêt, on la détrompe juste après.
    func confirmPause() {
        if !wantsPlay { emit("playbackStateChanged", ["isPlaying": false]) }
    }

    /// Le titre ne partira pas. L'ancien, laissé en lecture pendant le chargement, s'arrête aussi
    /// (il continuerait sous le message d'erreur) et l'écran verrouillé repropose « lecture ».
    private func giveUp() {
        stopCurrent()
        stopOutgoing()
        wantsPlay = false
        failed = true
        lastIsPlaying = false
        updateNowPlaying()
    }

    func pause() {
        wantsPlay = false
        resumeAfterInterruption = false
        // Pendant un fondu, le titre suivant joue déjà : il continuerait seul (comme sur Android).
        if crossfadeRunning { abortCrossfade() }
        player?.pause()
        outgoing?.pause()
        updateNowPlayingRate()
        lastIsPlaying = false
        emit("playbackStateChanged", ["isPlaying": false])
    }

    func resume() {
        wantsPlay = true
        guard let p = player else {
            // Échec ou coupure de réseau : plus de lecteur, on relance le titre là où il en était.
            // Un titre qui charge encore partira tout seul, inutile de le redemander.
            guard failed, !current.videoId.isEmpty else { return }
            let track = current, position = lastPosSec
            _ = play(videoId: track.videoId, title: track.title, artist: track.artist, thumb: track.thumb) { [weak self] err in
                guard let self = self, err != "Superseded" else { return }
                if let err = err {
                    self.lastPosSec = position   // pour l'essai suivant
                    self.emitPlaybackError(name: err, videoId: track.videoId)
                    return
                }
                self.restorePosition(position)
                self.emit("trackChanged", ["videoId": track.videoId])
            }
            return
        }
        p.play()
        if crossfadeMs > 0 { startFadeInIfNeeded() }
        updateNowPlayingRate()
    }

    /// Replace un titre relancé là où il en était. La position est retenue tout de suite : si le
    /// son ne vient toujours pas, l'essai suivant doit la retrouver.
    private func restorePosition(_ position: Double) {
        guard position > 2 else { return }
        lastPosSec = position
        player?.seek(to: CMTime(seconds: position, preferredTimescale: 600))
    }

    func stop() {
        playGen += 1
        wantsPlay = false
        failed = false
        resumeAfterInterruption = false
        setSleepTimer(ms: 0)
        abortCrossfade()
        stopCurrent()
        stopOutgoing()
        lastIsPlaying = false
        lastPosSec = 0
        lastDurSec = 0
        silentSince = nil
        emit("playbackStateChanged", ["isPlaying": false])
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    func seekTo(seconds: Double) {
        let t = CMTime(seconds: max(0, seconds), preferredTimescale: 600)
        player?.seek(to: t, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            self?.refreshCachedPosition()
            self?.updateNowPlayingRate()
        }
        // Un seek annule un fondu en cours (comportement Android).
        if fadeOutStarted || crossfadeRunning { abortCrossfade() }
        nextTrackRequested = false
    }

    private var sleepTimer: DispatchSourceTimer?

    /// Minuterie d'arrêt, tenue ici : écran éteint, la page dort et la sienne avec. 0 = annuler.
    func setSleepTimer(ms: Double) {
        sleepTimer?.cancel()
        sleepTimer = nil
        guard ms > 0 else { return }
        let end = Date().addingTimeInterval(ms / 1000)
        let timer = DispatchSource.makeTimerSource(queue: .main)
        // Retard borné à 1 s : asyncAfter en tolère beaucoup plus sur une longue attente.
        timer.schedule(wallDeadline: .now() + ms / 1000, leeway: .seconds(1))
        timer.setEventHandler { [weak self] in
            self?.sleepTimer = nil
            // Très en retard : l'app était suspendue à l'heure dite, donc rien ne jouait.
            // Ne pas couper la musique que la personne vient de relancer.
            if Date().timeIntervalSince(end) < 30 { self?.pause() }
        }
        timer.resume()
        sleepTimer = timer
    }

    func isPlaying() -> Bool { lastIsPlaying }

    func getPosition() -> (position: Double, duration: Double, isPlaying: Bool) {
        refreshCachedPosition()
        return (lastPosSec, lastDurSec, lastIsPlaying)
    }

    // MARK: - Préload / prochaine piste

    func preload(videoId: String, completion: @escaping (Bool) -> Void) {
        if cachedUrl(for: videoId) != nil { completion(true); return }
        resolveAudio(videoId: videoId) { primary, _, _ in
            completion(primary != nil)
        }
    }

    func getPreloadedUrl(videoId: String) -> String? { cachedUrl(for: videoId) }

    func clearPreloadCache() { urlCache.removeAll(); saveUrlCache() }

    /// Prépare le prochain player pour le crossfade (action LOAD_NEXT).
    func loadNextTrack(videoId: String, title: String, artist: String, thumb: String,
                       completion: @escaping (String?) -> Void) {
        guard crossfadeMs > 0, !crossfadeRunning else {
            completion("Crossfade désactivé ou déjà en cours")
            return
        }
        let gen = playGen
        nextMeta = TrackMeta(videoId: videoId, title: title, artist: artist, thumb: thumb)

        resolveAudio(videoId: videoId) { [weak self] primary, fallback, err in
            guard let self = self else { return }
            guard gen == self.playGen else { completion("Superseded"); return }
            if let primary = primary {
                self.nextFallbackUrl = fallback
                self.prepareNextPlayer(urlString: primary)
                completion(nil)
            } else {
                completion(err ?? "Résolution impossible")
            }
        }
    }

    func cancelCrossfade() { abortCrossfade() }

    // MARK: - Téléchargements hors ligne
    //
    // Une seule file, un titre à la fois : le JS confie toute la playlist d'un coup et
    // chaque completion arrive quand SON titre est fini.
    private var downloadChain: Task<Void, Never>?
    private var downloadGen = 0

    func download(videoId: String, completion: @escaping (Int64?, String?) -> Void) {
        let gen = downloadGen
        let previous = downloadChain
        downloadChain = Task { @MainActor [weak self] in
            await previous?.value
            guard let self = self else { return }
            guard gen == self.downloadGen else { completion(nil, "Cancelled"); return }
            if let local = OfflineStore.localURL(videoId) {
                let size = ((try? FileManager.default.attributesOfItem(atPath: local.path))?[.size] as? Int64) ?? 0
                completion(size, nil); return
            }
            let (primary, fallback, err) = await withCheckedContinuation { (c: CheckedContinuation<(String?, String?, String?), Never>) in
                self.resolveAudio(videoId: videoId) { p, f, e in c.resume(returning: (p, f, e)) }
            }
            // Adresse directe d'abord ; le relais serveur sert de secours (une adresse obtenue
            // par le serveur est liée à son IP et refusée à l'iPhone).
            var lastError = err ?? "Aucun flux audio"
            for candidate in [primary, fallback].compactMap({ $0 }) {
                guard let url = URL(string: candidate), url.scheme?.hasPrefix("http") == true else { continue }
                do {
                    let bytes = try await OfflineStore.download(videoId: videoId, from: url)
                    completion(bytes, nil); return
                } catch {
                    lastError = error.localizedDescription
                    NSLog("[sevenz-audio] téléchargement KO pour %@ : %@", videoId, lastError)
                }
            }
            completion(nil, lastError)
        }
    }

    /// Vide la file d'attente ; le titre en cours se termine.
    func cancelDownloads() { downloadGen += 1 }

    // MARK: - Moteur interne

    private func makePlayer(urlString: String) -> AVPlayer? {
        guard let url = URL(string: urlString) else { return nil }
        let item = AVPlayerItem(url: url)
        meters.setObject(LevelMeter.attach(to: item), forKey: item)
        let p = AVPlayer(playerItem: item)
        p.automaticallyWaitsToMinimizeStalling = true
        return p
    }

    private func startPlayback(urlString: String, autoplay: Bool) {
        // Le titre précédent, laissé en lecture pendant l'extraction, s'arrête ici.
        stopOutgoing()
        stopCurrent()
        // Nouvelle écoute, même titre compris : la coupure du silence de fin peut resservir.
        capFiredFor = nil
        silentSince = nil
        guard let p = makePlayer(urlString: urlString) else {
            emitPlaybackError(name: "INVALID_URL", videoId: current.videoId)
            return
        }
        player = p
        announcedPlaying = false   // nouveau titre : son premier son doit être annoncé
        p.volume = 1.0
        pendingFadeIn = false

        // Fin de piste
        if let tok = itemEndObserver { NotificationCenter.default.removeObserver(tok) }
        if let item = p.currentItem {
            itemEndObserver = NotificationCenter.default.addObserver(
                forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
            ) { [weak self] _ in self?.onTrackEnded() }
        }

        // État de l'item (ready / failed)
        itemStatusObs = p.currentItem?.observe(\.status, options: [.new]) { [weak self] item, _ in
            self?.onItemStatus(item)
        }
        // Play/pause effectif
        rateObs = p.observe(\.timeControlStatus, options: [.new]) { [weak self] pl, _ in
            self?.onTimeControlStatus(pl)
        }

        if autoplay {
            // Fade-in si crossfade configuré (comportement mono-player Android).
            if crossfadeMs > 0 {
                p.volume = 0
                pendingFadeIn = true
            }
            p.play()
        }

        startProgressObserver()
        updateNowPlaying()
        refreshCachedPosition()
    }

    /// Titre précédent qui continue de jouer pendant l'extraction du suivant. Plus aucun
    /// observateur : sa fin, ses erreurs ou sa progression ne doivent rien déclencher.
    private var outgoing: AVPlayer?

    private func detachAsOutgoing() {
        guard let p = player else { return }
        cancelStallWatchdog()
        if let tok = itemEndObserver { NotificationCenter.default.removeObserver(tok); itemEndObserver = nil }
        itemStatusObs = nil
        rateObs = nil
        removeProgressObserver()
        stopOutgoing()
        outgoing = p
        player = nil
        lastPosSec = 0
        lastDurSec = 0
        silentSince = nil
    }

    private func stopOutgoing() {
        outgoing?.pause()
        outgoing?.replaceCurrentItem(with: nil)
        outgoing = nil
    }

    private func stopCurrent() {
        cancelStallWatchdog()
        if let tok = itemEndObserver { NotificationCenter.default.removeObserver(tok); itemEndObserver = nil }
        itemStatusObs = nil
        rateObs = nil
        removeProgressObserver()
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        player = nil
    }

    private func prepareNextPlayer(urlString: String) {
        guard crossfadeMs > 0, !crossfadeRunning else { return }
        releaseNextPlayer()
        guard let p = makePlayer(urlString: urlString) else { return }
        p.volume = 0
        nextPlayer = p
        nextItemStatusObs = p.currentItem?.observe(\.status, options: [.new]) { [weak self] item, _ in
            if item.status == .failed {
                // Le prochain player a échoué : on le libère → le déclencheur
                // retombera sur le fondu mono-player.
                self?.releaseNextPlayer()
            }
        }
        debug("[xfade] next player prepared")
    }

    private func releaseNextPlayer() {
        nextItemStatusObs = nil
        nextPlayer?.pause()
        nextPlayer?.replaceCurrentItem(with: nil)
        nextPlayer = nil
    }

    // MARK: - Crossfade

    private func onPeriodicTick() {
        guard let p = player, let item = p.currentItem else { return }
        let pos = item.currentTime().seconds
        let dur = item.duration.seconds
        guard pos.isFinite, dur.isFinite, dur > 0 else { return }

        lastPosSec = pos
        lastDurSec = dur
        let endDur = cappedDur(dur)

        // Plafond de durée : YouTube sert parfois la version « album » ou un fichier avec
        // plusieurs minutes de silence derrière un titre de 4 min. Si la durée réelle du
        // fichier dépasse largement celle du titre (connue par Deezer), on s'arrête à la
        // vraie fin et on affiche la vraie durée.
        if let exp = expectedDur[current.videoId], exp >= 30, dur > exp + 25 {
            lastDurSec = exp
            // Le son de ces fichiers s'arrête souvent avant la durée Deezer : dans les
            // 30 dernières secondes, 1,5 s de silence suffit pour passer au suivant.
            if let peak = meters.object(forKey: item)?.takePeak() {
                if peak > 0.003 { silentSince = nil } else if silentSince == nil { silentSince = pos }
            }
            let silentEnd = pos >= exp - 30 && pos - (silentSince ?? pos) >= 1.5
            if pos >= exp || silentEnd, capFiredFor != current.videoId {
                capFiredFor = current.videoId
                debug("[cap] \(current.videoId) : fin à \(Int(pos)) s (titre \(Int(exp)) s, fichier \(Int(dur)) s)")
                onTrackEnded()
                return
            }
        }

        // Détection de fin via durée (didPlayToEndTime reste le signal principal)
        let remaining = endDur - pos
        guard crossfadeMs > 0, !fadeOutStarted, p.timeControlStatus != .paused else { return }

        let effectiveCf = min(Double(crossfadeMs) / 1000.0, endDur / 2.0)

        // Demande anticipée du prochain titre à JS (extraction ~1-3 s côté serveur).
        if !nextTrackRequested && remaining <= effectiveCf + requestNextLeadSec {
            nextTrackRequested = true
            emit("requestNextTrack", [:])
            debug("[xfade] requestNextTrack (reste \(Int(remaining))s)")
        }

        if remaining <= effectiveCf {
            if let np = nextPlayer, let nitem = np.currentItem, nitem.status == .readyToPlay {
                startRealCrossfade(remainingSec: remaining)
            } else {
                startFadeOutFallback(remainingSec: remaining)
            }
        }
    }

    private func startRealCrossfade(remainingSec: Double) {
        let durSec = max(0.5, min(Double(crossfadeMs) / 1000.0, remainingSec))
        crossfadeRunning = true
        fadeOutStarted = true
        nextPlayer?.play()
        startVolumeRamp(out: player, in: nextPlayer, durSec: durSec) { [weak self] in
            self?.promoteNextPlayer()
        }
        debug("[xfade] crossfade démarré (\(Int(durSec))s)")
    }

    private func startFadeOutFallback(remainingSec: Double) {
        let durSec = max(0.5, min(Double(crossfadeMs) / 1000.0, remainingSec))
        fadeOutStarted = true
        debug("[xfade] fallback fade-out (next pas prêt)")
        startVolumeRamp(out: player, in: nil, durSec: durSec) { }
    }

    private func startFadeInIfNeeded() {
        guard pendingFadeIn else { return }
        pendingFadeIn = false
        startVolumeRamp(out: nil, in: player, durSec: fadeInMs / 1000.0) { }
    }

    /// Rampe equal-power : sortie cos(t·π/2), entrée sin(t·π/2), phase-lockée
    /// dans un seul timer — identique à startVolumeRamp() Android.
    private func startVolumeRamp(out outP: AVPlayer?, in inP: AVPlayer?, durSec: Double,
                                 onComplete: @escaping () -> Void) {
        fadeTimer?.invalidate()
        fadeGen += 1
        let gen = fadeGen
        let startAt = ProcessInfo.processInfo.systemUptime
        let outFrom = outP?.volume ?? 1.0

        fadeTimer = Timer.scheduledTimer(withTimeInterval: fadeStepSec, repeats: true) { [weak self] timer in
            guard let self = self, gen == self.fadeGen else { timer.invalidate(); return }
            let t = min(1.0, (ProcessInfo.processInfo.systemUptime - startAt) / durSec)
            let angle = t * .pi / 2.0
            outP?.volume = Float(max(0, min(1, Double(outFrom) * cos(angle))))
            inP?.volume = Float(max(0, min(1, sin(angle))))
            if t >= 1.0 {
                timer.invalidate()
                self.fadeTimer = nil
                outP?.volume = 0
                inP?.volume = 1
                onComplete()
            }
        }
        if let timer = fadeTimer { RunLoop.main.add(timer, forMode: .common) }
    }

    private func abortCrossfade() {
        fadeGen += 1
        fadeTimer?.invalidate()
        fadeTimer = nil
        crossfadeRunning = false
        fadeOutStarted = false
        nextTrackRequested = false
        pendingFadeIn = false
        releaseNextPlayer()
        player?.volume = 1.0
    }

    private func promoteNextPlayer() {
        guard let np = nextPlayer else { return }
        // Bascule : le prochain devient le courant.
        if let tok = itemEndObserver { NotificationCenter.default.removeObserver(tok); itemEndObserver = nil }
        itemStatusObs = nil
        rateObs = nil
        removeProgressObserver()
        player?.pause()
        player?.replaceCurrentItem(with: nil)

        player = np
        nextPlayer = nil
        nextItemStatusObs = nil
        current = nextMeta
        capFiredFor = nil
        silentSince = nil
        currentFallbackUrl = nextFallbackUrl
        retriedWithProxy = false
        retriedFresh = false
        consumeUpcoming(current.videoId)
        preloadFirstUpcoming()

        player?.volume = 1.0
        if let item = player?.currentItem {
            itemEndObserver = NotificationCenter.default.addObserver(
                forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main
            ) { [weak self] _ in self?.onTrackEnded() }
            itemStatusObs = item.observe(\.status, options: [.new]) { [weak self] it, _ in
                self?.onItemStatus(it)
            }
        }
        rateObs = player?.observe(\.timeControlStatus, options: [.new]) { [weak self] pl, _ in
            self?.onTimeControlStatus(pl)
        }
        if wantsPlay { player?.play() } else { player?.pause() }

        crossfadeRunning = false
        fadeOutStarted = false
        nextTrackRequested = false
        pendingFadeIn = false

        startProgressObserver()
        updateNowPlaying()
        refreshCachedPosition()
        emit("playbackStateChanged", ["isPlaying": lastIsPlaying])
        emit("trackChanged", ["videoId": current.videoId])
        debug("[xfade] piste promue: \(current.videoId)")
    }

    // MARK: - Fin de piste / avance

    private func onTrackEnded() {
        if crossfadeRunning { return } // la rampe gère la promotion
        if let np = nextPlayer, np.currentItem?.status == .readyToPlay {
            promoteNextPlayer()
            return
        }
        releaseNextPlayer()
        fadeOutStarted = false
        nextTrackRequested = false

        // Avance native si la file a des titres (JS endormi possible).
        if upcoming.isEmpty { emit("trackEnded", [:]) } else { advanceNative() }
    }

    /// Passe au premier titre de la file sans la page web.
    private func advanceNative() {
        let next = upcoming.removeFirst()
        let vid = next.videoId
        playGen += 1
        let gen = playGen
        failed = false
        // Suivant pas encore prêt : l'ancien reste audible, mais n'est plus suivi. Sinon sa fin,
        // arrivée pendant l'extraction, ferait avancer la file une seconde fois.
        if cachedUrl(for: vid) == nil { detachAsOutgoing() }
        current = TrackMeta(videoId: vid, title: next.title, artist: next.artist, thumb: next.thumb)
        lastPosSec = 0
        lastDurSec = 0
        debug("[queue] avance native → \(vid)")
        resolveAudio(videoId: vid) { [weak self] primary, fallback, _ in
            // Un titre demandé entre-temps a pris la main : ne pas le remplacer.
            guard let self = self, gen == self.playGen else { return }
            if let primary = primary {
                self.currentFallbackUrl = fallback
                self.retriedWithProxy = false
                self.retriedFresh = false
                self.startPlayback(urlString: primary, autoplay: self.wantsPlay)
                self.emit("trackChanged", ["videoId": vid])
                self.confirmPause()
                // Préparer tout de suite le titre d'après, pendant que celui-ci joue.
                self.preloadFirstUpcoming()
            } else {
                self.giveUp()
                self.tellFailure { if $0 { self.emit("trackEnded", [:]) } }
            }
        }
    }

    /// La page web répond-elle tout de suite ? Posé par le plugin.
    var askPage: ((_ answer: @escaping (Bool) -> Void) -> Void)?

    /// Rappelle dès que la page répond, même des heures après. Posé par le plugin.
    var waitForPage: ((_ answered: @escaping () -> Void) -> Void)?

    /// À un avis d'échec, la page change de titre ou s'arrête. Endormie, elle ne le lit qu'à son
    /// réveil : si « lecture » ou « suivant » ont relancé la musique entre-temps, elle la couperait.
    /// On attend donc qu'elle réponde, puis `send` dit si l'échec est encore vrai.
    func tellFailure(_ send: @escaping (_ stillTrue: Bool) -> Void) {
        guard UIApplication.shared.applicationState == .background, let waitForPage = waitForPage else {
            send(true); return
        }
        let gen = playGen
        waitForPage { send(gen == self.playGen) }
    }

    /// « Suivant » / « précédent » des écouteurs, de la montre ou de l'écran verrouillé. App en
    /// arrière-plan, iOS peut avoir endormi la page : on lui demande d'abord si elle répond, et
    /// sans réponse le téléphone agit seul (comme NativeQueue.skip sur Android). L'ordre ne lui est
    /// pas envoyé en même temps : reçu à son réveil, il changerait de titre une seconde fois.
    private func remoteSkip(_ event: String) {
        guard UIApplication.shared.applicationState == .background, let askPage = askPage else {
            emit(event, [:]); return
        }
        askPage { [weak self] awake in
            guard let self = self else { return }
            if !awake, event == "skipPrevious" {
                self.seekTo(seconds: 0)   // la file ne connaît que la suite : retour au début du titre
            } else if !awake, let i = self.upcoming.firstIndex(where: { $0.videoId != self.current.videoId }) {
                // « Répéter ce titre » met le titre en cours dans la file : « suivant » le saute.
                self.upcoming.removeFirst(i)
                self.abortCrossfade()
                self.wantsPlay = true
                self.advanceNative()
            } else {
                self.emit(event, [:])
            }
        }
    }

    // MARK: - Observers

    private func onItemStatus(_ item: AVPlayerItem) {
        switch item.status {
        case .readyToPlay:
            if pendingFadeIn { startFadeInIfNeeded() }
            refreshCachedPosition()
            updateNowPlaying()
        case .failed:
            onPlaybackFailure(item)
        default:
            break
        }
    }

    private func onPlaybackFailure(_ item: AVPlayerItem) {
        NSLog("[sevenz-audio] lecture KO pour %@ (%@) : %@", current.videoId,
              retriedWithProxy ? "proxy" : "direct", String(describing: item.error))
        recoverPlayback(reason: item.error.map { String(describing: $0) } ?? "SOURCE")
    }

    /// Ordre de secours : 1) nouvelle extraction sur l'iPhone (l'URL en cache a pu mourir),
    /// 2) proxy serveur, 3) erreur au JS, qui passe au titre suivant.
    private func recoverPlayback(reason: String) {
        cancelStallWatchdog()
        let vid = current.videoId
        let resumeAt = lastPosSec
        if !retriedFresh, !vid.isEmpty {
            retriedFresh = true
            debug("[audio] URL morte (\(reason)), nouvelle extraction")
            // Fichier téléchargé illisible : le retirer, sinon il serait resservi à chaque essai.
            if OfflineStore.localURL(vid) != nil {
                NSLog("[sevenz-audio] fichier hors ligne illisible, supprimé : %@", vid)
                OfflineStore.delete(vid)
            }
            urlCache.removeValue(forKey: vid)
            saveUrlCache()
            let gen = playGen
            stopCurrent()
            resolveAudio(videoId: vid) { [weak self] primary, fallback, err in
                guard let self = self, gen == self.playGen, self.current.videoId == vid else { return }
                guard let primary = primary else {
                    self.emitPlaybackError(name: err ?? reason, videoId: vid)
                    return
                }
                self.currentFallbackUrl = fallback
                self.startPlayback(urlString: primary, autoplay: self.wantsPlay)
                self.restorePosition(resumeAt)
            }
            return
        }
        if !retriedWithProxy, let fb = currentFallbackUrl, !fb.isEmpty {
            retriedWithProxy = true
            debug("[audio] échec URL directe, retry via proxy")
            stopCurrent()
            startPlayback(urlString: fb, autoplay: wantsPlay)
            restorePosition(resumeAt)
            return
        }
        emitPlaybackError(name: reason, videoId: vid)
    }

    private func cancelStallWatchdog() {
        stallWork?.cancel()
        stallWork = nil
    }

    private func onTimeControlStatus(_ p: AVPlayer) {
        let playing = p.timeControlStatus == .playing || (p.timeControlStatus == .waitingToPlayAtSpecifiedRate && p.rate != 0)
        // timeControlStatus .waitingToPlayAtSpecifiedRate = buffering → ne pas basculer "paused"
        if p.timeControlStatus == .waitingToPlayAtSpecifiedRate {
            // Mise en mémoire tampon sans fin = URL morte sans erreur explicite d'AVPlayer.
            if stallWork == nil, p === player {
                let work = DispatchWorkItem { [weak self, weak p] in
                    guard let self = self, let p = p, p === self.player,
                          p.timeControlStatus == .waitingToPlayAtSpecifiedRate else { return }
                    self.stallWork = nil
                    NSLog("[sevenz-audio] lecture bloquée %.0f s pour %@", self.stallTimeoutSec, self.current.videoId)
                    self.recoverPlayback(reason: "STALLED")
                }
                stallWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + stallTimeoutSec, execute: work)
            }
            return
        }
        if p === player { cancelStallWatchdog() }
        lastIsPlaying = playing
        if playing != announcedPlaying { emit("playbackStateChanged", ["isPlaying": playing]) }
        updateNowPlayingRate()
    }

    private func refreshCachedPosition() {
        if let item = player?.currentItem {
            let pos = item.currentTime().seconds
            let dur = item.duration.seconds
            // Pas encore prêt, le lecteur annonce 0 : garder la position à laquelle on le relance.
            if pos.isFinite, item.status == .readyToPlay { lastPosSec = pos }
            if dur.isFinite { lastDurSec = cappedDur(dur) }
        }
        lastIsPlaying = (player?.rate ?? 0) > 0 || player?.timeControlStatus == .playing
    }

    private func removeProgressObserver() {
        if let obs = timeObserver { timeObserverPlayer?.removeTimeObserver(obs) }
        timeObserver = nil
        timeObserverPlayer = nil
    }

    /// Durées attendues (secondes) par videoId, envoyées par le JS : voir le plafond dans onPeriodicTick.
    private var expectedDur: [String: Double] = [:]

    /// Durée à afficher : la vraie durée du titre quand le fichier annonce bien plus long.
    private func cappedDur(_ dur: Double) -> Double {
        if let exp = expectedDur[current.videoId], exp >= 30, dur > exp + 25 { return exp }
        return dur
    }
    private var capFiredFor: String?
    private var silentSince: Double?
    private let meters = NSMapTable<AVPlayerItem, LevelMeter>.weakToStrongObjects()

    func setExpectedDurations(_ d: [String: Double]) {
        for (k, v) in d where v.isFinite && v > 0 { expectedDur[k] = v }
        if expectedDur.count > 300 { expectedDur = d }
    }

    private func startProgressObserver() {
        removeProgressObserver()
        timeObserver = player?.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: checkIntervalSec, preferredTimescale: 30),
            queue: .main
        ) { [weak self] _ in self?.onPeriodicTick() }
        timeObserverPlayer = player
    }

    // MARK: - Résolution d'URL (backend)

    private func cachedUrl(for videoId: String) -> String? {
        // Titre téléchargé : lu depuis l'iPhone, sans extraction ni réseau.
        if let local = OfflineStore.localURL(videoId) { return local.absoluteString }
        guard let entry = urlCache[videoId] else { return nil }
        if entry.expiresAt <= Date() { urlCache.removeValue(forKey: videoId); return nil }
        return entry.url
    }

    private func storeUrl(_ url: String, for videoId: String) {
        if urlCache.count >= urlCacheMax { urlCache.removeAll() }
        // Expiration : param `expire=` (unix ts) de l'URL googlevideo, sinon 90 min.
        var ttl = urlTtlFallbackSec
        if let comps = URLComponents(string: url),
           let exp = comps.queryItems?.first(where: { $0.name == "expire" })?.value,
           let ts = TimeInterval(exp) {
            ttl = max(0, ts - Date().timeIntervalSince1970 - urlSafetyMarginSec)
        }
        urlCache[videoId] = CachedUrl(url: url, expiresAt: Date().addingTimeInterval(ttl))
        saveUrlCache()
    }

    /// Les adresses valent ~6 h : on les garde entre deux lancements de l'appli.
    private func loadUrlCache() {
        guard let data = UserDefaults.standard.data(forKey: AudioEngine.urlCacheKey),
              let saved = try? JSONDecoder().decode([String: CachedUrl].self, from: data) else { return }
        let now = Date()
        // Écarte les entrées empoisonnées par une ancienne version (adresse = racine de l'API).
        urlCache = saved.filter {
            $0.value.expiresAt > now && ($0.value.url.contains("/videoplayback") || $0.value.url.contains("/audio/"))
        }
    }

    private func saveUrlCache() {
        if let data = try? JSONEncoder().encode(urlCache) {
            UserDefaults.standard.set(data, forKey: AudioEngine.urlCacheKey)
        }
    }

    /// Résout videoId → (URL directe, URL proxy de secours, erreur).
    private func resolveAudio(videoId: String, completion: @escaping (String?, String?, String?) -> Void) {
        let proxyFallback = "\(proxyBase)/audio/\(videoId)?format=m4a"
        if let cached = cachedUrl(for: videoId) {
            completion(cached, proxyFallback, nil)
            return
        }
        if resolveWaiters[videoId] != nil {
            resolveWaiters[videoId]?.append(completion)
            return
        }
        resolveWaiters[videoId] = [completion]
        // App en arrière-plan sans aucun son (entre deux titres, reprise après une coupure) : iOS peut
        // la suspendre au milieu de l'extraction. Cette tâche nous laisse le temps de relancer le son.
        var bgTask = UIBackgroundTaskIdentifier.invalid
        let endBgTask = {
            if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid }
        }
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "sevenz-next-track", expirationHandler: endBgTask)
        let completion: (String?, String?, String?) -> Void = { [weak self] primary, fallback, error in
            let waiters = self?.resolveWaiters.removeValue(forKey: videoId) ?? []
            waiters.forEach { $0(primary, fallback, error) }
            endBgTask()
        }
        // Extraction sur l'iPhone (IP résidentielle, comme NewPipe sur Android) ;
        // le serveur, bloqué par YouTube depuis l'hébergeur, ne sert plus que de secours.
        Task { [weak self] in
            guard let self = self else { return }
            if let local = await AudioEngine.extractLocallyWithRetry(videoId: videoId) {
                // YouTube refuse (403) toute lecture avant availableAt, ~5 s après l'extraction,
                // et l'adresse peut alors rester morte : on attend ici, hors du plafond d'extraction.
                let wait = local.availableAt.timeIntervalSinceNow
                if wait > 0 { try? await Task.sleep(nanoseconds: UInt64((min(wait, 15) + 0.3) * 1_000_000_000)) }
                DispatchQueue.main.async {
                    self.storeUrl(local.url, for: videoId)
                    completion(local.url, proxyFallback, nil)
                }
            } else {
                DispatchQueue.main.async {
                    self.debug("[audio] extraction locale KO, repli serveur")
                    self.resolveViaProxy(videoId: videoId, completion: completion)
                }
            }
        }
    }

    private struct Extracted { let url: String; let availableAt: Date }

    /// Extraction plafonnée à 12 s (la première après un lancement est la plus lente) ;
    /// un échec rapide (erreur, pas lenteur) est retenté une fois.
    private static func extractLocallyWithRetry(videoId: String) async -> Extracted? {
        let start = Date()
        if let found = await extractLocally(videoId: videoId, timeoutSec: 12) { return found }
        guard Date().timeIntervalSince(start) < 4 else { return nil }
        return await extractLocally(videoId: videoId, timeoutSec: 6)
    }

    /// Course entre l'extraction et un minuteur : YouTubeKit peut rester pendu sur un réseau lent.
    private static func extractLocally(videoId: String, timeoutSec: Double) async -> Extracted? {
        await withCheckedContinuation { (cont: CheckedContinuation<Extracted?, Never>) in
            let lock = NSLock()
            var done = false
            let finish: (Extracted?) -> Bool = { value in
                lock.lock(); defer { lock.unlock() }
                if done { return false }
                done = true
                cont.resume(returning: value)
                return true
            }
            // Passé ce moment, vérifier une adresse (2 s) ferait tout perdre au plafond.
            let checkUntil = Date().addingTimeInterval(timeoutSec - 3)
            let task = Task { _ = finish(await extractLocally(videoId: videoId, checkUntil: checkUntil)) }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeoutSec) {
                if finish(nil) {
                    task.cancel()
                    NSLog("[sevenz-audio] extraction locale > %.0f s pour %@", timeoutSec, videoId)
                }
            }
        }
    }

    /// Meilleur flux audio seul en m4a (AAC) : AVPlayer ne lit ni opus ni webm.
    private static func extractLocally(videoId: String, checkUntil: Date) async -> Extracted? {
        do {
            let streams = try await YouTube(videoID: videoId, methods: [.local]).streams
            let m4a = streams.filterAudioOnly().filter { $0.fileExtension == .m4a }
            guard var chosen = m4a.highestAudioBitrateStream() else {
                NSLog("[sevenz-audio] aucun flux m4a pour %@ (%d flux au total)", videoId, streams.count)
                return nil
            }
            // Le même format arrive de plusieurs clients YouTube. L'un le donne sans attente, mais il
            // coupe souvent après la première minute (403, 1 fois sur 4 en décembre) : on ne le garde
            // que si la fin du fichier répond. Sinon, adresse suivante, avec ses ~6 s d'attente.
            let usual = chosen, itag = queryValue("itag", in: chosen.url)
            for s in m4a.filter({ queryValue("itag", in: $0.url) == itag }).sorted(by: { $0.availableAt < $1.availableAt }) {
                chosen = s
                if s.availableAt > Date() { break }
                if Date() >= checkUntil { chosen = usual; break }   // extraction lente : comme sans vérification
                if await servesEnd(s.url) { break }
            }
            return Extracted(url: chosen.url.absoluteString, availableAt: chosen.availableAt)
        } catch {
            NSLog("[sevenz-audio] extraction locale KO pour %@ : %@", videoId, String(describing: error))
            return nil
        }
    }

    private static func queryValue(_ name: String, in url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == name }?.value
    }

    /// Demande les deux derniers octets : une adresse bridée répond 403 au lieu de 206.
    private static func servesEnd(_ url: URL) async -> Bool {
        guard let size = queryValue("clen", in: url).flatMap({ Int64($0) }), size > 2 else { return false }
        var req = URLRequest(url: url)
        req.timeoutInterval = 2
        req.setValue("bytes=\(size - 2)-\(size - 1)", forHTTPHeaderField: "Range")
        guard let (_, response) = try? await URLSession.shared.data(for: req) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 206
    }

    private func resolveViaProxy(videoId: String, completion: @escaping (String?, String?, String?) -> Void) {
        guard let url = URL(string: "\(proxyBase)/stream/\(videoId)?format=m4a") else {
            completion(nil, nil, "Bad proxy URL")
            return
        }
        // 10 s max : le serveur est souvent bloqué par YouTube ou en veille (Render gratuit).
        var req = URLRequest(url: url)
        req.timeoutInterval = 10
        URLSession.shared.dataTask(with: req) { [weak self] data, _, err in
            guard let self = self else { return }
            guard let data = data, err == nil,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                NSLog("[sevenz-audio] repli serveur KO pour %@ : %@", videoId, err?.localizedDescription ?? "réponse invalide")
                DispatchQueue.main.async { completion(nil, nil, "Résolution audio impossible: \(err?.localizedDescription ?? "réponse invalide")") }
                return
            }
            let audioUrl = json["audioUrl"] as? String ?? ""
            let proxyUrl = json["proxyUrl"] as? String ?? ""
            if audioUrl.isEmpty && proxyUrl.isEmpty {
                // Réponse d'erreur du serveur (ex. anti-bot YouTube) : ne rien mettre en cache.
                let reason = json["error"] as? String ?? "Aucune URL audio retournée"
                NSLog("[sevenz-audio] repli serveur sans flux pour %@ : %@", videoId, reason)
                DispatchQueue.main.async { completion(nil, nil, reason) }
                return
            }
            let proxyAbsolute = proxyUrl.hasPrefix("http") ? proxyUrl : "\(self.proxyBase.replacingOccurrences(of: "/api$", with: "", options: .regularExpression))\(proxyUrl)"
            let primary = !audioUrl.isEmpty ? audioUrl : (proxyAbsolute.isEmpty ? nil : proxyAbsolute)
            let fallback = proxyAbsolute.isEmpty ? nil : proxyAbsolute
            guard let primary = primary else {
                DispatchQueue.main.async { completion(nil, nil, "Aucune URL audio retournée") }
                return
            }
            self.storeUrl(primary, for: videoId)
            DispatchQueue.main.async { completion(primary, fallback, nil) }
        }.resume()
    }

    // MARK: - Now Playing + Remote commands

    private func updateNowPlaying() {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: current.title.isEmpty ? "Sevenz" : current.title,
            MPMediaItemPropertyArtist: current.artist,
            MPMediaItemPropertyMediaType: MPMediaType.music.rawValue
        ]
        if lastDurSec > 0 { info[MPMediaItemPropertyPlaybackDuration] = lastDurSec }
        if lastPosSec > 0 { info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = lastPosSec }
        info[MPNowPlayingInfoPropertyPlaybackRate] = lastIsPlaying ? 1.0 : 0.0
        // Pochette déjà téléchargée pour ce titre : on la remet tout de suite. Sans ça, chaque
        // mise à jour (démarrage, prêt à jouer) effaçait l'image de l'écran verrouillé puis la
        // retéléchargeait : elle clignotait à chaque titre.
        if let cached = artworkCache, cached.url == current.thumb {
            info[MPMediaItemPropertyArtwork] = cached.art
            MPNowPlayingInfoCenter.default().nowPlayingInfo = info
            return
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info

        // Pochette async
        if !current.thumb.isEmpty, let url = URL(string: current.thumb), artworkLoading != current.thumb {
            let capturedThumb = current.thumb
            artworkLoading = capturedThumb
            URLSession.shared.dataTask(with: url) { data, _, _ in
                let img = data.flatMap { UIImage(data: $0) }
                DispatchQueue.main.async {
                    if self.artworkLoading == capturedThumb { self.artworkLoading = nil }
                    guard let img = img else {
                        NSLog("[sevenz-audio] pochette illisible pour l'écran verrouillé : %@", capturedThumb)
                        return
                    }
                    let artwork = MPMediaItemArtwork(boundsSize: img.size) { _ in img }
                    self.artworkCache = (capturedThumb, artwork)
                    guard self.current.thumb == capturedThumb else { return }
                    var ni = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
                    ni[MPMediaItemPropertyArtwork] = artwork
                    MPNowPlayingInfoCenter.default().nowPlayingInfo = ni
                }
            }.resume()
        }
    }

    private var artworkCache: (url: String, art: MPMediaItemArtwork)?
    private var artworkLoading: String?

    private func updateNowPlayingRate() {
        refreshCachedPosition()
        var ni = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
        ni[MPNowPlayingInfoPropertyElapsedPlaybackTime] = lastPosSec
        ni[MPNowPlayingInfoPropertyPlaybackRate] = lastIsPlaying ? 1.0 : 0.0
        ni[MPMediaItemPropertyPlaybackDuration] = lastDurSec
        MPNowPlayingInfoCenter.default().nowPlayingInfo = ni
    }

    private func setupRemoteCommands() {
        let cc = MPRemoteCommandCenter.shared()
        cc.playCommand.addTarget { [weak self] _ in self?.resume(); return .success }
        cc.pauseCommand.addTarget { [weak self] _ in self?.pause(); return .success }
        cc.togglePlayPauseCommand.addTarget { [weak self] _ in
            guard let s = self else { return .commandFailed }
            // Titre en cours de chargement (pas encore de lecteur) : il compte comme « en lecture ».
            s.lastIsPlaying || (s.wantsPlay && s.player == nil) ? s.pause() : s.resume()
            return .success
        }
        cc.nextTrackCommand.addTarget { [weak self] _ in
            self?.remoteSkip("skipNext"); return .success
        }
        cc.previousTrackCommand.addTarget { [weak self] _ in
            self?.remoteSkip("skipPrevious"); return .success
        }
        cc.changePlaybackPositionCommand.addTarget { [weak self] ev in
            guard let s = self, let e = ev as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            s.seekTo(seconds: e.positionTime)
            return .success
        }
        // Écran de verrouillage : précédent / suivant, PAS ±10 s. Quand skipForward et
        // skipBackward sont actifs, iOS les affiche à la place des flèches de titre.
        cc.skipBackwardCommand.isEnabled = false
        cc.skipForwardCommand.isEnabled = false
        cc.nextTrackCommand.isEnabled = true
        cc.previousTrackCommand.isEnabled = true
    }

    private func setupAudioObservers() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(onInterruption(_:)),
                       name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(onRouteChange(_:)),
                       name: AVAudioSession.routeChangeNotification, object: nil)
    }

    @objc private func onInterruption(_ note: Notification) {
        guard let info = note.userInfo,
              let typeRaw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeRaw) else { return }
        if type == .began {
            let wanted = wantsPlay   // avant pause(), qui l'efface
            pause()
            resumeAfterInterruption = wanted
        } else if type == .ended {
            let optRaw = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            if resumeAfterInterruption, AVAudioSession.InterruptionOptions(rawValue: optRaw).contains(.shouldResume) {
                resume()
            }
            resumeAfterInterruption = false
        }
    }

    /// Casque débranché / route perdue → pause (handleAudioBecomingNoisy Android).
    @objc private func onRouteChange(_ note: Notification) {
        guard let info = note.userInfo,
              let reasonRaw = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: reasonRaw),
              reason == .oldDeviceUnavailable else { return }
        // iOS envoie cet avis depuis un autre thread que le principal.
        DispatchQueue.main.async { self.pause() }
    }

    // MARK: - Events / helpers

    private func emit(_ name: String, _ data: [String: Any]) {
        if name == "playbackStateChanged" { announcedPlaying = data["isPlaying"] as? Bool ?? false }
        DispatchQueue.main.async { self.eventSink?(name, data) }
    }

    private func emitPlaybackError(name: String, videoId: String) {
        // Lecteur bloqué retiré : laissé en place, il renverrait plus tard une seconde erreur, et
        // la page passerait seule au titre suivant.
        giveUp()
        tellFailure { stillTrue in
            guard stillTrue else { return }
            self.emit("playbackError", [
                "name": name,
                "videoId": videoId,
                "nativeRetry": false,
                "nativeSkipped": false
            ])
        }
    }

    private func debug(_ msg: String) {
        emit("crossfadeDebug", ["msg": msg])
    }
}
