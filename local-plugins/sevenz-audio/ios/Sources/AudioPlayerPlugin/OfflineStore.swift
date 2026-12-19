import Foundation

// MARK: - OfflineStore
//
// Titres téléchargés pour l'écoute hors ligne : un fichier m4a par vidéo dans
// Application Support/offline (hors sauvegarde iCloud, comme Spotify). Rien n'y est
// supprimé sans demande explicite, contrairement au cache d'adresses.
//
// La lecture n'a rien à savoir de ce module : AudioEngine.cachedUrl(for:) renvoie
// l'adresse file:// d'un titre téléchargé avant toute adresse réseau.

enum OfflineStore {

    private static let dir: URL? = {
        guard let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        var d = base.appendingPathComponent("offline", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? d.setResourceValues(values)
        return d
    }()

    /// Morceaux bornés : sans fin de plage, googlevideo bride le débit.
    private static let chunk: Int64 = 4 * 1024 * 1024

    private static func fileURL(_ videoId: String) -> URL? {
        guard let dir = dir, videoId.range(of: "^[A-Za-z0-9_-]{6,20}$", options: .regularExpression) != nil else { return nil }
        // Extension obligatoire : AVPlayer déduit le format d'un fichier local de son extension.
        return dir.appendingPathComponent("\(videoId).m4a")
    }

    static func localURL(_ videoId: String) -> URL? {
        guard let f = fileURL(videoId),
              let size = (try? FileManager.default.attributesOfItem(atPath: f.path))?[.size] as? Int64,
              size > 0 else { return nil }
        return f
    }

    @discardableResult
    static func delete(_ videoId: String) -> Bool {
        guard let f = fileURL(videoId) else { return false }
        if !FileManager.default.fileExists(atPath: f.path) { return true }
        return (try? FileManager.default.removeItem(at: f)) != nil
    }

    static func list() -> [(videoId: String, bytes: Int64)] {
        guard let dir = dir,
              let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey]) else { return [] }
        return files.compactMap { f in
            guard f.pathExtension == "m4a" else { return nil }   // .part : téléchargement interrompu
            let size = (try? f.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
            return (f.deletingPathExtension().lastPathComponent, Int64(size))
        }
    }

    /// Télécharge `url` pour `videoId` dans un .part renommé à la fin : un téléchargement
    /// coupé ne laisse jamais un fichier tronqué que la lecture prendrait pour bon.
    static func download(videoId: String, from url: URL) async throws -> Int64 {
        guard let target = fileURL(videoId) else { throw err("Identifiant invalide") }
        if let existing = localURL(videoId) {
            return ((try? FileManager.default.attributesOfItem(atPath: existing.path))?[.size] as? Int64) ?? 0
        }
        let part = target.appendingPathExtension("part")
        FileManager.default.createFile(atPath: part.path, contents: nil)
        guard let out = try? FileHandle(forWritingTo: part) else { throw err("Écriture impossible") }
        var ok = false
        defer {
            try? out.close()
            if !ok { try? FileManager.default.removeItem(at: part) }
        }

        var total: Int64 = -1
        if let clen = URLComponents(url: url, resolvingAgainstBaseURL: false)?
            .queryItems?.first(where: { $0.name == "clen" })?.value { total = Int64(clen) ?? -1 }

        var pos: Int64 = 0
        while total < 0 || pos < total {
            let end = total > 0 ? min(total, pos + chunk) - 1 : pos + chunk - 1
            var req = URLRequest(url: url)
            req.timeoutInterval = 30
            req.setValue("bytes=\(pos)-\(end)", forHTTPHeaderField: "Range")
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse else { throw err("Réponse invalide") }
            if http.statusCode == 416, total < 0, pos > 0 { break }
            guard (200...299).contains(http.statusCode) else { throw err("HTTP \(http.statusCode)") }
            if total < 0, let cr = http.value(forHTTPHeaderField: "Content-Range"),
               let slash = cr.lastIndex(of: "/") {
                total = Int64(cr[cr.index(after: slash)...].trimmingCharacters(in: .whitespaces)) ?? -1
            }
            try out.write(contentsOf: data)
            pos += Int64(data.count)
            // 200 : plage ignorée, le fichier entier vient d'arriver.
            if http.statusCode == 200 { total = pos; break }
            if data.isEmpty { break }
        }
        guard pos > 0, total <= 0 || pos == total else { throw err("Téléchargement incomplet (\(pos)/\(total))") }
        try out.close()
        try FileManager.default.moveItem(at: part, to: target)
        ok = true
        return pos
    }

    private static func err(_ message: String) -> NSError {
        NSError(domain: "OfflineStore", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
