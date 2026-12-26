package com.sevenz.app.plugin;

import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import com.sevenz.app.AudioService;
import com.sevenz.app.plugin.DownloaderImpl;
import com.sevenz.app.resolver.NewPipeResolver;

import org.schabi.newpipe.extractor.NewPipe;
import org.schabi.newpipe.extractor.services.youtube.YoutubeService;
import org.schabi.newpipe.extractor.stream.AudioStream;
import org.schabi.newpipe.extractor.stream.StreamInfo;

import java.util.Comparator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

@CapacitorPlugin(name = "AudioPlayerPlugin")
public class AudioPlayerPlugin extends Plugin {
    
    private static final String TAG = "AudioPlayerPlugin";
    public static final String ACTION_PLAY = "com.sevenz.app.PLAY";
    public static final String ACTION_PAUSE = "com.sevenz.app.PAUSE";
    public static final String ACTION_RESUME = "com.sevenz.app.RESUME";
    public static final String ACTION_STOP = "com.sevenz.app.STOP";
    
    // Static instance for AudioService callbacks
    // Sert UNIQUEMENT à notifyListeners vers la WebView. La file native et
    // l'avance (advanceNatively/sendPlay) sont statiques et passent par le
    // contexte applicatif fourni par le service : elles fonctionnent même
    // instance == null (activité détruite, lecture en arrière-plan).
    private static volatile AudioPlayerPlugin instance;

    // Génération de lecture : chaque nouvelle demande (playVideo, stop, avance
    // native) l'incrémente. Un thread d'extraction qui revient après coup
    // compare sa valeur capturée et se tait si elle a changé — sinon une
    // extraction lente relançait une piste que plus personne n'attendait.
    static final AtomicLong playGen = new AtomicLong();

    // ══════════════════════════════════════════════════════════════
    // FILE D'ATTENTE NATIVE
    // ══════════════════════════════════════════════════════════════
    // Écran verrouillé, Android met la WebView en retrait : l'événement
    // `trackEnded` part bien du service, mais le JS qui devait répondre en
    // appelant playVideo() ne s'exécute plus. La musique s'arrêtait donc à la
    // fin de chaque morceau, et il fallait rouvrir l'app.
    //
    // Le JS pousse désormais à l'avance les prochaines pistes DÉJÀ RÉSOLUES
    // (videoId connu). En fin de piste, le natif se sert lui-même dans cette
    // file : plus aucun aller-retour JavaScript sur le chemin critique.
    static final class Upcoming {
        final String videoId, title, artist, thumb;
        long requestedAt = 0;
        long startAtMs = 0;   // reprise après une erreur en cours de titre
        Upcoming(String v, String t, String a, String th) {
            videoId = v; title = t; artist = a; thumb = th;
        }
    }

    private static final java.util.ArrayDeque<Upcoming> upcoming = new java.util.ArrayDeque<>();

    /** Durées attendues des titres (plafond contre les fichiers trop longs). */
    @PluginMethod
    public void setExpectedDurations(PluginCall call) {
        com.getcapacitor.JSArray arr = call.getArray("items");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    org.json.JSONObject o = arr.getJSONObject(i);
                    AudioService.setExpectedDuration(o.optString("videoId", ""), o.optDouble("seconds", 0));
                } catch (Exception ignored) {}
            }
        }
        call.resolve();
    }

    /** Remplace la file native. Appelé par le JS tant qu'il est vivant. */
    @PluginMethod
    public void setUpcoming(PluginCall call) {
        // Le téléphone mène la lecture (widget, voiture) : la page ne reprend la main que
        // si quelqu'un la regarde, pas depuis l'arrière-plan où elle peut s'endormir.
        if (NativeQueue.isActive()) {
            if (!pageVisible || NativeQueue.isLoading()) { call.resolve(); return; }
            NativeQueue.release();
        }
        com.getcapacitor.JSArray arr = call.getArray("tracks");
        synchronized (upcoming) {
            upcoming.clear();
            if (arr != null) {
                try {
                    java.util.List<Object> items = arr.toList();
                    for (Object o : items) {
                        if (!(o instanceof org.json.JSONObject)) continue;
                        org.json.JSONObject j = (org.json.JSONObject) o;
                        String id = j.optString("videoId", "");
                        if (id.isEmpty()) continue;   // non résolue : inutile ici
                        upcoming.add(new Upcoming(
                            id,
                            j.optString("title", "Unknown"),
                            j.optString("artist", "Unknown Artist"),
                            j.optString("thumb", "")));
                    }
                } catch (Exception e) {
                    Log.e(TAG, "setUpcoming: file illisible", e);
                }
            }
            Log.d(TAG, "File native : " + upcoming.size() + " piste(s) d'avance");
        }
        call.resolve();
    }

    /**
     * Retire la tête de la file si c'est `videoId`. Appelé par le service quand
     * un fondu promeut la suivante : sans ça, cette piste restait en tête de
     * file et, écran verrouillé, l'avance native la rejouait une 2e fois.
     */
    public static void consumeUpcoming(String videoId) {
        if (videoId == null || videoId.isEmpty()) return;
        synchronized (upcoming) {
            Upcoming head = upcoming.peek();
            if (head != null && videoId.equals(head.videoId)) upcoming.poll();
        }
    }

    // Réessayer, passer au suivant ou s'arrêter sur le titre touché : voir RetryPolicy.
    private static final RetryPolicy retryPolicy = new RetryPolicy();

    /** Un titre touché n'a pas encore été entendu : quelqu'un attend devant l'écran. */
    public static boolean waitsForPick() { return retryPolicy.waitsForPick(); }

    /** Appelé par le service dès que le son sort. */
    public static void notifyPlaybackStarted(String videoId) { retryPolicy.onStarted(videoId); NativeQueue.onSound(); }

    /** Le titre touché n'a pas pu être ré-extrait : rester dessus et prévenir l'app. */
    private static boolean giveUpIfPicked(String videoId) {
        if (!retryPolicy.isPicked(videoId)) return false;
        notifyPlaybackError(videoId, "EXTRACTION", false, false);
        return true;
    }

    /**
     * Erreur du lecteur principal : reprise native sans le JS (écran verrouillé).
     * 1er échec -> la piste est remise en tête de file et ré-extraite (l'URL a
     * été purgée du cache par l'appelant). 2e échec -> on saute à la suivante,
     * sauf si l'utilisatrice vient de toucher ce titre (0 : le JS affiche l'erreur).
     * Renvoie 0 si rien n'a été pris en charge, 1 = reprise, 2 = saut, 3 = plus rien de prêt :
     * la page est prévenue plus tard, seulement si elle répond.
     */
    public static int retryAfterError(android.content.Context context, String videoId,
                                      String title, String artist, String thumb, long positionMs, String error) {
        if (context == null || videoId == null || videoId.isEmpty()) return 0;
        RetryPolicy.Action action = retryPolicy.onError(videoId, positionMs);
        if (NativeQueue.isActive()) {
            boolean again = action == RetryPolicy.Action.RETRY;
            if (again ? NativeQueue.retryCurrent(context, positionMs) : NativeQueue.onUnplayable(context)) return again ? 1 : 2;
        }
        if (action == RetryPolicy.Action.GIVE_UP) return 0;
        boolean firstFailure = action == RetryPolicy.Action.RETRY;
        if (firstFailure) {
            synchronized (upcoming) {
                Upcoming same = new Upcoming(videoId,
                    title != null ? title : "Unknown",
                    artist != null ? artist : "Unknown Artist",
                    thumb != null ? thumb : "");
                same.startAtMs = positionMs;   // au même endroit, pas depuis le début
                upcoming.addFirst(same);
            }
        }
        if (!advanceNatively(context)) {
            NativeQueue.continueAfterError(context, videoId, error);
            return 3;
        }
        return firstFailure ? 1 : 2;
    }
    
    @Override
    public void load() {
        instance = this;
        com.sevenz.app.OfflineStore.init(getContext());
    }

    // ── Lecture sans la page web (widget, voiture) : outils de NativeQueue ──

    private static volatile boolean pageVisible = false;
    @Override protected void handleOnResume() { super.handleOnResume(); pageVisible = true; }
    @Override protected void handleOnPause() { super.handleOnPause(); pageVisible = false; }

    static boolean hasPage() { return instance != null; }
    static void clearUpcoming() { synchronized (upcoming) { upcoming.clear(); } }
    /** Nouvelle demande pour ce titre : ses erreurs passées ne comptent plus. */
    static void retryAllowed(String videoId) { if (videoId != null) retryPolicy.onPlayRequested(videoId, false); }

    /**
     * La page web peut-elle répondre tout de suite ? Faux si elle est absente (app fermée),
     * endormie par Android, ou sans file de lecture. Réponse sur le fil principal.
     */
    static void askPage(java.util.function.Consumer<Boolean> answer) {
        final AudioPlayerPlugin page = instance;
        final android.os.Handler main = new android.os.Handler(android.os.Looper.getMainLooper());
        final java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean();
        final java.util.function.Consumer<Boolean> once = v -> { if (done.compareAndSet(false, true)) answer.accept(v); };
        main.post(() -> {
            try {
                page.getBridge().getWebView().evaluateJavascript(
                    "typeof skipNext==='function'&&typeof S!=='undefined'&&!!S.currentTrack&&S.queue.length>0",
                    v -> once.accept("true".equals(v)));
            } catch (Exception e) { once.accept(false); }   // page nulle comprise
        });
        main.postDelayed(() -> once.accept(false), 700);
    }

    static void notifyPageTrackEnded() {
        if (instance != null) instance.notifyListeners("trackEnded", new JSObject());
    }

    /** La page suit ce que joue le téléphone, sans rien relancer (bloc sp-android). */
    static void publishNativeQueue(boolean playing) {
        AudioPlayerPlugin page = instance;
        JSObject o = page == null ? null : NativeQueue.toJson();
        if (o == null) return;
        o.put("isPlaying", playing);
        page.notifyListeners("nativeQueue", o);
    }

    static Intent songIntent(android.content.Context app, String action, SongQueue.Song s) {
        return new Intent(app, AudioService.class).putExtra("action", action)
            .putExtra("videoId", s.id == null ? "" : s.id)
            .putExtra("title", s.title).putExtra("artist", s.artist).putExtra("thumb", s.thumb);
    }

    static boolean sendSong(android.content.Context app, String action, SongQueue.Song s, String url, long startAtMs, long requestedAt) {
        return start(app, songIntent(app, action, s).putExtra("url", url)
            .putExtra("loudnessDb", loudnessOf(s.id)).putExtra("startAtMs", startAtMs).putExtra("requestedAt", requestedAt));
    }

    static void sendAction(android.content.Context app, String action) {
        start(app, new Intent(app, AudioService.class).putExtra("action", action));
    }

    private static boolean start(android.content.Context app, Intent intent) {
        try { return app.startService(intent) != null; }
        catch (Exception e) { Log.e(TAG, "Service injoignable", e); return false; }
    }

    /** File à venir, telle que la page la jouerait. Gardée pour quand elle ne sera plus là. */
    @PluginMethod
    public void saveQueue(PluginCall call) {
        NativeQueue.saveFromPage(getContext(), call.getData());
        call.resolve();
    }

    /** Résumé de la bibliothèque (texte JSON) pour l'écran de la voiture : voir CarService. */
    @PluginMethod
    public void saveLibrary(PluginCall call) {
        com.sevenz.app.CarService.saveLibrary(getContext(), call.getString("json", "{}"));
        call.resolve();
    }

    /** { active, tracks, index, repeat, source, isPlaying } si le téléphone mène la lecture. */
    @PluginMethod
    public void getNativeQueue(PluginCall call) {
        JSObject o = NativeQueue.toJson();
        if (o == null) { o = new JSObject(); o.put("active", false); }
        o.put("isPlaying", AudioService.isLastPlaying());
        call.resolve(o);
    }

    // ── Téléchargements hors ligne ──
    // Une seule file, un titre à la fois : le JS confie toute la playlist d'un
    // coup et chaque promesse se résout quand SON titre est fini. La file tourne
    // sur un thread natif, donc continue écran verrouillé (WebView gelée) : les
    // résultats arrivent au JS à son réveil.
    private static final java.util.concurrent.ThreadPoolExecutor downloadPool =
        new java.util.concurrent.ThreadPoolExecutor(1, 1, 30, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.LinkedBlockingQueue<>());
    static { downloadPool.allowCoreThreadTimeOut(true); }
    private static final AtomicLong downloadGen = new AtomicLong();

    @PluginMethod
    public void download(PluginCall call) {
        final String videoId = call.getString("videoId");
        if (videoId == null || videoId.isEmpty()) { call.reject("videoId is required"); return; }
        final long gen = downloadGen.get();
        downloadPool.execute(() -> {
            if (gen != downloadGen.get()) { call.reject("Cancelled"); return; }
            try {
                long bytes;
                String local = com.sevenz.app.OfflineStore.localUri(videoId);
                if (local != null) {
                    bytes = new java.io.File(android.net.Uri.parse(local).getPath()).length();
                } else {
                    java.util.List<String> urls = extractAudioUrls(videoId);
                    if (urls.isEmpty()) throw new Exception("Aucun flux audio");
                    Exception last = null;
                    bytes = -1;
                    // Même ordre que la lecture (meilleur débit d'abord), repli sur les autres formats.
                    for (int i = 0; i < Math.min(3, urls.size()) && bytes < 0; i++) {
                        try { bytes = com.sevenz.app.OfflineStore.download(videoId, urls.get(i)); }
                        catch (Exception e) { last = e; Log.w(TAG, "Téléchargement : format " + i + " KO pour " + videoId, e); }
                    }
                    if (bytes < 0) throw last != null ? last : new Exception("Téléchargement impossible");
                }
                JSObject r = new JSObject();
                r.put("videoId", videoId);
                r.put("bytes", bytes);
                call.resolve(r);
            } catch (Exception e) {
                Log.e(TAG, "Téléchargement échoué pour " + videoId, e);
                call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            }
        });
    }

    /** Vide la file d'attente ; le titre en cours se termine. */
    @PluginMethod
    public void cancelDownloads(PluginCall call) {
        downloadGen.incrementAndGet();
        call.resolve();
    }

    @PluginMethod
    public void deleteDownload(PluginCall call) {
        String videoId = call.getString("videoId");
        JSObject r = new JSObject();
        r.put("deleted", com.sevenz.app.OfflineStore.delete(videoId));
        call.resolve(r);
    }

    @PluginMethod
    public void listDownloads(PluginCall call) {
        com.getcapacitor.JSArray items = new com.getcapacitor.JSArray();
        long total = 0;
        for (Object[] it : com.sevenz.app.OfflineStore.list()) {
            JSObject o = new JSObject();
            o.put("videoId", it[0]);
            o.put("bytes", it[1]);
            total += (Long) it[1];
            items.put(o);
        }
        JSObject r = new JSObject();
        r.put("items", items);
        r.put("totalBytes", total);
        call.resolve(r);
    }

    // L'activité (donc le bridge) est détruite : ne plus garder de référence
    // vers ce plugin. Le service peut continuer à jouer et à enchaîner via la
    // file statique ; seuls les événements vers le JS sont alors perdus — il
    // n'y a de toute façon plus de WebView pour les recevoir.
    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
    }

    /** Menu « Partager » du téléphone (la page web n'y a pas accès sur Android). */
    @PluginMethod
    public void shareText(PluginCall call) {
        String text = call.getString("text", "");
        if (text == null || text.isEmpty()) { call.reject("Rien à partager"); return; }
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, text).putExtra(Intent.EXTRA_SUBJECT, call.getString("title", ""));
        try {
            getActivity().startActivity(Intent.createChooser(send, null));
            call.resolve();
        } catch (Exception e) { call.reject("Partage indisponible", e); }
    }

    @PluginMethod
    public void openAudioSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to open audio settings", e);
        }
    }
    
    public static void notifyNextTrack(android.content.Context context) {
        if (NativeQueue.onSkip(context, 1)) return;
        if (instance != null) {
            // Le JS écoute "skipNext" (et non "next") -> sinon le bouton suivant
            // de la notification/MediaSession ne déclenchait rien hors de l'app.
            instance.notifyListeners("skipNext", new JSObject());
        }
    }

    public static void notifyPreviousTrack(android.content.Context context) {
        if (NativeQueue.onSkip(context, -1)) return;
        if (instance != null) {
            instance.notifyListeners("skipPrevious", new JSObject());
        }
    }
    
    public static void notifyPlaybackStateChanged(boolean isPlaying) {
        if (instance != null) {
            JSObject data = new JSObject();
            data.put("isPlaying", isPlaying);
            instance.notifyListeners("playbackStateChanged", data);
        }
    }
    
    public static void notifyTrackEnded(android.content.Context context) {
        if (NativeQueue.onTrackEnded(context)) return;
        // D'abord tenter l'avance SANS le JS : c'est tout l'intérêt: écran
        // verrouillé, personne ne répondrait à l'événement ci-dessous.
        if (advanceNatively(context)) return;

        // File vide : la page si elle répond, sinon la file entière gardée par le téléphone.
        if (context != null) NativeQueue.continueAfter(context);
    }

    // ── Réseau coupé pendant l'écoute ──

    /** Temps pendant lequel on attend le retour du réseau, sans personne devant l'écran. */
    public static final long NETWORK_PATIENCE_MS = 10 * 60_000L;

    /** Le réseau répond-il vraiment ? En mouvement, on reste souvent « connecté » sans aucun débit. */
    static boolean networkAnswers(android.content.Context app) {
        if (!NativeQueue.isOnline(app)) return false;
        java.net.HttpURLConnection c = null;
        try {
            c = (java.net.HttpURLConnection) new java.net.URL("https://www.youtube.com/generate_204").openConnection();
            c.setRequestMethod("HEAD");
            c.setConnectTimeout(5000);
            c.setReadTimeout(5000);
            c.getResponseCode();
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Après un échec : si le réseau était coupé, attend son retour et rend vrai (à réessayer).
     * Rend faux tout de suite si le réseau marche : c'est le titre qui pose problème.
     * Rend faux aussi après dix minutes, ou si une autre lecture a été demandée. Hors du fil principal.
     */
    static boolean networkCameBack(android.content.Context app, long gen) {
        if (networkAnswers(app)) return false;
        Log.w(TAG, "Réseau coupé : on attend son retour");
        long until = android.os.SystemClock.elapsedRealtime() + NETWORK_PATIENCE_MS;
        while (playGen.get() == gen && android.os.SystemClock.elapsedRealtime() < until) {
            android.os.SystemClock.sleep(3000);
            if (playGen.get() == gen && networkAnswers(app)) return true;
        }
        return false;
    }

    // Titre suivant en cours de recherche (valeur de playGen), 0 sinon.
    private static volatile long advancingGen = 0;
    /** Le service a reçu le titre : la recherche est finie. */
    public static void playArrived() { advancingGen = 0; }
    /** Le titre d'après est cherché : il partira tout seul. */
    public static boolean isSearchingNext() {
        return NativeQueue.isLoading() || (advancingGen != 0 && advancingGen == playGen.get());
    }

    /** Arrêt demandé : aucune recherche en cours ne doit encore lancer un titre. */
    public static void dropPending() {
        NativeQueue.cancel();
        playGen.incrementAndGet();
    }

    /** Titre suivant ; sans réseau, le premier qui est téléchargé s'il y en a un. */
    private static Upcoming pollNext(android.content.Context context) {
        synchronized (upcoming) {
            if (!NativeQueue.isOnline(context)) {
                for (Upcoming u : upcoming) {
                    if (com.sevenz.app.OfflineStore.localUri(u.videoId) == null) continue;
                    while (upcoming.peek() != u) upcoming.poll();
                    break;
                }
            }
            return upcoming.poll();
        }
    }

    /**
     * Joue la piste suivante de la file native. Renvoie false si la file est
     * vide — l'appelant retombe alors sur l'ancien chemin via le JS.
     */
    static boolean advanceNatively(android.content.Context context) {
        if (context == null) return false;
        final Upcoming next = pollNext(context);
        if (next == null) return false;
        final long gen = playGen.incrementAndGet();

        Log.d(TAG, "Avance native vers : " + next.title);
        // Une pause demandée pendant la recherche doit être respectée (voir ACTION_PLAY).
        next.requestedAt = android.os.SystemClock.elapsedRealtime();
        final android.content.Context app = context.getApplicationContext();

        // URL déjà en cache : départ immédiat, aucune latence.
        String cached = getFreshUrl(next.videoId);
        if (cached != null) {
            advancingGen = gen;   // jusqu'à son arrivée au service (voir playArrived)
            sendPlay(app, next, cached);
            return true;
        }

        // Sinon extraction sur un thread — le service tient le CPU éveillé
        // pendant ce temps grâce à son WakeLock.
        advancingGen = gen;
        new Thread(() -> {
            java.util.List<String> urls = null;
            do {
                try {
                    urls = extractAudioUrls(next.videoId);
                } catch (Exception e) {
                    Log.e(TAG, "Avance native : extraction échouée pour " + next.videoId, e);
                }
                // Une autre lecture a été demandée pendant l'extraction.
                if (playGen.get() != gen) return;
                if (urls != null && !urls.isEmpty()) {
                    putUrls(next.videoId, urls);
                    final String url = urls.get(0);
                    // Sur le fil principal : la page apprend le changement de titre AVANT de savoir
                    // s'il joue. Dans l'autre sens, un titre mis en pause s'affichait en lecture.
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                        if (playGen.get() == gen) sendPlay(app, next, url);
                    });
                    return;
                }
                if (giveUpIfPicked(next.videoId)) { advancingGen = 0; AudioService.searchOver(); return; }
                // Réseau coupé : le titre n'y est pour rien, on le reprend au retour du réseau.
            } while (networkCameBack(app, gen));
            boolean down = !networkAnswers(app);   // « connecté » ne suffit pas : Wi-Fi sans Internet
            if (playGen.get() != gen) return;
            advancingGen = 0;
            if (down) {
                // Dix minutes sans réseau : on s'arrête là, sans brûler le reste de la file.
                synchronized (upcoming) { upcoming.addFirst(next); }
                AudioService.searchOver();
                return;
            }
            // Piste injouable : on tente la suivante plutôt que de
            // laisser le silence s'installer.
            if (!advanceNatively(app)) { AudioService.searchOver(); NativeQueue.continueAfter(app); }
        }).start();
        return true;
    }

    /** Commande la lecture au service, puis informe le JS de ce qui tourne. */
    private static void sendPlay(android.content.Context app, Upcoming t, String url) {
        Intent intent = new Intent(app, AudioService.class);
        intent.putExtra("action", ACTION_PLAY);
        intent.putExtra("url", url);
        intent.putExtra("videoId", t.videoId);
        intent.putExtra("loudnessDb", loudnessOf(t.videoId));
        intent.putExtra("title", t.title);
        intent.putExtra("artist", t.artist);
        intent.putExtra("thumb", t.thumb);
        intent.putExtra("startAtMs", t.startAtMs);
        intent.putExtra("requestedAt", t.requestedAt);
        // Le service tourne déjà en foreground (la lecture précédente vient de
        // s'achever) : startService suffit et évite le démarrage d'un second.
        // En cas de refus (service mort entre-temps, restriction Android 12+),
        // mieux vaut repasser la main au JS que laisser le silence s'installer.
        try {
            app.startService(intent);
        } catch (Exception e) {
            Log.e(TAG, "Avance native : service injoignable", e);
            advancingGen = 0;
            if (instance != null) instance.notifyListeners("trackEnded", new JSObject());
            return;
        }

        // `trackChanged` et non `trackEnded` : le JS n'a qu'à resynchroniser son
        // index quand il se réveillera, surtout pas à relancer une lecture.
        notifyTrackChanged(app, t.videoId);
    }
    
    public static void notifyRequestNextTrack(android.content.Context context) {
        if (NativeQueue.onRequestNext(context)) return;
        if (instance != null) {
            instance.notifyListeners("requestNextTrack", new JSObject());
        }
    }
    
    // `videoId` = piste RÉELLEMENT promue par le natif. Sans lui, le JS devait
    // deviner laquelle en se fiant à un index posé ~20s plus tôt, et se trompait
    // dès que la file avait bougé entre-temps.
    public static void notifyTrackChanged(android.content.Context context, String videoId) {
        if (NativeQueue.onPromoted(context, videoId)) return;
        if (instance != null) {
            JSObject data = new JSObject();
            data.put("videoId", videoId != null ? videoId : "");
            instance.notifyListeners("trackChanged", data);
        }
    }

    // Canal de debug natif -> JS pour diagnostiquer le crossfade sans adb.
    public static void notifyCrossfadeDebug(String msg) {
        if (instance != null) {
            JSObject data = new JSObject();
            data.put("msg", msg);
            instance.notifyListeners("crossfadeDebug", data);
        }
    }
    
    /**
     * Play a YouTube video by extracting audio URL using NewPipeExtractor
     * This extracts URLs directly on device without any server!
     */
    @PluginMethod
    public void playVideo(PluginCall call) {
        String videoId = call.getString("videoId");
        final String title = call.getString("title", "Unknown");
        final String artist = call.getString("artist", "Unknown Artist");
        final String thumb = call.getString("thumb", "");

        if (videoId == null || videoId.isEmpty()) {
            call.reject("videoId is required");
            return;
        }

        Log.d(TAG, "playVideo called for: " + videoId);
        NativeQueue.release();
        // `picked` : titre touché à l'écran, à ne jamais remplacer par le suivant.
        retryPolicy.onPlayRequested(videoId, Boolean.TRUE.equals(call.getBoolean("picked", false)));
        final long gen = playGen.incrementAndGet();
        final long requestedAt = android.os.SystemClock.elapsedRealtime();
        // La file native était calculée par rapport à l'ANCIENNE piste : la
        // garder, c'est risquer que la fin de celle-ci (pendant l'extraction
        // ci-dessous) enchaîne sur une suite périmée. Le JS la repousse dès
        // que playVideo est résolu (pushUpcomingToNative).
        synchronized (upcoming) {
            upcoming.clear();
        }

        // Si l'URL a déjà été préchargée (cache rempli par preload/loadNextTrack),
        // on démarre IMMÉDIATEMENT sans ré-extraction réseau (1-3s) -> transition fluide
        // entre les titres (fondu de sortie -> suivante quasi instantanée -> fondu d'entrée).
        String preloaded = getFreshUrl(videoId);
        if (preloaded != null && !preloaded.isEmpty()) {
            Log.d(TAG, "playVideo: URL préchargée en cache -> démarrage immédiat");
            startAudioService(preloaded, title, artist, thumb, videoId, requestedAt);
            JSObject result = new JSObject();
            result.put("success", true);
            result.put("cached", true);
            result.put("message", "Playing (cached): " + title);
            call.resolve(result);
            return;
        }

        // Run extraction on background thread
        new Thread(() -> {
            try {
                Log.d(TAG, "Starting NewPipeExtractor for: " + videoId);
                java.util.List<String> urls = extractAudioUrls(videoId);
                Log.d(TAG, "Found " + urls.size() + " audio streams");

                // Demande périmée (autre playVideo, stop, avance native) : ne
                // surtout pas démarrer cette piste par-dessus.
                if (playGen.get() != gen) {
                    Log.d(TAG, "playVideo périmé, abandon : " + videoId);
                    getActivity().runOnUiThread(() -> call.reject("Superseded"));
                    return;
                }

                if (urls.isEmpty()) {
                    Log.e(TAG, "No audio stream found");
                    getActivity().runOnUiThread(() -> call.reject("No audio available for this video."));
                    return;
                }

                // Les adresses de secours restent en cache : AudioService s'en sert
                // si ExoPlayer refuse la première (voir nextAlternateUrl).
                putUrls(videoId, urls);
                String audioUrl = urls.get(0);

                // Start the AudioService with the extracted URL
                startAudioService(audioUrl, title, artist, thumb, videoId, requestedAt);

                getActivity().runOnUiThread(() -> {
                    JSObject result = new JSObject();
                    result.put("success", true);
                    result.put("audioUrl", audioUrl);
                    result.put("message", "Playing: " + title);
                    call.resolve(result);
                });

            } catch (Exception e) {
                String errorDetail = e.getClass().getSimpleName() + ": " + (e.getMessage() != null ? e.getMessage() : "no message");
                Log.e(TAG, "Extraction failed: " + errorDetail, e);
                e.printStackTrace();
                getActivity().runOnUiThread(() -> call.reject("Extraction failed: " + errorDetail));
            }
        }).start();
    }
    
    private void startAudioService(String url, String title, String artist, String thumb) {
        startAudioService(url, title, artist, thumb, null, android.os.SystemClock.elapsedRealtime());
    }

    // `videoId` permet au service de purger la bonne entrée de cache quand
    // ExoPlayer refuse l'URL (403 sur un lien périmé).
    // `requestedAt` : moment de la demande de lecture. Une pause postérieure (pendant
    // l'extraction) empêche le démarrage ; une pause antérieure, non (voir AudioService).
    private void startAudioService(String url, String title, String artist, String thumb, String videoId, long requestedAt) {
        Log.d(TAG, "startAudioService called with URL length: " + (url != null ? url.length() : 0));
        
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", ACTION_PLAY);
        intent.putExtra("url", url);
        intent.putExtra("videoId", videoId != null ? videoId : "");
        intent.putExtra("requestedAt", requestedAt);
        intent.putExtra("loudnessDb", loudnessOf(videoId));
        intent.putExtra("title", title);
        intent.putExtra("artist", artist);
        intent.putExtra("thumb", thumb);
        
        Log.d(TAG, "Starting foreground service...");
        
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            getContext().startForegroundService(intent);
            Log.d(TAG, "startForegroundService called (Android O+)");
        } else {
            getContext().startService(intent);
            Log.d(TAG, "startService called (pre-O)");
        }
    }
    
    // Existing methods for direct URL playback
    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        String title = call.getString("title", "Unknown");
        String artist = call.getString("artist", "Unknown Artist");
        String thumb = call.getString("thumb", "");
        
        if (url == null || url.isEmpty()) {
            call.reject("URL is required");
            return;
        }
        
        NativeQueue.release();
        // videoId facultatif (repli serveur) : sert à purger le bon cache en cas d'erreur.
        startAudioService(url, title, artist, thumb, call.getString("videoId", null), android.os.SystemClock.elapsedRealtime());

        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }
    
    @PluginMethod
    public void pause(PluginCall call) {
        // Service absent : rien à mettre en pause. Le démarrer ici le laissait
        // tourner à vide (et hors foreground) pour rien.
        if (!AudioService.isRunning()) {
            JSObject result = new JSObject();
            result.put("success", true);
            call.resolve(result);
            return;
        }
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", ACTION_PAUSE);
        getContext().startService(intent);
        
        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }
    
    @PluginMethod
    public void resume(PluginCall call) {
        // Service absent : rien à reprendre. Le démarrer ici le laissait
        // tourner à vide (et hors foreground) pour rien.
        if (!AudioService.isRunning()) {
            JSObject result = new JSObject();
            result.put("success", true);
            call.resolve(result);
            return;
        }
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", ACTION_RESUME);
        getContext().startService(intent);
        
        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }
    
    @PluginMethod
    public void stop(PluginCall call) {
        playGen.incrementAndGet();   // périme toute extraction en vol
        NativeQueue.release();
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", ACTION_STOP);
        intent.putExtra("forget", Boolean.TRUE.equals(call.getBoolean("forget", false)));   // changement de compte
        getContext().startService(intent);
        
        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }
    
    @PluginMethod
    public void isPlaying(PluginCall call) {
        JSObject result = new JSObject();
        result.put("isPlaying", AudioService.isLastPlaying());
        call.resolve(result);
    }

    // Position de lecture courante (en secondes) pour la barre de progression
    @PluginMethod
    public void getPosition(PluginCall call) {
        JSObject result = new JSObject();
        result.put("position", AudioService.getLastPositionSec());
        result.put("duration", AudioService.getLastDurationSec());
        result.put("isPlaying", AudioService.isLastPlaying());
        result.put("videoId", AudioService.getLastVideoId());
        result.put("waiting", AudioService.isWaiting());   // lecture demandée, son en attente du réseau
        call.resolve(result);
    }

    /** Minuterie d'arrêt en millisecondes, 0 pour l'annuler. Marche écran éteint et app fermée. */
    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        AudioService.setSleepTimer(Math.max(0, Math.round(call.getDouble("ms", 0.0))));
        call.resolve();
    }

    // Seek absolu (en secondes)
    @PluginMethod
    public void seekTo(PluginCall call) {
        double seconds = call.getDouble("position", 0.0);
        if (!AudioService.isRunning()) { call.resolve(); return; }   // rien à déplacer
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", "com.sevenz.app.SEEK");
        intent.putExtra("positionMs", (long) (seconds * 1000));
        getContext().startService(intent);
        call.resolve();
    }

    // URL cache for preloading tracks (accédé depuis plusieurs threads -> thread-safe)
    // Les URLs de flux googlevideo EXPIRENT (quelques heures). Ce cache n'avait
    // aucune péremption : une entrée périmée était resservie telle quelle, ExoPlayer
    // prenait un 403, et — faute de gestionnaire d'erreur — la lecture s'arrêtait
    // sans un mot. C'est la panne « ça marchait hier soir ».
    // `urls` : toutes les adresses audio de la vidéo, la meilleure en tête. Les
    // suivantes servent de secours sans nouvelle extraction (voir nextAlternateUrl).
    private static final class CachedUrl {
        final java.util.List<String> urls; final long expiresAt;
        CachedUrl(java.util.List<String> urls, long expiresAt) { this.urls = urls; this.expiresAt = expiresAt; }
        String url() { return urls.get(0); }
    }
    private static final Map<String, CachedUrl> urlCache = new ConcurrentHashMap<>();
    private static final long URL_TTL_FALLBACK_MS = 90 * 60 * 1000L;
    private static final long URL_SAFETY_MARGIN_MS = 5 * 60 * 1000L;
    private static final int URL_CACHE_MAX = 200;

    /** Les URLs googlevideo portent un paramètre `expire=<epoch sec>`. On s'y fie
     *  quand il est lisible, avec une marge ; sinon TTL prudent. */
    private static long computeExpiry(String url) {
        long fallback = System.currentTimeMillis() + URL_TTL_FALLBACK_MS;
        try {
            int i = url.indexOf("expire=");
            if (i < 0) return fallback;
            int end = url.indexOf('&', i);
            String v = end < 0 ? url.substring(i + 7) : url.substring(i + 7, end);
            long expMs = Long.parseLong(v) * 1000L - URL_SAFETY_MARGIN_MS;
            return Math.min(expMs, fallback);
        } catch (Exception e) { return fallback; }
    }

    private static void putUrls(String videoId, java.util.List<String> urls) {
        if (videoId == null || urls == null || urls.isEmpty()) return;
        if (urlCache.size() >= URL_CACHE_MAX) urlCache.clear(); // borne mémoire simple
        urlCache.put(videoId, new CachedUrl(new java.util.ArrayList<>(urls), computeExpiry(urls.get(0))));
    }

    /**
     * Extraction NewPipe unique : toutes les adresses audio de la vidéo, triées
     * par débit décroissant, sans doublon. Avant, chaque appelant ne gardait que
     * la meilleure ; si ExoPlayer la refusait (format non décodable sur cet
     * appareil, serveur injoignable), il n'y avait aucune solution de repli.
     */
    // Extractions en cours, par vidéo. Avant, toucher un titre dont le préchargement
    // tournait déjà relançait une extraction complète (≈ 2 s) au lieu d'attendre
    // celle-ci : le préchargement ne servait à rien au moment où il comptait.
    private static final Map<String, java.util.concurrent.CompletableFuture<java.util.List<String>>> inflight =
        new ConcurrentHashMap<>();

    /** Point d'entrée de tous les appelants : rejoint l'extraction déjà lancée pour
     *  cette vidéo s'il y en a une, sinon la lance et met le résultat en cache. */
    static java.util.List<String> extractAudioUrls(String videoId) throws Exception {
        java.util.concurrent.CompletableFuture<java.util.List<String>> mine =
            new java.util.concurrent.CompletableFuture<>();
        java.util.concurrent.CompletableFuture<java.util.List<String>> running = inflight.putIfAbsent(videoId, mine);
        if (running != null) {
            try {
                return running.get(30, java.util.concurrent.TimeUnit.SECONDS);
            } catch (java.util.concurrent.ExecutionException e) {
                Throwable c = e.getCause();
                throw c instanceof Exception ? (Exception) c : e;
            }
        }
        try {
            java.util.List<String> urls = extractAudioUrlsOnce(videoId);
            putUrls(videoId, urls);
            mine.complete(urls);
            return urls;
        } catch (Exception e) {
            mine.completeExceptionally(e);
            throw e;
        } finally {
            inflight.remove(videoId, mine);
        }
    }

    private static java.util.List<String> extractAudioUrlsOnce(String videoId) throws Exception {
        if (NewPipe.getDownloader() == null) {
            NewPipe.init(DownloaderImpl.getInstance());
        }
        // Extracteur gardé sous la main (même nombre de requêtes que
        // StreamInfo.getInfo(url)) pour y lire le niveau sonore de la vidéo.
        org.schabi.newpipe.extractor.stream.StreamExtractor ex =
            NewPipe.getService(0).getStreamExtractor("https://www.youtube.com/watch?v=" + videoId);
        ex.fetchPage();
        StreamInfo info = StreamInfo.getInfo(ex);
        Float loudness = readLoudnessDb(ex);
        if (loudness != null) {
            if (loudnessCache.size() >= URL_CACHE_MAX) loudnessCache.clear();
            loudnessCache.put(videoId, loudness);
        }
        java.util.List<AudioStream> streams = new java.util.ArrayList<>(info.getAudioStreams());
        streams.sort((a, b) -> Integer.compare(b.getAverageBitrate(), a.getAverageBitrate()));
        java.util.LinkedHashSet<String> urls = new java.util.LinkedHashSet<>();
        for (AudioStream s : streams) {
            String u = s.getUrl();
            if (u != null && !u.isEmpty()) urls.add(u);
        }
        return new java.util.ArrayList<>(urls);
    }

    // Niveau sonore par vidéo : écart en dB à la cible YouTube de -14 LUFS.
    // Il ne périme pas, contrairement aux URLs, d'où un cache séparé.
    private static final Map<String, Float> loudnessCache = new ConcurrentHashMap<>();

    /**
     * NewPipe reçoit `audioConfig.loudnessDb` dans la réponse player de YouTube
     * mais ne l'expose pas : on le lit dans son champ privé `playerResponse`.
     * minifyEnabled est à false, le nom du champ survit donc au build. Si une
     * future version de NewPipe le renomme, on retombe simplement sans égalisation.
     */
    private static Float readLoudnessDb(Object extractor) {
        try {
            java.lang.reflect.Field f = extractor.getClass().getDeclaredField("playerResponse");
            f.setAccessible(true);
            // JsonObject de nanojson est une Map : nanojson n'est qu'une dépendance
            // d'exécution de NewPipe, on ne peut pas nommer sa classe ici.
            Object pr = f.get(extractor);
            Object pc = pr instanceof Map ? ((Map<?, ?>) pr).get("playerConfig") : null;
            Object ac = pc instanceof Map ? ((Map<?, ?>) pc).get("audioConfig") : null;
            Object db = ac instanceof Map ? ((Map<?, ?>) ac).get("loudnessDb") : null;
            return db instanceof Number ? ((Number) db).floatValue() : null;
        } catch (Throwable t) {
            Log.w(TAG, "loudnessDb illisible : pas d'égalisation pour cette piste");
            return null;
        }
    }

    /** NaN si inconnu : le service joue alors à volume plein. */
    static float loudnessOf(String videoId) {
        Float v = videoId == null ? null : loudnessCache.get(videoId);
        return v == null ? Float.NaN : v;
    }

    // Réglage « Volume égalisé » (activé par défaut), lu par le service à
    // chaque nouvelle piste.
    private static volatile boolean normalizeVolume = true;
    public static boolean isNormalizeVolume() { return normalizeVolume; }

    // ── Égaliseur (AudioFx) : lisible et réglable même si le service ne tourne
    // pas ; le réglage est réappliqué à chaque nouveau lecteur. ──
    @PluginMethod
    public void getEqualizerInfo(PluginCall call) {
        com.sevenz.app.AudioFx.Info info = com.sevenz.app.AudioFx.info(getContext());
        com.getcapacitor.JSArray bands = new com.getcapacitor.JSArray();
        for (int i = 0; i < info.centerHz.length; i++) {
            JSObject b = new JSObject();
            b.put("centerHz", info.centerHz[i]);
            b.put("minDb", info.minDb[i]);
            b.put("maxDb", info.maxDb[i]);
            bands.put(b);
        }
        JSObject result = new JSObject();
        result.put("available", info.available);
        result.put("bands", bands);
        result.put("bassBoost", info.bassBoost);
        call.resolve(result);
    }

    @PluginMethod
    public void setEqualizer(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", false);
        float[] gains = new float[0];
        com.getcapacitor.JSArray arr = call.getArray("bandsDb");
        if (arr != null) {
            gains = new float[arr.length()];
            for (int i = 0; i < gains.length; i++) gains[i] = (float) arr.optDouble(i, 0.0);
        }
        Double boost = call.getDouble("bassBoost");
        com.sevenz.app.AudioFx.set(enabled, gains, boost != null ? boost.floatValue() : 0f);
        call.resolve();
    }

    @PluginMethod
    public void setNormalizeVolume(PluginCall call) {
        normalizeVolume = call.getBoolean("enabled", true);
        call.resolve();
    }

    /** null si absente OU périmée (l'entrée périmée est purgée au passage). */
    static String getFreshUrl(String videoId) {
        if (videoId == null) return null;
        // Titre téléchargé : lu depuis le téléphone, sans extraction ni réseau.
        String local = com.sevenz.app.OfflineStore.localUri(videoId);
        if (local != null) return local;
        CachedUrl c = urlCache.get(videoId);
        if (c == null) return null;
        if (System.currentTimeMillis() >= c.expiresAt) { urlCache.remove(videoId); return null; }
        return c.url();
    }

    /**
     * Abandonne l'adresse en tête (celle qui vient d'échouer) et renvoie la
     * suivante, ou null s'il n'en reste plus. Chaque appel en retire une : la
     * liste s'épuise forcément, aucune boucle de reprise n'est possible.
     */
    public static String nextAlternateUrl(String videoId) {
        if (videoId == null || videoId.isEmpty()) return null;
        CachedUrl c = urlCache.get(videoId);
        if (c == null) return null;
        if (c.urls.size() < 2 || System.currentTimeMillis() >= c.expiresAt) {
            urlCache.remove(videoId);
            return null;
        }
        java.util.List<String> rest = new java.util.ArrayList<>(c.urls.subList(1, c.urls.size()));
        urlCache.put(videoId, new CachedUrl(rest, c.expiresAt));
        return rest.get(0);
    }

    /** Purge ciblée : appelée quand ExoPlayer refuse une URL (403/410). `fromFile` : il lisait
     *  le fichier téléchargé. Une erreur du réseau, elle, ne dit rien du fichier. */
    public static void invalidateUrl(String videoId, boolean fromFile) {
        if (videoId != null && !videoId.isEmpty()) urlCache.remove(videoId);
        // Fichier téléchargé illisible (abîmé) : le retirer, sinon il serait resservi
        // à chaque essai ; le titre repasse par le réseau.
        if (fromFile && com.sevenz.app.OfflineStore.localUri(videoId) != null) {
            Log.w(TAG, "Fichier hors ligne illisible, supprimé : " + videoId);
            com.sevenz.app.OfflineStore.delete(videoId);
        }
    }

    /** Remonte au JS une erreur de LECTURE (distincte d'une erreur d'extraction). */
    // `nativeRetry` : le natif a déjà pris la main (nouvelle extraction de la
    // même piste, ou saut à la suivante si `nativeSkipped`). Le JS ne doit
    // alors PAS relancer de son côté, sous peine de double lecture.
    public static void notifyPlaybackError(String videoId, String codeName,
                                           boolean nativeRetry, boolean nativeSkipped) {
        if (instance == null) return;
        JSObject d = new JSObject();
        d.put("videoId", videoId != null ? videoId : "");
        d.put("name", codeName != null ? codeName : "");
        d.put("nativeRetry", nativeRetry);
        d.put("nativeSkipped", nativeSkipped);
        instance.notifyListeners("playbackError", d);
    }
    
    @PluginMethod
    public void skipNext(PluginCall call) {
        notifyListeners("skipNext", new JSObject());
        call.resolve();
    }
    
    @PluginMethod
    public void skipPrevious(PluginCall call) {
        notifyListeners("skipPrevious", new JSObject());
        call.resolve();
    }
    
    private static final java.util.concurrent.ThreadPoolExecutor preloadPool =
        new java.util.concurrent.ThreadPoolExecutor(2, 2, 30, java.util.concurrent.TimeUnit.SECONDS,
            new java.util.concurrent.LinkedBlockingQueue<>(6),
            new java.util.concurrent.ThreadPoolExecutor.DiscardOldestPolicy());
    static { preloadPool.allowCoreThreadTimeOut(true); }

    @PluginMethod
    public void preload(PluginCall call) {
        String videoId = call.getString("videoId");
        if (videoId == null || videoId.isEmpty()) {
            call.reject("videoId is required");
            return;
        }
        
        // Check cache first
        if (getFreshUrl(videoId) != null) {
            JSObject result = new JSObject();
            result.put("cached", true);
            result.put("videoId", videoId);
            call.resolve(result);
            return;
        }
        
        // `urgent` : le doigt vient de se poser sur ce titre, il sera sans doute joué
        // dans un instant. Les autres (titres visibles, suite de la file) passent par
        // une file bornée à 2 extractions simultanées, qui oublie les plus anciennes
        // demandes quand on fait défiler vite.
        Runnable task = () -> {
            try {
                if (getFreshUrl(videoId) != null) return;   // obtenu entre-temps
                Log.d(TAG, "Preloading track: " + videoId);
                java.util.List<String> urls = extractAudioUrls(videoId);
                if (!urls.isEmpty()) Log.d(TAG, "Preloaded URL cached for: " + videoId);
            } catch (Exception e) {
                Log.e(TAG, "Preload failed for: " + videoId, e);
            }
        };
        if (call.getBoolean("urgent", false)) new Thread(task).start();
        else preloadPool.execute(task);
        
        JSObject result = new JSObject();
        result.put("preloading", true);
        result.put("videoId", videoId);
        call.resolve(result);
    }
    
    @PluginMethod
    public void getPreloadedUrl(PluginCall call) {
        String videoId = call.getString("videoId");
        if (videoId == null || videoId.isEmpty()) {
            call.reject("videoId is required");
            return;
        }
        
        String cachedUrl = getFreshUrl(videoId);
        JSObject result = new JSObject();
        result.put("videoId", videoId);
        result.put("hasUrl", cachedUrl != null);
        if (cachedUrl != null) {
            result.put("url", cachedUrl);
        }
        call.resolve(result);
    }
    
    @PluginMethod
    public void clearPreloadCache(PluginCall call) {
        urlCache.clear();
        call.resolve();
    }
    
    @PluginMethod
    public void setCrossfade(PluginCall call) {
        int durationMs = call.getInt("durationMs", 0);
        if (durationMs < 0) durationMs = 0;
        NativeQueue.rememberCrossfade(getContext(), durationMs);

        // Mémoriser la valeur pour le prochain démarrage du service ; on ne
        // démarre pas le service juste pour ça, sinon Android 12+ tue le
        // foreground service faute d’appel immédiat à startForeground().
        AudioService.setPendingCrossfade(durationMs);

        // Si le service est déjà en vie (lecture en cours), lui transmettre
        // directement afin que le fondu s’applique au titre courant.
        if (AudioService.isRunning()) {
            Intent intent = new Intent(getContext(), AudioService.class);
            intent.putExtra("action", "com.sevenz.app.SET_CROSSFADE");
            intent.putExtra("durationMs", durationMs);
            getContext().startService(intent);
        }

        JSObject result = new JSObject();
        result.put("durationMs", durationMs);
        call.resolve(result);
    }
    
    @PluginMethod
    public void cancelCrossfade(PluginCall call) {
        if (!AudioService.isRunning()) { call.resolve(); return; }   // aucun fondu possible
        Intent intent = new Intent(getContext(), AudioService.class);
        intent.putExtra("action", "com.sevenz.app.ABORT_CROSSFADE");
        getContext().startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void loadNextTrack(PluginCall call) {
        final String videoId = call.getString("videoId");
        final String title = call.getString("title", "Unknown");
        final String artist = call.getString("artist", "Unknown Artist");
        final String thumb = call.getString("thumb", "");
        
        if (videoId == null || videoId.isEmpty()) {
            call.reject("videoId is required");
            return;
        }
        
        // Check cache first
        String cachedUrl = getFreshUrl(videoId);
        if (cachedUrl != null) {
            // Send directly to service
            Intent intent = new Intent(getContext(), AudioService.class);
            intent.putExtra("action", "com.sevenz.app.LOAD_NEXT");
            intent.putExtra("url", cachedUrl);
            intent.putExtra("videoId", videoId);
            intent.putExtra("loudnessDb", loudnessOf(videoId));
            intent.putExtra("title", title);
            intent.putExtra("artist", artist);
            intent.putExtra("thumb", thumb);
            getContext().startService(intent);
            
            JSObject result = new JSObject();
            result.put("cached", true);
            result.put("loaded", true);
            call.resolve(result);
            return;
        }
        
        // Extract URL on background thread
        final long gen = playGen.get();
        new Thread(() -> {
            try {
                java.util.List<String> urls = extractAudioUrls(videoId);

                if (!urls.isEmpty()) {
                    String audioUrl = urls.get(0);
                    putUrls(videoId, urls);   // le cache reste utile même périmé

                    // La piste courante a changé pendant l'extraction : cette
                    // « suivante » ne l'est plus, ne pas la préparer.
                    if (playGen.get() != gen) {
                        getActivity().runOnUiThread(() -> call.reject("Superseded"));
                        return;
                    }
                    
                    // Send to service
                    Intent intent = new Intent(getContext(), AudioService.class);
                    intent.putExtra("action", "com.sevenz.app.LOAD_NEXT");
                    intent.putExtra("url", audioUrl);
                    intent.putExtra("videoId", videoId);
                    intent.putExtra("loudnessDb", loudnessOf(videoId));
                    intent.putExtra("title", title);
                    intent.putExtra("artist", artist);
                    intent.putExtra("thumb", thumb);
                    getContext().startService(intent);

                    getActivity().runOnUiThread(() -> {
                        JSObject result = new JSObject();
                        result.put("loaded", true);
                        call.resolve(result);
                    });
                } else {
                    getActivity().runOnUiThread(() -> call.reject("No audio stream found"));
                }
            } catch (Exception e) {
                Log.e(TAG, "Error loading next track", e);
                getActivity().runOnUiThread(() -> call.reject("Extraction failed: " + e.getMessage()));
            }
        }).start();
    }

    /**
     * Résout un titre officiel (artiste + titre + durée) en vidéo YouTube fiable.
     * Recherche via NewPipeExtractor, score les candidats et retourne le meilleur.
     * Si fetchAudio=true, extrait également l'URL audio du meilleur candidat.
     * Cette méthode DOIT être appelée depuis l'APK Android (pas sur le web).
     */
    @PluginMethod
    public void resolveTrack(PluginCall call) {
        final String artist = call.getString("artist", "");
        final String title = call.getString("title", "");
        final Integer durationSec = call.getInt("durationSec"); // null si absent
        final boolean fetchAudio = call.getBoolean("fetchAudio", false);

        if (artist.isEmpty() || title.isEmpty()) {
            call.reject("artist and title are required");
            return;
        }

        new Thread(() -> {
            try {
                NewPipeResolver resolver = new NewPipeResolver(artist, title, durationSec);
                java.util.List<NewPipeResolver.ResolvedTrack> ranked = resolver.resolveRanked();

                if (ranked.isEmpty()) {
                    getActivity().runOnUiThread(() -> call.reject("No reliable match found"));
                    return;
                }

                // Le son d'une vidéo peut être inextractible (bloquée, « made for
                // kids »…) : on essaie alors le candidat suivant au lieu de sauter
                // le titre, dans la limite de quelques essais et de quelques secondes.
                NewPipeResolver.ResolvedTrack chosen = ranked.get(0);
                String audioUrl = null;
                Exception lastError = null;
                if (fetchAudio) {
                    long deadline = System.currentTimeMillis() + 8000;
                    for (int i = 0; i < Math.min(3, ranked.size()); i++) {
                        NewPipeResolver.ResolvedTrack candidate = ranked.get(i);
                        if (candidate.videoId == null) continue;
                        if (i > 0 && System.currentTimeMillis() > deadline) break;
                        try {
                            java.util.List<String> urls = extractAudioUrls(candidate.videoId);
                            if (!urls.isEmpty()) {
                                putUrls(candidate.videoId, urls);
                                chosen = candidate;
                                audioUrl = urls.get(0);
                                break;
                            }
                        } catch (Exception e) {
                            lastError = e;
                            Log.w(TAG, "Extraction impossible pour " + candidate.videoId + ", candidat suivant", e);
                        }
                    }
                    // Tous les essais ont planté : on échoue comme avant, le JS
                    // passe alors à la résolution par le serveur.
                    if (audioUrl == null && lastError != null) throw lastError;
                }

                final NewPipeResolver.ResolvedTrack track = chosen;
                final String finalAudioUrl = audioUrl;
                getActivity().runOnUiThread(() -> {
                    JSObject result = new JSObject();
                    result.put("videoId", track.videoId);
                    result.put("title", track.title);
                    result.put("uploader", track.uploader);
                    result.put("durationSec", track.durationSec);
                    result.put("score", track.score);
                    result.put("url", track.url);
                    if (finalAudioUrl != null) {
                        result.put("audioUrl", finalAudioUrl);
                    }
                    call.resolve(result);
                });

            } catch (Exception e) {
                Log.e(TAG, "resolveTrack failed", e);
                final String msg = e.getMessage() != null ? e.getMessage() : "Resolution failed";
                getActivity().runOnUiThread(() -> call.reject("Resolution failed: " + msg));
            }
        }).start();
    }
}