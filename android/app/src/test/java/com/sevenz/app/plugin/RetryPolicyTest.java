package com.sevenz.app.plugin;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

import org.junit.Test;

public class RetryPolicyTest {
    private final RetryPolicy p = new RetryPolicy();

    @Test public void titreTouche_jamaisRemplaceParLeSuivant() {
        p.onPlayRequested("a", true);
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a"));
        assertEquals(RetryPolicy.Action.GIVE_UP, p.onError("a"));
    }

    @Test public void ancienRate_neFaitPlusSauterLeTitre() {
        p.onPlayRequested("a", true);
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a"));   // la reprise marche
        p.onStarted("a");
        p.onPlayRequested("b", true);
        p.onPlayRequested("a", true);                              // retouché plus tard
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a"));
    }

    @Test public void enchainementAutomatique_passeAuSuivant() {
        p.onPlayRequested("a", false);
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a"));
        assertEquals(RetryPolicy.Action.SKIP, p.onError("a"));
    }

    @Test public void unFoisParti_leChoixNeBloquePlusLaSuite() {
        p.onPlayRequested("a", true);
        p.onStarted("a");
        assertFalse(p.isPicked("a"));
        p.onError("a");
        assertEquals(RetryPolicy.Action.SKIP, p.onError("a"));
    }

    /** Titre touché, pas encore entendu : on n'attend pas dix minutes le retour du réseau. */
    @Test public void waitsForPickUntilSound() {
        RetryPolicy p = new RetryPolicy();
        p.onPlayRequested("a", true);
        org.junit.Assert.assertTrue(p.waitsForPick());
        p.onStarted("a");
        org.junit.Assert.assertFalse(p.waitsForPick());
        p.onPlayRequested("b", false);
        org.junit.Assert.assertFalse(p.waitsForPick());
    }

    /** Deuxième coupure de réseau plus loin dans le même titre : il a droit à sa reprise. */
    @Test public void newTroubleLaterInTheSongIsRetried() {
        RetryPolicy p = new RetryPolicy();
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a", 20_000));
        assertEquals(RetryPolicy.Action.RETRY, p.onError("a", 90_000));
        assertEquals(RetryPolicy.Action.SKIP, p.onError("a", 91_000));
    }
}
