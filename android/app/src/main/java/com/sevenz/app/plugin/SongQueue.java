package com.sevenz.app.plugin;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Une liste de titres et la place où l'on en est. Logique pure, sans Android : c'est elle
 * qui décide du titre suivant ou précédent quand le téléphone enchaîne sans la page web.
 */
public final class SongQueue {

    public static final class Song {
        /** Vidéo YouTube, ou null tant que le titre n'a pas été cherché. */
        public volatile String id;
        public final String title, artist, thumb;
        public final int seconds;

        public Song(String id, String title, String artist, String thumb, int seconds) {
            this.id = id == null || id.isEmpty() ? null : id;
            this.title = title == null ? "" : title;
            this.artist = artist == null ? "" : artist;
            this.thumb = thumb == null ? "" : thumb;
            this.seconds = Math.max(0, seconds);
        }

        /** Même titre, même si un seul des deux a déjà trouvé sa vidéo. */
        public boolean same(String otherId, String otherTitle, String otherArtist) {
            if (id != null && id.equals(otherId)) return true;
            String t = norm(title);
            return !t.isEmpty() && t.equals(norm(otherTitle)) && norm(artist).equals(norm(otherArtist));
        }
    }

    public static final int REPEAT_ALL = 1, REPEAT_ONE = 2;

    public final List<Song> songs;
    public final int repeat;
    private int index;
    /** Minuterie « à la fin de ce titre » : on s'arrête quand un titre se termine. */
    public volatile boolean stopAtEnd;
    /** D'où vient la file, pour l'affichage de la page (vide : la file de la page elle-même). */
    public String sourceKind = "", sourceName = "", sourceRef = "";

    public SongQueue(List<Song> songs, int index, int repeat) {
        this.songs = new ArrayList<>(songs);
        this.repeat = repeat;
        this.index = Math.max(0, Math.min(index, this.songs.size() - 1));
    }

    public synchronized int index() { return index; }
    public synchronized Song current() { return songs.isEmpty() ? null : songs.get(index); }
    public synchronized void moveTo(int i) { if (i >= 0 && i < songs.size()) index = i; }

    /**
     * Place du titre voisin, ou -1 au bout de la liste. `natural` : fin du titre, et non un
     * appui sur le bouton — seule la fin naturelle respecte « répéter ce titre ».
     */
    public synchronized int neighbour(int from, int step, boolean natural) {
        if (songs.isEmpty()) return -1;
        if (natural && stopAtEnd) return -1;
        if (natural && repeat == REPEAT_ONE) return from;
        int i = from + step;
        if (i >= 0 && i < songs.size()) return i;
        return repeat == REPEAT_ALL ? (i < 0 ? songs.size() - 1 : 0) : -1;
    }

    /** Se cale sur le titre entendu. Sans effet s'il n'est pas dans la liste. */
    public synchronized boolean alignTo(String id, String title, String artist) {
        if (!songs.isEmpty() && songs.get(index).same(id, title, artist)) return true;
        // Vers l'avant d'abord : un titre présent deux fois ferait revenir en arrière.
        for (int n = 1; n < songs.size(); n++) {
            int i = (index + n) % songs.size();
            if (songs.get(i).same(id, title, artist)) { index = i; return true; }
        }
        return false;
    }

    public static String norm(String s) {
        if (s == null) return "";
        return Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}+", "")
            .toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }
}
