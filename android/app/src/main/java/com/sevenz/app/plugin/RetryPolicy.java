package com.sevenz.app.plugin;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Que faire quand un titre ne se lit pas : le réessayer, passer au suivant, ou s'arrêter
 * dessus et prévenir l'app. Un titre TOUCHÉ par l'utilisatrice n'est jamais remplacé par le
 * suivant : c'est l'app qui affiche « Impossible de lire… » et « Réessayer ».
 */
final class RetryPolicy {
    enum Action { RETRY, SKIP, GIVE_UP }

    // Titre -> endroit (ms) de son dernier raté.
    private final Map<String, Long> retried = new ConcurrentHashMap<>();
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

    boolean waitsForPick() { return picked != null; }

    boolean isPicked(String videoId) {
        return videoId != null && videoId.equals(picked);
    }

    Action onError(String videoId) { return onError(videoId, 0); }

    /** Le titre a bien avancé depuis son dernier raté : c'est une nouvelle panne, pas la même. */
    Action onError(String videoId, long positionMs) {
        Long before = retried.get(videoId);
        if (before == null || positionMs > before + 30_000) {
            retried.put(videoId, positionMs);
            return Action.RETRY;
        }
        // Oubli après abandon : une écoute ultérieure aura droit à sa reprise.
        retried.remove(videoId);
        return isPicked(videoId) ? Action.GIVE_UP : Action.SKIP;
    }
}
