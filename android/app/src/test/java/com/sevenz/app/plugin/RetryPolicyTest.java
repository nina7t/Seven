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
}
