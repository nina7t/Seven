import Foundation
import Capacitor
import CryptoKit

/**
 * Mise à jour du code web sans réinstaller l'app.
 *
 * Le serveur publie un version.json (liste de fichiers + SHA-256). Le plugin télécharge
 * les fichiers dans Library/NoCloud/ionic_built_snapshots/<version>/, vérifie chaque
 * empreinte, puis Capacitor charge ce dossier à la place du www embarqué (même origine
 * capacitor://localhost : localStorage et session conservés).
 *
 * JS : window.Capacitor.Plugins.LiveUpdate.{stage, activate, rollback}
 */
@objc(LiveUpdatePlugin)
public class LiveUpdatePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LiveUpdatePlugin"
    public let jsName = "LiveUpdate"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "stage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "rollback", returnType: CAPPluginReturnPromise)
    ]

    private struct Manifest: Decodable {
        struct Item: Decodable { let path: String; let sha256: String }
        let version: String
        let files: [Item]
    }

    /// Nouvelle installation (câble/Xcode) : le code web embarqué est forcément le plus
    /// récent connu de ce binaire. Sans cette remise à zéro, Capacitor rechargeait le
    /// dernier instantané téléchargé, plus ancien, et l'app tournait sur du vieux code.
    public override func load() {
        let exe = Bundle.main.executableURL
        let stamp = (try? exe?.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)
            .flatMap { $0 }.map { String($0.timeIntervalSince1970) } ?? ""
        let key = "sevenz_binary_stamp"
        guard !stamp.isEmpty, UserDefaults.standard.string(forKey: key) != stamp else { return }
        UserDefaults.standard.set(stamp, forKey: key)
        let persisted = KeyValueStore.standard["serverBasePath", as: String.self] ?? ""
        KeyValueStore.standard["serverBasePath"] = nil as String?
        try? FileManager.default.removeItem(at: Self.snapshotsDir)
        guard !persisted.isEmpty else { return }
        DispatchQueue.main.async {
            if let vc = self.bridge?.viewController as? CAPBridgeViewController,
               let embedded = Bundle.main.url(forResource: "public", withExtension: nil) {
                vc.setServerBasePath(path: embedded.path)
            }
        }
    }

    private static var snapshotsDir: URL {
        let lib = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask)[0]
        return lib.appendingPathComponent("NoCloud", isDirectory: true)
            .appendingPathComponent("ionic_built_snapshots", isDirectory: true)
    }

    private static func validVersion(_ v: String) -> Bool {
        !v.isEmpty && v.count <= 64 && v.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" || $0 == "." } && !v.hasPrefix(".")
    }

    private static func validPath(_ p: String) -> Bool {
        !p.isEmpty && !p.hasPrefix("/") && !p.split(separator: "/").contains("..")
    }

    private static func fetch(_ url: URL) throws -> Data {
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        var out: Data?
        var err: Error?
        let sem = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: req) { data, resp, error in
            if let error = error { err = error }
            else if let http = resp as? HTTPURLResponse, http.statusCode != 200 {
                err = NSError(domain: "LiveUpdate", code: http.statusCode,
                              userInfo: [NSLocalizedDescriptionKey: "HTTP \(http.statusCode) pour \(url.lastPathComponent)"])
            } else { out = data }
            sem.signal()
        }.resume()
        sem.wait()
        if let err = err { throw err }
        return out ?? Data()
    }

    // MARK: - stage : télécharge + vérifie, ne change rien à l'affichage

    @objc func stage(_ call: CAPPluginCall) {
        guard let base = call.getString("baseUrl"), let baseURL = URL(string: base.hasSuffix("/") ? base : base + "/"),
              baseURL.scheme == "https" else {
            call.reject("baseUrl https manquante")
            return
        }
        let current = call.getString("current") ?? ""

        DispatchQueue.global(qos: .utility).async {
            do {
                let raw = try Self.fetch(baseURL.appendingPathComponent("version.json"))
                let manifest = try JSONDecoder().decode(Manifest.self, from: raw)
                guard Self.validVersion(manifest.version),
                      manifest.files.contains(where: { $0.path == "index.html" }) else {
                    throw NSError(domain: "LiveUpdate", code: 1, userInfo: [NSLocalizedDescriptionKey: "version.json invalide"])
                }
                if manifest.version == current {
                    call.resolve(["status": "uptodate", "version": manifest.version])
                    return
                }

                let fm = FileManager.default
                let finalDir = Self.snapshotsDir.appendingPathComponent(manifest.version, isDirectory: true)
                if fm.fileExists(atPath: finalDir.appendingPathComponent("index.html").path) {
                    call.resolve(["status": "staged", "version": manifest.version])
                    return
                }

                let tmpDir = Self.snapshotsDir.appendingPathComponent(manifest.version + ".tmp", isDirectory: true)
                try? fm.removeItem(at: tmpDir)
                try fm.createDirectory(at: tmpDir, withIntermediateDirectories: true)

                for item in manifest.files {
                    guard Self.validPath(item.path) else {
                        throw NSError(domain: "LiveUpdate", code: 2, userInfo: [NSLocalizedDescriptionKey: "chemin refusé : \(item.path)"])
                    }
                    var remote = baseURL
                    for part in item.path.split(separator: "/") { remote.appendPathComponent(String(part)) }
                    let data = try Self.fetch(remote)
                    let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
                    guard hash == item.sha256 else {
                        throw NSError(domain: "LiveUpdate", code: 3, userInfo: [NSLocalizedDescriptionKey: "empreinte différente : \(item.path)"])
                    }
                    let dest = tmpDir.appendingPathComponent(item.path)
                    try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try data.write(to: dest, options: .atomic)
                }

                try? fm.removeItem(at: finalDir)
                try fm.moveItem(at: tmpDir, to: finalDir)
                Self.cleanup(keeping: [manifest.version])
                call.resolve(["status": "staged", "version": manifest.version])
            } catch {
                call.reject(error.localizedDescription)
            }
        }
    }

    /// Supprime les anciens snapshots (garde ceux demandés et celui actuellement persisté).
    private static func cleanup(keeping: [String]) {
        var keep = Set(keeping)
        if let persisted = KeyValueStore.standard["serverBasePath", as: String.self], !persisted.isEmpty {
            keep.insert(URL(fileURLWithPath: persisted).lastPathComponent)
        }
        let fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(atPath: snapshotsDir.path) else { return }
        for name in names where !keep.contains(name) {
            try? fm.removeItem(at: snapshotsDir.appendingPathComponent(name))
        }
    }

    // MARK: - activate : bascule l'affichage (recharge la WebView) et mémorise pour les lancements suivants

    @objc func activate(_ call: CAPPluginCall) {
        guard let version = call.getString("version"), Self.validVersion(version) else {
            call.reject("version invalide")
            return
        }
        let dir = Self.snapshotsDir.appendingPathComponent(version, isDirectory: true)
        guard FileManager.default.fileExists(atPath: dir.appendingPathComponent("index.html").path) else {
            call.reject("snapshot absent")
            return
        }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController as? CAPBridgeViewController else {
                call.reject("vue indisponible")
                return
            }
            KeyValueStore.standard["serverBasePath"] = dir.path
            call.resolve()
            vc.setServerBasePath(path: dir.path)
        }
    }

    // MARK: - rollback : retour au www embarqué dans l'app

    @objc func rollback(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController as? CAPBridgeViewController,
                  let embedded = Bundle.main.url(forResource: "public", withExtension: nil) else {
                call.reject("www embarqué introuvable")
                return
            }
            KeyValueStore.standard["serverBasePath"] = nil as String?
            call.resolve()
            vc.setServerBasePath(path: embedded.path)
        }
    }
}
