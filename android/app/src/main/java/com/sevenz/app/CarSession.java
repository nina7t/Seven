package com.sevenz.app;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.media.MediaSessionManager.RemoteUserInfo;

import com.sevenz.app.plugin.NativeQueue;
import com.sevenz.app.plugin.SongQueue;

import java.util.Collections;

/**
 * Lien entre la voiture (Android Auto) et la lecture.
 *
 * Android Auto a besoin d'une MediaSession dès la connexion, alors que celle d'AudioService
 * n'existe que pendant l'écoute. Il n'y en a pourtant JAMAIS deux : une seconde session
 * disputerait les boutons du casque et de la voiture en Bluetooth. La voiture prend celle
 * d'AudioService si elle existe ; sinon elle en crée une, inactive (donc invisible pour le
 * Bluetooth et la notification), qu'AudioService reprend à son démarrage.
 *
 * Sans voiture, `session` est null et AudioService se comporte exactement comme avant.
 * Tout se passe sur le fil principal.
 */
public final class CarSession {

    /** Ce que la voiture peut demander en plus des commandes habituelles. */
    private static final long CAR_ACTIONS = PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID
        | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH | PlaybackStateCompat.ACTION_STOP;
    private static final long IDLE_ACTIONS = CAR_ACTIONS | PlaybackStateCompat.ACTION_PLAY
        | PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS;

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static MediaSessionCompat session;   // non null : une voiture est branchée

    private CarSession() {}

    // ── CarService ──

    static MediaSessionCompat.Token attach(Context context) {
        if (session == null) {
            session = AudioService.liveSession();
            if (session != null) {
                AudioService.refreshSession();
            } else {
                session = new MediaSessionCompat(context.getApplicationContext(), "SevenzMedia");
                rest(context, session);
            }
        }
        return session.getSessionToken();
    }

    static void detach() {
        MediaSessionCompat s = session;
        session = null;
        if (s == null) return;
        if (s == AudioService.liveSession()) AudioService.refreshSession();
        else s.release();
    }

    // ── AudioService ──

    /** Session déjà tenue par la voiture, ou null. */
    static MediaSessionCompat held() { return session; }

    /** Fin de l'écoute : vrai si la voiture garde la session, qu'il ne faut alors pas libérer. */
    static boolean keep(Context context, MediaSessionCompat s) {
        if (s != session) return false;
        rest(context, s);
        return true;
    }

    static long actions() { return session == null ? 0 : CAR_ACTIONS; }

    /** La voiture affiche le titre demandé, pas celui qui joue encore pendant la recherche. */
    static boolean announcing() { return session != null && NativeQueue.isLoading(); }

    /** La commande en cours vient-elle de la voiture, et non d'une touche de casque ? */
    static boolean calling(Context context, MediaSessionCompat s) {
        if (session == null || s != session) return false;
        try {
            RemoteUserInfo who = s.getCurrentControllerInfo();
            return CarClients.isCar(context, who.getPackageName(), who.getUid());
        } catch (Exception e) { return false; }
    }

    /** Titre demandé (widget ou voiture), son pas encore trouvé. */
    public static void loading(SongQueue.Song song) {
        main.post(() -> {
            if (session == null || !NativeQueue.isLoading()) return;
            AudioService.sessionChanged();
            session.setMetadata(metadata(song.title, song.artist, song.thumb));
            session.setPlaybackState(new PlaybackStateCompat.Builder().setActions(IDLE_ACTIONS)
                .setState(PlaybackStateCompat.STATE_BUFFERING, 0, 0f).build());
        });
    }

    static void pausedWhileLoading() {
        if (!announcing()) return;
        AudioService.sessionChanged();
        session.setPlaybackState(new PlaybackStateCompat.Builder().setActions(IDLE_ACTIONS)
            .setState(PlaybackStateCompat.STATE_PAUSED, 0, 0f).build());
    }

    /** Le titre demandé ne peut pas être joué, et rien d'autre ne joue. */
    static void failed(Context context) {
        error(context, context.getString(NativeQueue.isOnline(context) ? R.string.car_unavailable : R.string.car_offline));
    }

    private static void error(Context context, String message) {
        if (session == null) return;
        AudioService.sessionChanged();
        session.setPlaybackState(new PlaybackStateCompat.Builder().setActions(IDLE_ACTIONS)
            .setState(PlaybackStateCompat.STATE_ERROR, 0, 0f)
            .setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR, message).build());
    }

    // ── Rien ne joue ──

    private static void rest(Context context, MediaSessionCompat s) {
        final Context app = context.getApplicationContext();
        s.setActive(false);
        PlayerWidget.Last last = PlayerWidget.last(app);
        s.setMetadata(last == null ? null : metadata(last.title, last.artist, last.thumb));
        // Jamais « en lecture » à la connexion : la musique ne part que sur demande.
        s.setPlaybackState(new PlaybackStateCompat.Builder().setActions(IDLE_ACTIONS)
            .setState(last == null ? PlaybackStateCompat.STATE_NONE : PlaybackStateCompat.STATE_PAUSED,
                last == null ? 0 : last.positionMs, 0f).build());
        s.setCallback(new MediaSessionCompat.Callback() {
            // Une touche de casque arrivée ici n'a jamais relancé SEVENZ : cela reste ainsi.
            private void resume(int step) {
                if (calling(app, s) && !NativeQueue.resumeLast(app, step)) error(app, app.getString(R.string.car_nothing));
            }
            @Override public void onPlay() { resume(0); }
            @Override public void onSkipToNext() { resume(1); }
            @Override public void onSkipToPrevious() { resume(-1); }
            @Override public void onPlayFromMediaId(String id, Bundle extras) { playItem(app, s, id); }
            @Override public void onPlayFromSearch(String query, Bundle extras) { playSearch(app, s, query, extras); }
        }, main);
    }

    private static MediaMetadataCompat metadata(String title, String artist, String thumb) {
        MediaMetadataCompat.Builder b = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist);
        android.net.Uri art = ArtProvider.uriOf(thumb);
        if (art != null) b.putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ART_URI, art.toString());
        return b.build();
    }

    // ── Demandes de la voiture ──

    static void playItem(Context context, MediaSessionCompat s, String itemId) {
        if (!calling(context, s)) return;
        CarService.withLibrary(context, library -> {
            SongQueue q = library == null ? null : library.find(itemId);
            if (q != null) NativeQueue.playPicked(context, q);
            else if (!AudioService.isLastPlaying()) error(context, context.getString(R.string.car_unavailable));
        });
    }

    static void playSearch(Context context, MediaSessionCompat s, String query, Bundle extras) {
        if (!calling(context, s)) return;
        if (query == null || query.trim().isEmpty()) {
            // « Mets de la musique » : la dernière écoute, sinon les titres likés.
            if (AudioService.hasPlayer()) { AudioService.resumeNow(); return; }
            if (NativeQueue.resumeLast(context, 0)) return;
        }
        CarService.withLibrary(context, library -> {
            SongLibrary.Section found = library == null ? null : query == null || query.trim().isEmpty()
                ? library.section(SongLibrary.LIKED) : library.search(query);
            if (found != null && !found.songs.isEmpty()) { NativeQueue.playPicked(context, found.queueFrom(0)); return; }
            // Titre et artiste reconnus, mais hors de la bibliothèque : cherché en ligne comme
            // le ferait l'app pour un titre dont elle n'a pas encore la vidéo.
            String title = extras == null ? null : extras.getString(MediaStore.EXTRA_MEDIA_TITLE);
            String artist = extras == null ? null : extras.getString(MediaStore.EXTRA_MEDIA_ARTIST);
            if (title != null && !title.isEmpty() && artist != null && !artist.isEmpty()) {
                NativeQueue.playPicked(context, new SongQueue(
                    Collections.singletonList(new SongQueue.Song(null, title, artist, "", 0)), 0, 0));
            } else if (!AudioService.isLastPlaying()) {
                error(context, context.getString(R.string.car_not_found));
            }
        });
    }
}
