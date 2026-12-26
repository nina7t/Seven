package com.sevenz.app.plugin;

import android.content.Context;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.sevenz.app.AudioService;
import com.sevenz.app.CarSession;
import com.sevenz.app.OfflineStore;
import com.sevenz.app.PlayerWidget;
import com.sevenz.app.plugin.SongQueue.Song;
import com.sevenz.app.resolver.NewPipeResolver;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Lecture menée par le téléphone, sans la page web : widget quand l'app est fermée ou
 * endormie, écran de la voiture.
 *
 * D'ordinaire c'est la page web qui choisit le titre suivant, et rien ici ne s'exécute :
 * `active` est faux et tous les crochets posés dans AudioPlayerPlugin rendent la main
 * aussitôt. Il ne passe à vrai que par start(), donc après un geste sur le widget ou dans
 * la voiture. Dès que la page relance une lecture (playVideo), elle reprend la main.
 */
public final class NativeQueue {

    private static final String TAG = "NativeQueue";
    private static final String FILE = "queue.json";
    private static final int MAX_FAILURES = 3;
    private static final String ACTION_LOAD_NEXT = "com.sevenz.app.LOAD_NEXT";
    private static final Handler main = new Handler(Looper.getMainLooper());

    private static SongQueue queue;
    private static volatile boolean active = false;
    /** Demande en cours de préparation (valeur de playGen), 0 sinon. */
    private static volatile long loadingGen = 0;
    private static int failures = 0;
    /** File menée par le téléphone avant un choix dans la voiture : reprise si ce choix échoue. */
    private static SongQueue before;

    private NativeQueue() {}

    public static boolean isActive() { return active; }
    public static boolean isLoading() { return active && loadingGen != 0 && loadingGen == AudioPlayerPlugin.playGen.get(); }

    // ── Entrées : widget et voiture ──

    /** Joue `q` à partir de sa place courante ; injouable, on essaie le titre suivant. */
    private static void start(Context context, SongQueue q, long startAtMs, int step) {
        if (q == null || q.current() == null) return;
        synchronized (NativeQueue.class) {
            before = step == 0 && active ? queue : null;
            queue = q; active = true; failures = 0;
        }
        play(context.getApplicationContext(), startAtMs, step, false, false);
    }

    /** Titre choisi sur l'écran de la voiture : injouable, on le dit, sans en jouer un autre. */
    public static void playPicked(Context context, SongQueue q) { start(context, q, 0, 0); }

    /**
     * Reprend la dernière écoute alors que plus rien n'est chargé (app fermée, téléphone
     * redémarré). `step` : -1, 0 ou 1. Faux s'il n'y a rien à reprendre.
     */
    public static boolean resumeLast(Context context, int step) {
        PlayerWidget.Last last = PlayerWidget.last(context);
        SongQueue q = load(context);
        if (last != null && (q == null || !q.alignTo(last.id, last.title, last.artist))) {
            // File inconnue : au moins le dernier titre, seul.
            List<Song> one = new ArrayList<>();
            one.add(new Song(last.id, last.title, last.artist, last.thumb, 0));
            q = new SongQueue(one, 0, 0);
        }
        if (q == null || q.current() == null) return false;
        q.stopAtEnd = false;   // minuterie d'une écoute déjà finie
        int i = step == 0 ? -1 : q.neighbour(q.index(), step, false);
        if (i >= 0) q.moveTo(i);
        start(context, q, i < 0 && last != null && step == 0 ? last.positionMs : 0, 1);
        return true;
    }

    /**
     * Suivant / précédent demandé par le widget ou la voiture. La page web garde la main
     * si elle répond ; endormie par Android ou absente, le téléphone prend le relais avec
     * la dernière file qu'elle a envoyée. On ne lui envoie l'ordre qu'APRÈS sa réponse :
     * reçu à son réveil, il ferait avancer la file une seconde fois.
     */
    public static void skip(Context context, int step) {
        final Context app = context.getApplicationContext();
        keepAwake(app);
        if (active) { move(app, step, false); return; }
        AudioPlayerPlugin.askPage(awake -> {
            if (awake) {
                if (step > 0) AudioPlayerPlugin.notifyNextTrack(app);
                else AudioPlayerPlugin.notifyPreviousTrack(app);
            } else if (active) {
                // Appuis rapprochés : le premier a déjà pris le relais, celui-ci continue après lui.
                move(app, step, false);
            } else {
                takeOver(app, step, false);
            }
        });
    }

    // En pause, rien ne retient le téléphone de se rendormir pendant la recherche du titre :
    // la musique ne serait partie qu'au réveil suivant. Se relâche seul.
    private static android.os.PowerManager.WakeLock awake;
    private static synchronized void keepAwake(Context app) {
        if (awake == null) {
            android.os.PowerManager pm = (android.os.PowerManager) app.getSystemService(Context.POWER_SERVICE);
            awake = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "sevenz:suivant");
            awake.setReferenceCounted(false);
        }
        awake.acquire(20_000);
    }

    /** `natural` : fin d'un titre, et non un appui. Faux si rien n'a pu être pris en charge. */
    private static boolean takeOver(Context app, int step, boolean natural) {
        SongQueue q = load(app);
        PlayerWidget.Last now = PlayerWidget.last(app);
        if (q == null || now == null || !q.alignTo(now.id, now.title, now.artist)) {
            // Pas de file connue pour ce titre : la suite déjà prête, sinon rien.
            return step > 0 && AudioPlayerPlugin.advanceNatively(app);
        }
        if (natural && q.stopAtEnd) return false;   // minuterie « à la fin de ce titre » : la page la range à son réveil
        synchronized (NativeQueue.class) { queue = q; active = true; failures = 0; }
        move(app, step, natural);
        return true;
    }

    /**
     * Fin d'un titre alors que les quelques titres confiés d'avance sont épuisés. La page
     * continue si elle répond ; écran éteint elle dort, et la musique s'arrêtait là, au bout
     * d'environ six titres. Le téléphone poursuit alors avec la file entière.
     */
    static void continueAfter(Context context) {
        final Context app = context.getApplicationContext();
        final long gen = AudioPlayerPlugin.playGen.get();
        AudioPlayerPlugin.askPage(awake -> {
            if (gen != AudioPlayerPlugin.playGen.get()) return;   // autre titre demandé entre-temps
            if (awake || !takeOver(app, 1, true)) AudioPlayerPlugin.notifyPageTrackEnded();
        });
    }

    /** Titre illisible, plus rien de prêt après lui : la page si elle répond, sinon la file entière. */
    static void continueAfterError(Context context, String videoId, String error) {
        final Context app = context.getApplicationContext();
        final long gen = AudioPlayerPlugin.playGen.get();
        AudioPlayerPlugin.askPage(awake -> {
            if (gen != AudioPlayerPlugin.playGen.get()) return;
            if (awake || !takeOver(app, 1, false)) AudioPlayerPlugin.notifyPlaybackError(videoId, error, false, false);
        });
    }

    /** Arrêt demandé : un titre encore en recherche ne doit pas démarrer ensuite. */
    public static void cancel() {
        if (!isLoading()) return;
        AudioPlayerPlugin.playGen.incrementAndGet();
        release();
    }

    // ── Crochets d'AudioPlayerPlugin : rendent faux (et ne font rien) hors de ce mode ──

    /** La page web relance une lecture : elle redevient seule maîtresse de la file. */
    static void release() {
        synchronized (NativeQueue.class) { active = false; loadingGen = 0; }
    }

    static boolean onSkip(Context context, int step) {
        if (!active || context == null) return false;
        move(context.getApplicationContext(), step, false);
        return true;
    }

    static boolean onTrackEnded(Context context) {
        if (!active || context == null) return false;
        // L'ancien titre se termine pendant qu'on prépare celui qui vient d'être demandé :
        // avancer ici sauterait ce dernier.
        if (isLoading()) return true;
        move(context.getApplicationContext(), 1, true);
        return true;
    }

    /** Le service approche de la fin du titre (fondu activé) : lui donner la suite. */
    static boolean onRequestNext(Context context) {
        if (!active || context == null) return false;
        final Context app = context.getApplicationContext();
        final long gen = AudioPlayerPlugin.playGen.get();
        final Song next = peekNext();
        if (next == null) return true;
        new Thread(() -> {
            String url = resolve(app, next);
            if (url != null && active && gen == AudioPlayerPlugin.playGen.get()) {
                AudioPlayerPlugin.sendSong(app, ACTION_LOAD_NEXT, next, url, 0, 0);
            }
        }).start();
        return true;
    }

    /** Le fondu a fait passer le service au titre préparé par onRequestNext. */
    static boolean onPromoted(Context context, String videoId) {
        if (!active || context == null) return false;
        synchronized (NativeQueue.class) {
            int i = queue.neighbour(queue.index(), 1, true);
            if (i >= 0 && queue.songs.get(i).same(videoId, "", "")) queue.moveTo(i);
            else queue.alignTo(videoId, "", "");
        }
        onStarted(context.getApplicationContext());
        return true;
    }

    static void onSound() { failures = 0; }

    /** 2e erreur du même titre pendant la lecture : passer au suivant. */
    static boolean onUnplayable(Context context) {
        if (!active || context == null) return false;
        nextAfterFailure(context.getApplicationContext(), 1, true, false);
        return true;
    }

    /** 1re erreur : une nouvelle extraction du même titre. */
    static boolean retryCurrent(Context context, long positionMs) {
        if (!active || context == null) return false;
        play(context.getApplicationContext(), positionMs, 1, true, true);
        return true;
    }

    // ── Moteur ──

    private static Song peekNext() {
        synchronized (NativeQueue.class) {
            int i = queue.neighbour(queue.index(), 1, true);
            return i < 0 ? null : queue.songs.get(i);
        }
    }

    private static void move(Context app, int step, boolean natural) {
        // Appui sur « suivant » alors que la musique attendait déjà le réseau : elle continue d'attendre.
        final boolean patient = natural || AudioPlayerPlugin.isSearchingNext() || AudioService.isWaiting();
        final int i;
        synchronized (NativeQueue.class) {
            i = queue.neighbour(queue.index(), step, natural);
            if (i >= 0) queue.moveTo(i);
            failures = 0;
        }
        // « Précédent » sur le premier titre : on le reprend au début, le bouton répond toujours.
        if (i < 0 && step > 0) endOfQueue(app, natural);
        else play(app, 0, step, false, patient);
    }

    /** `patient` : personne n'attend devant l'écran ; réseau coupé, on attend son retour. */
    private static void play(Context app, long startAtMs, int step, boolean retry, boolean patient) {
        final Song song;
        synchronized (NativeQueue.class) { song = queue.current(); }
        if (song == null) return;
        final long gen = AudioPlayerPlugin.playGen.incrementAndGet();
        final long askedAt = android.os.SystemClock.elapsedRealtime();
        loadingGen = gen;
        CarSession.loading(song);
        if (AudioService.hasPlayer()) {
            // Un titre joue encore : un fondu déjà armé aboutirait pendant la recherche.
            AudioPlayerPlugin.sendAction(app, "com.sevenz.app.ABORT_CROSSFADE");
            // Recherche longue : le widget annonce le titre demandé, sinon l'appui semble perdu.
            main.postDelayed(() -> {
                if (loadingGen == gen && isLoading()) PlayerWidget.loading(app, song.title, song.artist);
            }, 400);
        } else {
            restoreCrossfade(app);
            // À faire tout de suite : Android n'autorise le service à passer au premier plan
            // que quelques secondes après le geste, et la recherche peut en prendre autant.
            Intent loading = AudioPlayerPlugin.songIntent(app, AudioService.ACTION_LOADING, song);
            try {
                ContextCompat.startForegroundService(app, loading);
            } catch (Exception e) {
                Log.e(TAG, "Android refuse de démarrer la lecture en arrière-plan", e);
                release();
                PlayerWidget.failed(app);
                return;
            }
        }
        new Thread(() -> {
            String url = resolve(app, song);
            boolean down = false;   // le réseau ne répond pas, même si le téléphone se dit connecté
            while (url == null && patient) {
                if (downloadedAhead() && !AudioPlayerPlugin.networkAnswers(app)) { down = true; break; }
                if (!AudioPlayerPlugin.networkCameBack(app, gen)) { down = !AudioPlayerPlugin.networkAnswers(app); break; }
                url = resolve(app, song);
            }
            if (gen != AudioPlayerPlugin.playGen.get() || !active) return;   // autre demande entre-temps
            if (url == null) {
                Log.w(TAG, "Titre injouable : " + song.id);
                nextAfterFailure(app, step, patient, down);
                return;
            }
            final String found = url;
            // Sur le fil principal : la page apprend le titre AVANT de savoir s'il joue (pause demandée
            // pendant la recherche), jamais dans l'autre sens.
            main.post(() -> {
                if (gen != AudioPlayerPlugin.playGen.get() || !active) return;
                loadingGen = 0;
                if (!retry) AudioPlayerPlugin.retryAllowed(song.id);   // sinon un titre abîmé reviendrait sans fin
                if (song.seconds > 0) AudioService.setExpectedDuration(song.id, song.seconds);
                if (!AudioPlayerPlugin.sendSong(app, AudioPlayerPlugin.ACTION_PLAY, song, found, startAtMs, askedAt)) {
                    release();
                    PlayerWidget.failed(app);
                    return;
                }
                onStarted(app);
            });
            // La suite est préparée d'avance : « suivant » répond alors en une demi-seconde.
            Song next = peekNext();
            if (next != null && next != song) resolve(app, next);
        }).start();
    }

    /** Un titre téléchargé plus loin dans la file : sans réseau, on y va plutôt que d'attendre. */
    private static boolean downloadedAhead() {
        synchronized (NativeQueue.class) {
            if (queue == null) return false;
            for (int i = queue.index() + 1; i < queue.songs.size(); i++) {
                if (OfflineStore.localUri(queue.songs.get(i).id) != null) return true;
            }
            return false;
        }
    }

    private static void onStarted(Context app) {
        AudioPlayerPlugin.clearUpcoming();   // la file préparée par la page ne vaut plus
        AudioPlayerPlugin.publishNativeQueue(true);
        save(app);
    }

    private static void nextAfterFailure(Context app, int step, boolean patient, boolean down) {
        boolean online = !down && isOnline(app);
        int found = -1;
        synchronized (NativeQueue.class) {
            failures++;
            int i = queue.index();
            // Avec du réseau, trois essais. Sans réseau, seul un titre téléchargé peut jouer :
            // on va droit au prochain.
            for (int n = 0; step != 0 && n < queue.songs.size(); n++) {
                i = queue.neighbour(i, step, false);
                if (i < 0) break;
                if (online ? failures < MAX_FAILURES : OfflineStore.localUri(queue.songs.get(i).id) != null) { found = i; break; }
                if (online) break;
            }
            if (found >= 0) queue.moveTo(found);
        }
        if (found >= 0) { play(app, 0, step, false, patient); return; }
        if (AudioService.hasPlayer() && (step != 0 || before != null)) {
            // Le titre d'avant est encore chargé : on y revient, sa file reste utilisable.
            loadingGen = 0;
            PlayerWidget.Last heard = PlayerWidget.last(app);
            synchronized (NativeQueue.class) {
                if (step == 0) queue = before;
                if (heard != null) queue.alignTo(heard.id, heard.title, heard.artist);
            }
        } else {
            release();   // rien ne joue, ou la page menait avant ce choix : elle continue
        }
        AudioPlayerPlugin.sendAction(app, AudioService.ACTION_LOAD_FAILED);
    }

    private static void endOfQueue(Context app, boolean natural) {
        // La page web sait prolonger l'écoute (radio de l'artiste) : elle prend la suite si
        // elle est là. Sinon la lecture s'arrête à la fin du dernier titre ; un appui sur
        // « suivant » le laisse continuer, au lieu de couper la musique.
        AudioPlayerPlugin.askPage(awake -> {
            if (!awake && !natural) return;
            // Page endormie : elle affichera ce dernier titre, arrêté, et « lecture » le relancera.
            if (!awake) AudioPlayerPlugin.publishNativeQueue(false);
            release();
            if (awake) AudioPlayerPlugin.notifyPageTrackEnded();
            else if (!AudioPlayerPlugin.hasPage()) AudioPlayerPlugin.sendAction(app, AudioPlayerPlugin.ACTION_STOP);
        });
    }

    /** Adresse du son : fichier téléchargé, cache, extraction, sinon recherche d'une autre vidéo. */
    private static String resolve(Context app, Song song) {
        String fresh = AudioPlayerPlugin.getFreshUrl(song.id);
        if (fresh != null) return fresh;
        if (!isOnline(app)) return null;
        if (song.id != null) {
            try {
                List<String> urls = AudioPlayerPlugin.extractAudioUrls(song.id);
                if (!urls.isEmpty()) return urls.get(0);
            } catch (Exception e) {
                Log.w(TAG, "Extraction échouée pour " + song.id, e);
            }
        }
        if (song.title.isEmpty() || song.artist.isEmpty()) return null;
        try {
            long deadline = System.currentTimeMillis() + 8000;
            List<NewPipeResolver.ResolvedTrack> ranked =
                new NewPipeResolver(song.artist, song.title, song.seconds > 0 ? song.seconds : null).resolveRanked();
            for (int i = 0; i < Math.min(3, ranked.size()); i++) {
                String id = ranked.get(i).videoId;
                if (id == null || id.equals(song.id)) continue;
                if (i > 0 && System.currentTimeMillis() > deadline) break;
                try {
                    List<String> urls = AudioPlayerPlugin.extractAudioUrls(id);
                    if (!urls.isEmpty()) { song.id = id; return urls.get(0); }
                } catch (Exception e) {
                    Log.w(TAG, "Candidat inextractible : " + id, e);
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Recherche échouée pour « " + song.title + " »", e);
        }
        return null;
    }

    public static boolean isOnline(Context app) {
        try {
            ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            return cm == null || cm.getActiveNetwork() != null;
        } catch (Exception e) { return true; }
    }

    // ── Ce qui survit à la fermeture de l'app ──

    /** File envoyée par la page web, dans l'ordre où elle sera jouée. */
    static void saveFromPage(Context context, JSONObject o) {
        if (active) return;   // la file du téléphone fait foi
        write(context.getApplicationContext(), o.toString());
    }

    private static void save(Context app) {
        JSONObject o = toJson();
        if (o != null) write(app, o.toString());
    }

    private static final java.util.concurrent.ThreadPoolExecutor io = new java.util.concurrent.ThreadPoolExecutor(
        1, 1, 10, java.util.concurrent.TimeUnit.SECONDS, new java.util.concurrent.LinkedBlockingQueue<>());
    static { io.allowCoreThreadTimeOut(true); }

    /** Changement de compte : la file de la personne précédente ne doit plus pouvoir repartir. */
    public static void forget(Context context) {
        final File f = new File(context.getFilesDir(), FILE);
        release();   // la file en mémoire ne sert plus : tout passe par `active`
        AudioPlayerPlugin.clearUpcoming();
        io.execute(f::delete);   // après les écritures déjà demandées
    }

    private static void write(Context app, String json) {
        io.execute(() -> com.sevenz.app.SmallFile.write(new File(app.getFilesDir(), FILE), json));
    }

    static SongQueue load(Context context) {
        String json = com.sevenz.app.SmallFile.read(new File(context.getFilesDir(), FILE));
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            JSONArray a = o.getJSONArray("tracks");
            List<Song> songs = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) songs.add(songOf(a.getJSONObject(i)));
            if (songs.isEmpty()) return null;
            SongQueue q = new SongQueue(songs, o.optInt("index"), o.optInt("repeat"));
            q.stopAtEnd = o.optBoolean("stopAtEnd");
            JSONObject from = o.optJSONObject("source");
            if (from != null) {
                q.sourceKind = from.optString("kind"); q.sourceName = from.optString("name"); q.sourceRef = from.optString("ref");
            }
            return q;
        } catch (Exception e) {
            Log.w(TAG, "File enregistrée illisible", e);
            return null;
        }
    }

    private static Song songOf(JSONObject t) {
        return new Song(t.optString("id"), t.optString("title"), t.optString("artist"),
            t.optString("thumb"), t.optInt("dur"));
    }

    /** null si le téléphone ne mène pas la lecture. */
    static JSObject toJson() {
        synchronized (NativeQueue.class) {
            if (!active || queue == null) return null;
            JSObject o = new JSObject();
            JSArray a = new JSArray();
            for (Song s : queue.songs) {
                JSObject t = new JSObject();
                t.put("id", s.id == null ? "" : s.id);
                t.put("title", s.title);
                t.put("artist", s.artist);
                t.put("thumb", s.thumb);
                t.put("dur", s.seconds);
                a.put(t);
            }
            o.put("active", true);
            o.put("tracks", a);
            o.put("index", queue.index());
            o.put("repeat", queue.repeat);
            o.put("stopAtEnd", queue.stopAtEnd);
            if (!queue.sourceKind.isEmpty()) {
                o.put("source", new JSObject().put("kind", queue.sourceKind).put("name", queue.sourceName).put("ref", queue.sourceRef));
            }
            return o;
        }
    }

    /** Durée du fondu, gardée pour une lecture lancée sans la page web. */
    static void rememberCrossfade(Context context, int ms) {
        PlayerWidget.prefs(context).edit().putInt("crossfade", ms).apply();
    }

    private static void restoreCrossfade(Context app) {
        if (AudioPlayerPlugin.hasPage()) return;   // la page l'a déjà réglé
        int ms = PlayerWidget.prefs(app).getInt("crossfade", -1);
        if (ms < 0) return;
        if (AudioService.isRunning()) {
            app.startService(new Intent(app, AudioService.class)
                .putExtra("action", "com.sevenz.app.SET_CROSSFADE").putExtra("durationMs", ms));
        } else {
            AudioService.setPendingCrossfade(ms);
        }
    }
}
