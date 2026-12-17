import Foundation

// MARK: - Recherche YouTube Music sur l'iPhone
//
// Pendant d'Android (NewPipeResolver, filtre MUSIC_SONGS) : on cherche dans le catalogue
// officiel YouTube Music, depuis le téléphone. Avant, l'iPhone demandait au serveur Render
// le 1er résultat YouTube, sans contrôle : jusqu'à 45 s d'attente quand Render dormait,
// et parfois une reprise ou un live à la place du vrai titre.
//
// Règles volontairement strictes : mieux vaut ne rien trouver (le serveur prend le relais)
// que jouer le mauvais morceau.

struct YTMusicMatch {
    let videoId: String
    let title: String
    let artists: [String]
    let durationSec: Int?
    let thumb: String
}

enum YTMusicSearch {

    /// Filtre « Titres » de YouTube Music (catalogue officiel, pas les vidéos d'utilisateurs).
    private static let songsParam = "EgWKAQIIAWoMEA4QChADEAQQCRAF"
    private static let durationRejectSec = 20

    /// Mots qui désignent une AUTRE version que l'originale, refusés sauf s'ils sont
    /// dans le titre demandé.
    private static let variantWords: [String] = [
        "live", "remix", "cover", "karaoke", "instrumental", "acoustic", "acoustique",
        "slowed", "sped up", "speed up", "nightcore", "reverb", "8d", "tribute",
        "reprise", "extended", "demo", "unplugged", "orchestral"
    ]
    // Pas « edit », « version » ni « mix » : « Alors on danse (Radio Edit) » EST le titre
    // officiel. La durée écarte déjà les versions longues.

    static func find(artist: String, title: String, durationSec: Int?,
                     completion: @escaping (YTMusicMatch?) -> Void) {
        let query = "\(artist) \(title)".trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty,
              let url = URL(string: "https://music.youtube.com/youtubei/v1/search?prettyPrint=false") else {
            completion(nil); return
        }
        let day: String = {
            let f = DateFormatter()
            f.locale = Locale(identifier: "en_US_POSIX")
            f.timeZone = TimeZone(identifier: "UTC")
            f.dateFormat = "yyyyMMdd"
            return f.string(from: Date().addingTimeInterval(-86_400))
        }()
        let body: [String: Any] = [
            "context": ["client": ["clientName": "WEB_REMIX", "clientVersion": "1.\(day).01.00",
                                   "hl": "en", "gl": "FR"]],
            "query": query,
            "params": songsParam
        ]
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 6
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("https://music.youtube.com", forHTTPHeaderField: "Origin")
        req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
                     forHTTPHeaderField: "User-Agent")
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        URLSession.shared.dataTask(with: req) { data, _, err in
            guard let data = data, err == nil,
                  let json = try? JSONSerialization.jsonObject(with: data) else {
                NSLog("[sevenz-ytm] recherche KO : %@", err?.localizedDescription ?? "réponse illisible")
                completion(nil); return
            }
            let candidates = parse(json)
            let best = pick(candidates, artist: artist, title: title, durationSec: durationSec)
            if best == nil { NSLog("[sevenz-ytm] aucun résultat fiable pour « %@ » (%d candidats)", query, candidates.count) }
            completion(best)
        }.resume()
    }

    // MARK: Lecture de la réponse

    static func parse(_ json: Any) -> [YTMusicMatch] {
        var renderers: [[String: Any]] = []
        collect(json, into: &renderers)
        return renderers.compactMap { r in
            guard let videoId = (r["playlistItemData"] as? [String: Any])?["videoId"] as? String,
                  let cols = r["flexColumns"] as? [[String: Any]], cols.count >= 2 else { return nil }
            let runs = cols.map { c -> [[String: Any]] in
                let col = c["musicResponsiveListItemFlexColumnRenderer"] as? [String: Any]
                return ((col?["text"] as? [String: Any])?["runs"] as? [[String: Any]]) ?? []
            }
            let title = runs[0].compactMap { $0["text"] as? String }.joined()
            var artists: [String] = []
            var duration: Int?
            for run in runs[1] {
                guard let text = run["text"] as? String else { continue }
                if pageType(of: run) == "MUSIC_PAGE_TYPE_ARTIST" { artists.append(text) }
                if let d = parseDuration(text) { duration = d }
            }
            // Artiste sans lien (rare) : 1er segment avant « • ».
            if artists.isEmpty, let first = runs[1].first?["text"] as? String, first != " • " { artists = [first] }
            let thumbs = (((r["thumbnail"] as? [String: Any])?["musicThumbnailRenderer"] as? [String: Any])?["thumbnail"] as? [String: Any])?["thumbnails"] as? [[String: Any]]
            let thumb = thumbs?.last?["url"] as? String ?? ""
            return YTMusicMatch(videoId: videoId, title: title, artists: artists, durationSec: duration, thumb: thumb)
        }
    }

    private static func pageType(of run: [String: Any]) -> String? {
        let nav = run["navigationEndpoint"] as? [String: Any]
        let browse = nav?["browseEndpoint"] as? [String: Any]
        let configs = browse?["browseEndpointContextSupportedConfigs"] as? [String: Any]
        let music = configs?["browseEndpointContextMusicConfig"] as? [String: Any]
        return music?["pageType"] as? String
    }

    private static func collect(_ o: Any, into out: inout [[String: Any]]) {
        if let d = o as? [String: Any] {
            for (k, v) in d {
                if k == "musicResponsiveListItemRenderer", let r = v as? [String: Any] { out.append(r) }
                else { collect(v, into: &out) }
            }
        } else if let a = o as? [Any] {
            for x in a { collect(x, into: &out) }
        }
    }

    private static func parseDuration(_ s: String) -> Int? {
        let parts = s.trimmingCharacters(in: .whitespaces).split(separator: ":")
        guard parts.count >= 2, parts.count <= 3, parts.allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isNumber) }) else { return nil }
        return parts.reduce(0) { $0 * 60 + (Int($1) ?? 0) }
    }

    // MARK: Choix

    static func pick(_ candidates: [YTMusicMatch], artist: String, title: String, durationSec: Int?) -> YTMusicMatch? {
        let wantArtist = tokens(artist)
        let wantTitle = norm(stripBrackets(title))
        let wantTitleFull = norm(title)
        var best: (match: YTMusicMatch, diff: Int)?
        for c in candidates.prefix(10) {
            // 1) Le bon artiste : un mot significatif en commun au moins.
            let haveArtist = tokens(c.artists.joined(separator: " "))
            guard !wantArtist.isDisjoint(with: haveArtist) else { continue }
            // 2) Le bon titre, une fois retirées les mentions entre parenthèses.
            let haveTitle = norm(stripBrackets(c.title))
            guard !haveTitle.isEmpty,
                  haveTitle == wantTitle || haveTitle.contains(wantTitle) || wantTitle.contains(haveTitle) else { continue }
            // 3) Pas une autre version (live, remix…), sauf si c'est ce qu'on cherche.
            let candFull = norm(c.title)
            if variantWords.contains(where: { containsWord(candFull, $0) && !containsWord(wantTitleFull, $0) }) { continue }
            // 4) Durée proche de celle de Deezer (le master officiel).
            var diff = 0
            if let want = durationSec, want > 0, let have = c.durationSec {
                diff = abs(want - have)
                if diff > durationRejectSec { continue }
            }
            // L'ordre de YouTube Music départage à durée égale.
            if best == nil || diff < best!.diff { best = (c, diff) }
            if diff <= 2 { break }
        }
        return best?.match
    }

    private static func stripBrackets(_ s: String) -> String {
        s.replacingOccurrences(of: "[\\(\\[][^\\)\\]]*[\\)\\]]", with: " ", options: .regularExpression)
         .replacingOccurrences(of: "\\s+-\\s+.*$", with: "", options: .regularExpression)
    }

    static func norm(_ s: String) -> String {
        s.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "fr_FR"))
         .replacingOccurrences(of: "['’`]", with: "", options: .regularExpression)
         .replacingOccurrences(of: "&", with: " and ")
         .replacingOccurrences(of: "[^a-z0-9]+", with: " ", options: .regularExpression)
         .trimmingCharacters(in: .whitespaces)
    }

    private static let artistStopwords: Set<String> = ["the", "and", "et", "feat", "ft", "les", "le", "la", "de", "des", "du", "of"]

    private static func tokens(_ s: String) -> Set<String> {
        let all = norm(s).split(separator: " ").map(String.init)
        let sig = all.filter { !artistStopwords.contains($0) && $0.count > 1 }
        return Set(sig.isEmpty ? all : sig)
    }

    private static func containsWord(_ text: String, _ word: String) -> Bool {
        (" " + text + " ").contains(" " + word + " ")
    }
}
