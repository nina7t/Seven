package com.sevenz.app;

import com.sevenz.app.plugin.SongQueue;
import com.sevenz.app.plugin.SongQueue.Song;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Titres likés, playlists, récents et téléchargements, tels que la page web les a résumés.
 * Logique pure, sans Android : retrouver un titre d'après son identifiant, et chercher.
 */
final class SongLibrary {

    static final String LIKED = "liked", RECENT = "recent", OFFLINE = "offline", PLAYLIST = "pl:";
    private static final String SEARCH = "search:";

    static final class Section {
        final String id, name;
        final List<Song> songs;
        Section(String id, String name, List<Song> songs) { this.id = id; this.name = name; this.songs = songs; }

        /** Garde la place ET le titre : la liste a pu changer entre l'affichage et l'appui. */
        String itemId(int i) { return id + "|" + i + "|" + keyOf(songs.get(i)); }

        SongQueue queueFrom(int i) {
            SongQueue q = new SongQueue(songs, i, 0);
            boolean playlist = id.startsWith(PLAYLIST);
            q.sourceKind = playlist ? "playlist" : id.equals(LIKED) ? "liked" : id.startsWith(SEARCH) ? "search" : "queue";
            q.sourceName = name;
            q.sourceRef = playlist ? id.substring(PLAYLIST.length()) : "";
            return q;
        }
    }

    final List<Section> sections;
    SongLibrary(List<Section> sections) { this.sections = sections; }

    Section section(String id) {
        for (Section s : sections) if (s.id.equals(id)) return s;
        return null;
    }

    List<Section> playlists() {
        List<Section> out = new ArrayList<>();
        for (Section s : sections) if (s.id.startsWith(PLAYLIST)) out.add(s);
        return out;
    }

    private static String keyOf(Song s) {
        return Integer.toHexString((SongQueue.norm(s.title) + "/" + SongQueue.norm(s.artist)).hashCode());
    }

    /** File prête à jouer pour un titre affiché, ou null s'il n'est plus dans sa liste. */
    SongQueue find(String itemId) {
        if (itemId == null) return null;
        int b = itemId.lastIndexOf('|'), a = b <= 0 ? -1 : itemId.lastIndexOf('|', b - 1);
        if (a < 0) return null;
        String id = itemId.substring(0, a), key = itemId.substring(b + 1);
        Section s = id.startsWith(SEARCH) ? search(id.substring(SEARCH.length())) : section(id);
        if (s == null) return null;
        try {
            int i = Integer.parseInt(itemId.substring(a + 1, b));
            if (i >= 0 && i < s.songs.size() && key.equals(keyOf(s.songs.get(i)))) return s.queueFrom(i);
        } catch (NumberFormatException e) { return null; }
        for (int i = 0; i < s.songs.size(); i++) if (key.equals(keyOf(s.songs.get(i)))) return s.queueFrom(i);
        return null;
    }

    // Mots de la demande qui ne disent rien du titre cherché (« mets ma playlist… »).
    private static final Set<String> FILLER = new HashSet<>(Arrays.asList(
        "joue", "mets", "lance", "ecoute", "ecouter", "de", "du", "des", "la", "le", "les", "l", "d", "par",
        "ma", "mes", "mon", "playlist", "chanson", "chansons", "titre", "titres", "musique", "sur", "sevenz", "play", "my", "by", "the"));

    private static List<String> words(String s) {
        List<String> all = new ArrayList<>(Arrays.asList(SongQueue.norm(s).split(" ")));
        all.remove("");
        List<String> useful = new ArrayList<>(all);
        useful.removeAll(FILLER);
        return useful.isEmpty() ? all : useful;
    }

    private static boolean hasAll(String haystack, List<String> words) {
        List<String> in = Arrays.asList(SongQueue.norm(haystack).split(" "));
        return in.containsAll(words);
    }

    /**
     * Une liste dont le nom contient la demande, sinon les titres dont le titre et l'artiste
     * la contiennent, titres exacts d'abord. Jamais null ; vide si rien ne correspond.
     */
    Section search(String query) {
        List<String> words = words(query);
        String id = SEARCH + (query == null ? "" : query);
        if (words.isEmpty()) return new Section(id, "", new ArrayList<>());
        String wanted = String.join(" ", words);
        for (Section s : sections) {
            if (!s.songs.isEmpty() && String.join(" ", words(s.name)).equals(wanted)) return new Section(s.id, s.name, s.songs);
        }
        List<Song> exact = new ArrayList<>(), byArtist = new ArrayList<>(), other = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Section s : sections) for (Song t : s.songs) {
            if (!hasAll(t.title + " " + t.artist, words) || !seen.add(keyOf(t))) continue;
            (String.join(" ", words(t.title)).equals(wanted) ? exact : hasAll(t.artist, words) ? byArtist : other).add(t);
        }
        exact.addAll(byArtist);
        exact.addAll(other);
        if (exact.isEmpty()) {
            for (Section s : sections) if (!s.songs.isEmpty() && hasAll(s.name, words)) return new Section(s.id, s.name, s.songs);
        }
        return new Section(id, query.trim(), exact);
    }
}
