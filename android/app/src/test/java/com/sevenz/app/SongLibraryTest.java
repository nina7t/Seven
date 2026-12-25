package com.sevenz.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.sevenz.app.plugin.SongQueue;
import com.sevenz.app.plugin.SongQueue.Song;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class SongLibraryTest {

    private static Song song(String title, String artist) { return new Song(null, title, artist, "", 0); }

    private static final Song A = song("Été", "Alma"), B = song("Nuit | blanche", "Bora"),
        C = song("La nuit", "Alma"), D = song("Bora", "Céleste");

    private static SongLibrary library(Song... liked) {
        return new SongLibrary(Arrays.asList(
            new SongLibrary.Section(SongLibrary.LIKED, "Titres likés", Arrays.asList(liked)),
            new SongLibrary.Section(SongLibrary.OFFLINE, "Téléchargements", new ArrayList<>()),
            new SongLibrary.Section(SongLibrary.PLAYLIST + "a|b", "Route de nuit", Arrays.asList(C, D))));
    }

    private static List<String> titles(SongLibrary.Section s) {
        List<String> out = new ArrayList<>();
        for (Song t : s.songs) out.add(t.title);
        return out;
    }

    @Test public void unTitreAfficheSeRetrouveAvecSaListe() {
        SongLibrary l = library(A, B, C);
        SongQueue q = l.find(l.section(SongLibrary.LIKED).itemId(1));
        assertEquals(1, q.index());
        assertEquals(3, q.songs.size());
        assertEquals("liked", q.sourceKind);
    }

    @Test public void listeModifieeDepuisLAffichage() {
        String id = library(A, B, C).section(SongLibrary.LIKED).itemId(1);
        assertEquals(2, library(D, A, B).find(id).index());
        assertNull(library(A, C).find(id));
    }

    @Test public void identifiantDePlaylistQuelconque() {
        SongLibrary l = library(A);
        SongQueue q = l.find(l.playlists().get(0).itemId(1));
        assertEquals("Bora", q.current().title);
        assertEquals("a|b", q.sourceRef);
        assertEquals("playlist", q.sourceKind);
    }

    @Test public void identifiantsAbimes() {
        SongLibrary l = library(A);
        for (String id : new String[]{ null, "", "|", "||", "liked", "liked|0", "liked|x|0", "inconnu|0|0", "liked|99|zz" }) assertNull(id, l.find(id));
    }

    @Test public void rechercheSansAccentsNiMotsVides() {
        SongLibrary l = library(A, B, C);
        assertEquals(Arrays.asList("Été"), titles(l.search("mets ete de alma")));
        assertEquals("Titres likés", l.search("mes titres likes").name);
        assertEquals("Route de nuit", l.search("lance ma playlist route de nuit").name);
        assertTrue(l.search("introuvable").songs.isEmpty());
        assertTrue(l.search("").songs.isEmpty());
        assertTrue(l.search(null).songs.isEmpty());
    }

    @Test public void titreExactAvantArtiste() {
        assertEquals(Arrays.asList("Bora", "Nuit | blanche"), titles(library(A, B, C).search("bora")));
        assertEquals(Arrays.asList("Été", "La nuit"), titles(library(A, B, C).search("alma")));
    }

    @Test public void unResultatDeRechercheSeRejoue() {
        SongLibrary l = library(A, B, C);
        SongQueue q = l.find(l.search("alma").itemId(1));
        assertEquals("La nuit", q.current().title);
        assertEquals("search", q.sourceKind);
    }
}
