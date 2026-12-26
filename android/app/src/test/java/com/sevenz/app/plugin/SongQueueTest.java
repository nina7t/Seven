package com.sevenz.app.plugin;

import static org.junit.Assert.*;

import com.sevenz.app.plugin.SongQueue.Song;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

public class SongQueueTest {
    private static Song s(String id, String title) { return new Song(id, title, "Artiste", "", 200); }
    private static SongQueue q(int index, int repeat) {
        return new SongQueue(Arrays.asList(s("aaa", "Un"), s(null, "Déjà vu"), s("ccc", "Trois")), index, repeat);
    }

    @Test public void avanceEtReculeDansLaListe() {
        assertEquals(1, q(0, 0).neighbour(0, 1, true));
        assertEquals(1, q(2, 0).neighbour(2, -1, false));
    }

    @Test public void auBoutRienSaufRepeterTout() {
        assertEquals(-1, q(2, 0).neighbour(2, 1, true));
        assertEquals(-1, q(0, 0).neighbour(0, -1, false));
        assertEquals(0, q(2, SongQueue.REPEAT_ALL).neighbour(2, 1, true));
        assertEquals(2, q(0, SongQueue.REPEAT_ALL).neighbour(0, -1, false));
    }

    // Comme dans l'app : la fin du titre le rejoue, mais le bouton Suivant doit passer.
    @Test public void repeterCeTitreNeBloquePasLeBouton() {
        assertEquals(0, q(0, SongQueue.REPEAT_ONE).neighbour(0, 1, true));
        assertEquals(1, q(0, SongQueue.REPEAT_ONE).neighbour(0, 1, false));
        assertEquals(-1, q(2, SongQueue.REPEAT_ONE).neighbour(2, 1, false));
    }

    // Minuterie « à la fin de ce titre » : arrêt à la fin, mais le bouton Suivant passe.
    @Test public void minuterieArreteALaFinDuTitre() {
        for (int repeat = 0; repeat <= 2; repeat++) {
            SongQueue q = q(0, repeat);
            q.stopAtEnd = true;
            assertEquals(-1, q.neighbour(0, 1, true));
            assertEquals(1, q.neighbour(0, 1, false));
        }
    }

    @Test public void seCaleSurLeTitreEntendu() {
        SongQueue q = q(0, 0);
        assertTrue(q.alignTo("ccc", "autre nom", ""));
        assertEquals(2, q.index());
        // Titre pas encore cherché quand la file a été enregistrée : reconnu à son nom.
        assertTrue(q.alignTo("zzz", "deja VU", "artiste"));
        assertEquals(1, q.index());
        assertFalse(q.alignTo("zzz", "Inconnu", "Artiste"));
        assertEquals(1, q.index());
    }

    // Deux fois le même titre dans la file : ne pas revenir au premier.
    @Test public void doublonGardeLaPlaceCourante() {
        SongQueue q = new SongQueue(Arrays.asList(s("aaa", "Un"), s("bbb", "Deux"), s("aaa", "Un")), 2, 0);
        assertTrue(q.alignTo("aaa", "Un", "Artiste"));
        assertEquals(2, q.index());
    }

    @Test public void titresSansNomNeSeConfondentPas() {
        assertFalse(s("aaa", "").same("bbb", "", "Artiste"));
        assertFalse(s(null, "Un").same(null, "Deux", "Artiste"));
    }

    @Test public void listeVideOuPlaceHorsBornes() {
        SongQueue vide = new SongQueue(Collections.emptyList(), 3, 1);
        assertNull(vide.current());
        assertEquals(-1, vide.neighbour(0, 1, true));
        assertEquals("ccc", q(99, 0).current().id);
        SongQueue q = q(1, 0);
        q.moveTo(-1); q.moveTo(7);
        assertEquals(1, q.index());
    }

    /** Un titre présent deux fois : on se cale sur le prochain, sinon la lecture tournerait en rond. */
    @Test public void alignGoesForwardFirst() {
        SongQueue q = new SongQueue(java.util.Arrays.asList(
            new SongQueue.Song("a", "A", "x", "", 0), new SongQueue.Song("b", "B", "x", "", 0),
            new SongQueue.Song("c", "C", "x", "", 0), new SongQueue.Song("a", "A", "x", "", 0),
            new SongQueue.Song("d", "D", "x", "", 0)), 2, 0);
        org.junit.Assert.assertTrue(q.alignTo("a", "", ""));
        org.junit.Assert.assertEquals(3, q.index());
        org.junit.Assert.assertTrue(q.alignTo("b", "", ""));   // plus loin : rien, donc on reprend du début
        org.junit.Assert.assertEquals(1, q.index());
        org.junit.Assert.assertFalse(q.alignTo("z", "", ""));
    }
}
