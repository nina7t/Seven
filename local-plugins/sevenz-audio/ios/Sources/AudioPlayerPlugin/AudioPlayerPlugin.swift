import Foundation
import Capacitor
import UIKit

/**
 * Bridge Capacitor ↔ AudioEngine.
 * Enregistré sous le nom "AudioPlayerPlugin" — le JS appelle
 * window.Capacitor.Plugins.AudioPlayerPlugin (même contrat que le plugin Android).
 */
@objc(AudioPlayerPlugin)
public class AudioPlayerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AudioPlayerPlugin"
    public let jsName = "AudioPlayerPlugin"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "playVideo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pause", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resume", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSleepTimer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "isPlaying", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPosition", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "seekTo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipNext", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "skipPrevious", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "preload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPreloadedUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPreloadCache", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setUpcoming", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setExpectedDurations", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCrossfade", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelCrossfade", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "loadNextTrack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openAudioSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resolveTrack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "download", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelDownloads", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listDownloads", returnType: CAPPluginReturnPromise)
    ]

    private let engine = AudioEngine.shared

    public override func load() {
        engine.eventSink = { [weak self] event, data in
            self?.notifyListeners(event, data: data)
        }
        // Même question et même délai qu'askPage sur Android. Tout se passe sur le thread principal.
        engine.askPage = { [weak self] answer in
            var answered = false
            let once: (Bool) -> Void = { awake in
                if !answered { answered = true; answer(awake) }
            }
            self?.bridge?.webView?.evaluateJavaScript(
                "typeof skipNext==='function'&&typeof S!=='undefined'&&!!S.currentTrack&&S.queue.length>0"
            ) { result, _ in once(result as? Bool == true) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) { once(false) }
        }
        engine.waitForPage = { [weak self] answered in
            guard let page = self?.bridge?.webView else { answered(); return }
            page.evaluateJavaScript("1") { _, _ in answered() }
        }
    }

    // MARK: - Lecture

    @objc func playVideo(_ call: CAPPluginCall) {
        guard let videoId = call.getString("videoId"), !videoId.isEmpty else {
            call.reject("videoId manquant")
            return
        }
        let title = call.getString("title") ?? ""
        let artist = call.getString("artist") ?? ""
        let thumb = call.getString("thumb") ?? ""

        DispatchQueue.main.async {
            self.engine.play(videoId: videoId, title: title, artist: artist, thumb: thumb) { error in
                guard let error = error else { call.resolve(["success": true]); return }
                self.engine.tellFailure { stillTrue in
                    if stillTrue { call.reject(error); return }
                    // Relancé depuis sans la page : elle quitte le chargement comme après une réussite.
                    call.resolve(["success": true])
                    self.engine.confirmPause()
                }
            }
        }
    }

    /// Lecture d'une URL déjà résolue (legacy).
    @objc func play(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), !url.isEmpty else {
            call.reject("url manquante")
            return
        }
        DispatchQueue.main.async {
            self.engine.play(
                url: url,
                title: call.getString("title") ?? "",
                artist: call.getString("artist") ?? "",
                thumb: call.getString("thumb") ?? ""
            )
            call.resolve(["success": true])
        }
    }

    @objc func pause(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.engine.pause(); call.resolve(["success": true]) }
    }

    @objc func resume(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.engine.resume(); call.resolve(["success": true]) }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.engine.stop(); call.resolve(["success": true]) }
    }

    /// Pause dans `ms` millisecondes, même si la page dort. 0 = annuler.
    @objc func setSleepTimer(_ call: CAPPluginCall) {
        let ms = call.getDouble("ms") ?? 0
        DispatchQueue.main.async { self.engine.setSleepTimer(ms: ms); call.resolve() }
    }

    @objc func isPlaying(_ call: CAPPluginCall) {
        call.resolve(["isPlaying": engine.isPlaying()])
    }

    @objc func getPosition(_ call: CAPPluginCall) {
        let (pos, dur, playing) = engine.getPosition()
        call.resolve(["position": pos, "duration": dur, "isPlaying": playing])
    }

    @objc func seekTo(_ call: CAPPluginCall) {
        let seconds = call.getDouble("position") ?? 0
        DispatchQueue.main.async { self.engine.seekTo(seconds: seconds); call.resolve() }
    }

    /// Emet l'évènement vers le JS (utilisé par les contrôles natifs).
    @objc func skipNext(_ call: CAPPluginCall) {
        notifyListeners("skipNext", data: [:])
        call.resolve()
    }

    @objc func skipPrevious(_ call: CAPPluginCall) {
        notifyListeners("skipPrevious", data: [:])
        call.resolve()
    }

    // MARK: - Téléchargements hors ligne

    @objc func download(_ call: CAPPluginCall) {
        guard let videoId = call.getString("videoId"), !videoId.isEmpty else {
            call.reject("videoId manquant")
            return
        }
        DispatchQueue.main.async {
            self.engine.download(videoId: videoId) { bytes, error in
                if let bytes = bytes {
                    call.resolve(["videoId": videoId, "bytes": bytes])
                } else {
                    call.reject(error ?? "Téléchargement impossible")
                }
            }
        }
    }

    @objc func cancelDownloads(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.engine.cancelDownloads()
            call.resolve()
        }
    }

    @objc func deleteDownload(_ call: CAPPluginCall) {
        call.resolve(["deleted": OfflineStore.delete(call.getString("videoId") ?? "")])
    }

    @objc func listDownloads(_ call: CAPPluginCall) {
        let items = OfflineStore.list()
        call.resolve([
            "items": items.map { ["videoId": $0.videoId, "bytes": $0.bytes] },
            "totalBytes": items.reduce(Int64(0)) { $0 + $1.bytes }
        ])
    }

    // MARK: - Préload / file

    @objc func preload(_ call: CAPPluginCall) {
        guard let videoId = call.getString("videoId"), !videoId.isEmpty else {
            call.reject("videoId manquant")
            return
        }
        // Le cache d'adresses vit sur le thread principal, comme le reste du moteur.
        DispatchQueue.main.async {
            if self.engine.getPreloadedUrl(videoId: videoId) != nil {
                call.resolve(["cached": true, "videoId": videoId])
                return
            }
            self.engine.preload(videoId: videoId) { _ in }
            call.resolve(["preloading": true, "videoId": videoId])
        }
    }

    @objc func getPreloadedUrl(_ call: CAPPluginCall) {
        let videoId = call.getString("videoId") ?? ""
        DispatchQueue.main.async {
            if let url = self.engine.getPreloadedUrl(videoId: videoId) {
                call.resolve(["videoId": videoId, "hasUrl": true, "url": url])
            } else {
                call.resolve(["videoId": videoId, "hasUrl": false])
            }
        }
    }

    @objc func clearPreloadCache(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.engine.clearPreloadCache(); call.resolve() }
    }

    @objc func setExpectedDurations(_ call: CAPPluginCall) {
        var out: [String: Double] = [:]
        for case let d as [String: Any] in call.getArray("items") ?? [] {
            if let vid = d["videoId"] as? String, let sec = (d["seconds"] as? NSNumber)?.doubleValue { out[vid] = sec }
        }
        DispatchQueue.main.async {
            self.engine.setExpectedDurations(out)
            call.resolve()
        }
    }

    @objc func setUpcoming(_ call: CAPPluginCall) {
        let raw = call.getArray("tracks") ?? []
        let tracks: [UpcomingTrack] = raw.compactMap { item in
            guard let d = item as? [String: Any], let vid = d["videoId"] as? String else { return nil }
            return UpcomingTrack(
                videoId: vid,
                title: d["title"] as? String ?? "",
                artist: d["artist"] as? String ?? "",
                thumb: d["thumb"] as? String ?? ""
            )
        }
        DispatchQueue.main.async {
            self.engine.setUpcoming(tracks: tracks)
            call.resolve()
        }
    }

    // MARK: - Crossfade

    @objc func setCrossfade(_ call: CAPPluginCall) {
        let ms = call.getInt("durationMs") ?? 0
        DispatchQueue.main.async {
            self.engine.setCrossfade(durationMs: ms)
            call.resolve(["durationMs": ms])
        }
    }

    @objc func cancelCrossfade(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.engine.cancelCrossfade(); call.resolve() }
    }

    @objc func loadNextTrack(_ call: CAPPluginCall) {
        guard let videoId = call.getString("videoId"), !videoId.isEmpty else {
            call.reject("videoId manquant")
            return
        }
        DispatchQueue.main.async {
            self.engine.loadNextTrack(
                videoId: videoId,
                title: call.getString("title") ?? "",
                artist: call.getString("artist") ?? "",
                thumb: call.getString("thumb") ?? ""
            ) { error in
                if let error = error { call.reject(error) } else { call.resolve(["loaded": true]) }
            }
        }
    }

    // MARK: - Divers

    /// Pas d'équivalent des réglages Bluetooth Android : on ouvre les réglages de l'app.
    @objc func openAudioSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) {
                UIApplication.shared.open(url)
            }
            call.resolve()
        }
    }

    /// Résolution titre → videoId : d'abord le catalogue YouTube Music, interrogé depuis
    /// l'iPhone (comme NewPipe sur Android) ; le backend ne sert plus que de repli.
    @objc func resolveTrack(_ call: CAPPluginCall) {
        let artist = call.getString("artist") ?? ""
        let title = call.getString("title") ?? ""
        let q = "\(artist) \(title)".trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { call.reject("artist/title manquants"); return }
        let durationSec = call.getInt("durationSec")
        YTMusicSearch.find(artist: artist, title: title, durationSec: durationSec) { [weak self] match in
            guard let self = self else { return }
            guard let m = match else { self.resolveTrackViaServer(call, artist: artist, title: title, q: q); return }
            // Durée attendue retenue côté natif (Deezer si fournie, sinon YouTube Music) :
            // AVPlayer surestime parfois la durée des flux m4a YouTube (8:41 pour un titre
            // de 4:35) ; le plafond du moteur coupe alors à la vraie fin, quel que soit le
            // code web chargé.
            let expected = Double((durationSec ?? 0) > 0 ? durationSec! : (m.durationSec ?? 0))
            if expected > 0 {
                DispatchQueue.main.async { self.engine.setExpectedDurations([m.videoId: expected]) }
            }
            if call.getBool("fetchAudio") == true {
                DispatchQueue.main.async { self.engine.preload(videoId: m.videoId) { _ in } }
            }
            call.resolve([
                "videoId": m.videoId,
                "title": m.title,
                "uploader": m.artists.joined(separator: ", "),
                "durationSec": m.durationSec ?? 0,
                "score": 1,
                "thumb": m.thumb
            ])
        }
    }

    /// Ancien chemin : 1er résultat YouTube via le serveur Render (lent quand il dort).
    private func resolveTrackViaServer(_ call: CAPPluginCall, artist: String, title: String, q: String) {
        let base = AudioEngine.resolutionProxyBase()
        guard let url = URL(string: "\(base)/youtube/search?q=\(q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? q)&maxResults=1") else {
            call.reject("URL de recherche invalide")
            return
        }
        // 15 s et non les 60 s par défaut : au-delà, mieux vaut le message d'erreur de la page.
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        URLSession.shared.dataTask(with: req) { data, _, err in
            guard let data = data, err == nil,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let items = json["items"] as? [[String: Any]],
                  let first = items.first,
                  let id = (first["id"] as? [String: Any])?["videoId"] as? String else {
                call.reject("Aucun résultat")
                return
            }
            // Comme sur Android (fetchAudio) : l'adresse audio est extraite dans la foulée.
            if call.getBool("fetchAudio") == true {
                DispatchQueue.main.async { self.engine.preload(videoId: id) { _ in } }
            }
            let snippet = first["snippet"] as? [String: Any] ?? [:]
            let thumbs = (snippet["thumbnails"] as? [String: Any])?["high"] as? [String: Any]
            call.resolve([
                "videoId": id,
                "title": snippet["title"] as? String ?? title,
                "uploader": snippet["channelTitle"] as? String ?? artist,
                "durationSec": 0,
                "score": 0,
                "thumb": thumbs?["url"] as? String ?? ""
            ])
        }.resume()
    }
}
