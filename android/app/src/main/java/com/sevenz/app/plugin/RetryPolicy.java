package com.sevenz.app.plugin;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Que faire quand un titre ne se lit pas : le réessayer, passer au suivant, ou s'arrêter
 * dessus et prévenir l'app. Un titre TOUCHÉ par l'utilisatrice n'est jamais remplacé par le
 * suivant : c'est l'app qui affiche « Impossible de lire… » et « Réessayer ».
 */
final class RetryPolicy {
    enum Action { RETRY, SKIP, GIVE_UP }

    private final Set<String> retried = ConcurrentHashMap.newKeySet();
    private volatile String picked = null;

    /** Lecture demandée par l'app. Un raté plus ancien ne compte plus : avant, il restait
     *  mémorisé et le titre était sauté dès sa première erreur. */
    void onPlayRequested(String videoId, boolean userPick) {
        retried.remove(videoId);
        picked = userPick ? videoId : null;
    }

    /** Du son sort : le choix est honoré, les règles normales reprennent. */
    void onStarted(String videoId) {
        if (videoId != null && videoId.equals(picked)) picked = null;
    }

    boolean isPicked(String videoId) {
        return videoId != null && videoId.equals(picked);
    }

    Action onError(String videoId) {
        if (retried.add(videoId)) return Action.RETRY;
        // Oubli après abandon : une écoute ultérieure aura droit à sa reprise.
        retried.remove(videoId);
        return isPicked(videoId) ? Action.GIVE_UP : Action.SKIP;
    }
}
