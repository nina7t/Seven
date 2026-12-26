package com.sevenz.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.drawable.Drawable;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.core.app.NotificationCompat;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media.session.MediaButtonReceiver;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.LoadControl;

import com.bumptech.glide.Glide;
import com.bumptech.glide.request.target.CustomTarget;
import com.bumptech.glide.request.transition.Transition;
import com.sevenz.app.plugin.AudioPlayerPlugin;
import com.sevenz.app.plugin.NativeQueue;

public class AudioService extends Service {
    
    private static final String CHANNEL_ID = "SevenzAudioChannel";
    private static final int NOTIFICATION_ID = 1;
    private static final String ACTION_PLAY = "com.sevenz.app.PLAY";
    private static final String ACTION_PAUSE = "com.sevenz.app.PAUSE";
    private static final String ACTION_RESUME = "com.sevenz.app.RESUME";
    private static final String ACTION_STOP = "com.sevenz.app.STOP";
    private static final String ACTION_NEXT = "com.sevenz.app.NEXT";
    private static final String ACTION_PREV = "com.sevenz.app.PREV";
    private static final String ACTION_REWIND = "com.sevenz.app.REWIND";
    private static final String ACTION_FORWARD = "com.sevenz.app.FORWARD";
    private static final String ACTION_SET_CROSSFADE = "com.sevenz.app.SET_CROSSFADE";
    private static final String ACTION_LOAD_NEXT = "com.sevenz.app.LOAD_NEXT";
    private static final String ACTION_ABORT_CROSSFADE = "com.sevenz.app.ABORT_CROSSFADE";
    private static final String ACTION_SEEK = "com.sevenz.app.SEEK";
    // Lecture lancée sans la page web (voir NativeQueue)
    public static final String ACTION_LOADING = "com.sevenz.app.LOADING";
    public static final String ACTION_LOAD_FAILED = "com.sevenz.app.LOAD_FAILED";
    public static final String ACTION_WIDGET = "com.sevenz.app.WIDGET";
    
    // ── Architecture DOUBLE LECTEUR (vrai crossfade avec chevauchement) ──
    // Deux ExoPlayer : `player` (ce qu'on entend, pilote notif/MediaSession/position)
    // et `nextPlayer` (piste suivante, préparée en avance, muette, en pause).
    //
    // Une première tentative de double lecteur avait échoué (saccades, lecteur promu
    // IDLE). Les deux causes sont traitées ici :
    //   1. FOCUS AUDIO — les deux lecteurs sont construits avec
    //      setAudioAttributes(attrs, handleAudioFocus=false) : Media3 passe alors null
    //      à son AudioFocusManager, donc aucun des deux ne demande ni n'abandonne le
    //      focus. Plus de bagarre possible, le service reste seul maître.
    //   2. SACCADES — le 2e flux se mettait à bufferiser PILE au moment du fondu, en
    //      concurrence réseau avec le 1er. `nextPlayer` est maintenant préparé
    //      REQUEST_NEXT_LEAD_MS avant l'entrée dans la fenêtre de fondu, playWhenReady
    //      à false : il a le temps de remplir son buffer au calme. Au moment du fondu
    //      il ne reste que du décodage, ce qui ne coûte quasi rien.
    //
    // Repli : si `nextPlayer` n'est pas READY à l'entrée dans la fenêtre (extraction
    // lente, réseau coupé), on retombe sur l'ancien chemin éprouvé — simple fondu de
    // sortie puis avance normale via STATE_ENDED -> JS. Jamais de blocage.
    private ExoPlayer activePlayer;  // alias du player actif (compat)

    // Lecteur de la piste suivante, préparé à l'avance et silencieux jusqu'au fondu.
    private ExoPlayer nextPlayer;
    private String nextVideoId = "";
    private String nextTitle = "";
    private String nextArtist = "";
    private String nextThumb = "";
    private float nextLoudnessDb = Float.NaN;
    private boolean nextIsFile = false;

    // true entre le démarrage du chevauchement et la promotion de nextPlayer.
    // Pendant ce laps, STATE_ENDED du lecteur sortant doit être IGNORÉ : sinon le JS
    // avancerait la file une 2e fois et relancerait la piste depuis le début.
    private boolean crossfadeRunning = false;

    private String currentVideoId = "";
    private String currentTitle = "";
    private String currentArtist = "";
    private String currentThumb = "";
    // Niveau sonore publié par YouTube pour la piste courante (NaN = inconnu).
    private float currentLoudnessDb = Float.NaN;
    private Bitmap currentArtwork = null;
    private PowerManager.WakeLock wakeLock;
    private MediaSessionCompat mediaSession;

    // Dernière position connue, mise à jour sur le main thread par updatePlaybackState().
    // Exposée au plugin (donc au JS) pour alimenter la barre de progression en natif.
    private static volatile long lastPositionMs = 0;
    private static volatile long lastDurationMs = 0;
    private static volatile boolean lastIsPlaying = false;
    private static volatile String lastVideoId = "";

    /** Titre chargé : l'app fermée puis rouverte s'y recale (vide si rien n'est chargé). */
    public static String getLastVideoId() { return lastVideoId; }
    public static double getLastPositionSec() { return lastPositionMs / 1000.0; }
    public static double getLastDurationSec() { return lastDurationMs / 1000.0; }
    public static boolean isLastPlaying() { return lastIsPlaying; }

    // État du service exposé au plugin : on évite de le démarrer sans raison
    // quand l’utilisateurice règle le crossfade avant la première lecture
    // (Android 12+ tue un foreground service lancé sans startForeground).
    private static volatile boolean serviceRunning = false;
    public static boolean isRunning() { return serviceRunning; }
    private static volatile AudioService live;
    /** Un titre est chargé (en lecture, en pause ou terminé). */
    public static boolean hasPlayer() { AudioService s = live; return s != null && s.player != null; }
    // Pour la voiture (CarSession), sur le fil principal.
    static MediaSessionCompat liveSession() { return live == null ? null : live.mediaSession; }
    static void refreshSession() { if (live != null) live.updatePlaybackState(); }
    static void resumeNow() { if (live != null) live.playOrSkip(0); }
    private static volatile int pendingCrossfadeMs = -1;
    public static void setPendingCrossfade(int ms) { pendingCrossfadeMs = ms; }

    private void applyPendingCrossfade() {
        int ms = pendingCrossfadeMs;
        if (ms >= 0) {
            pendingCrossfadeMs = -1;
            setCrossfade(ms);
        }
    }
    
    // ── Réglages de fondu (mono-lecteur) ──
    private int crossfadeDuration = 0;          // durée du fondu en ms, 0 = désactivé
    private boolean fadeOutStarted = false;      // true pendant la rampe de sortie
    private boolean nextTrackRequested = false;  // true une fois la suivante demandée au JS
    private Runnable fadeRunnable = null;        // rampe de volume en cours
    // Chaque rampe capture le numéro de génération courant ; toute annulation
    // l'incrémente, ce qui tue proprement une rampe orpheline sans avoir à comparer
    // des références de lecteurs (qui changent justement au moment de la promotion).
    private int fadeGeneration = 0;

    // Le player courant a-t-il besoin d'un fondu d'ENTRÉE quand il deviendra READY ?
    // Posé à true lors d'un playAudio() déclenché par une avance avec fondu activé.
    private boolean pendingFadeIn = false;

    // Durée du fondu d'ENTRÉE (court : démarrage doux sans retarder la lecture).
    private static final long FADE_IN_MS = 1200;

    // Pas de la rampe de volume (~25 màj/s : imperceptible à l'oreille, coût nul).
    private static final long FADE_STEP_MS = 40;

    // Demande la suivante au JS bien avant la fin : extraction NewPipe (réseau, 1-3s)
    // PUIS bufferisation du 2e lecteur. C'est cette marge qui évite les saccades.
    private static final long REQUEST_NEXT_LEAD_MS = 14000;
    private static final long CROSSFADE_CHECK_INTERVAL_MS = 300;

    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private final Handler crossfadeHandler = new Handler(Looper.getMainLooper());
    private final Handler fadeHandler = new Handler(Looper.getMainLooper());

    // ── Minuterie d'arrêt ──
    // Tenue ici : écran éteint, la page web s'endort et la sienne ne sonnait qu'au réveil.
    private static volatile long sleepAt = 0L;   // elapsedRealtime, 0 = pas de minuterie
    private final Handler sleepHandler = new Handler(Looper.getMainLooper());
    private final Runnable sleepRunnable = this::checkSleepTimer;

    /** 0 = annuler. Retenue même si rien ne joue encore. */
    public static void setSleepTimer(long ms) {
        sleepAt = ms > 0 ? android.os.SystemClock.elapsedRealtime() + ms : 0L;
        AudioService s = live;
        if (s != null) s.sleepHandler.post(s.sleepRunnable);
    }

    private void checkSleepTimer() {
        sleepHandler.removeCallbacks(sleepRunnable);
        if (sleepAt == 0L) return;
        long left = sleepAt - android.os.SystemClock.elapsedRealtime();
        if (left > 0) { sleepHandler.postDelayed(sleepRunnable, left); return; }
        sleepAt = 0L;
        android.util.Log.d("AudioService", "Minuterie d'arrêt");
        lastPauseAt = android.os.SystemClock.elapsedRealtime();
        // Entre deux titres : celui qu'on cherche ne doit pas démarrer après l'arrêt.
        if (player == null || player.getPlaybackState() == Player.STATE_ENDED
            || player.getPlaybackState() == Player.STATE_IDLE) AudioPlayerPlugin.dropPending();
        pauseAudio();
        AudioPlayerPlugin.notifyPlaybackStateChanged(false);
    }

    /** Lecture relancée : une heure passée pendant la pause ne coupe plus rien. */
    private void rearmSleepTimer() {
        if (sleepAt != 0L && sleepAt <= android.os.SystemClock.elapsedRealtime()) sleepAt = 0L;
        checkSleepTimer();
    }

    private final Runnable updateProgressRunnable = new Runnable() {
        @Override
        public void run() {
            if (player != null && player.isPlaying()) {
                capOverlongTrack();
                updatePlaybackState();
                progressHandler.postDelayed(this, 500);
            }
        }
    };

    private final Runnable crossfadeCheckRunnable = new Runnable() {
        @Override
        public void run() {
            checkCrossfadeTrigger();
            // En pause, inutile de sonder : la surveillance est relancée par
            // onIsPlayingChanged / resumeAudio dès que la lecture repart.
            if (player != null && crossfadeDuration > 0 && player.isPlaying()) {
                crossfadeHandler.postDelayed(this, CROSSFADE_CHECK_INTERVAL_MS);
            }
        }
    };
    
    @Override
    public void onCreate() {
        super.onCreate();
        serviceRunning = true;
        live = this;
        OfflineStore.init(this);
        createNotificationChannel();
        // Pas de WakeLock ici : un service créé pour rien (bouton média, reprise
        // START_STICKY) le gardait 10h. Il est pris par playAudio/resumeAudio.
        initMediaSession();
        applyPendingCrossfade();
        audioManager = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (audioManager != null) audioManager.registerAudioDeviceCallback(deviceCallback, null);
    }

    // Écouteurs retirés pendant que le son attend le réseau : Android ne prévient que si du son
    // sort. Sans ceci, la musique repartait au retour du réseau, dans le haut-parleur.
    private AudioManager audioManager;
    private final AudioDeviceCallback deviceCallback = new AudioDeviceCallback() {
        @Override
        public void onAudioDevicesRemoved(AudioDeviceInfo[] removed) {
            if (player == null || !player.getPlayWhenReady() || player.isPlaying()) return;
            for (AudioDeviceInfo d : removed) {
                if (!d.isSink() || !isHeadset(d.getType())) continue;
                lastPauseAt = android.os.SystemClock.elapsedRealtime();
                pauseAudio();
                return;
            }
        }
    };

    private static boolean isHeadset(int type) {
        switch (type) {
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:
            case AudioDeviceInfo.TYPE_USB_HEADSET:
            case AudioDeviceInfo.TYPE_HEARING_AID:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:
                return true;
            default:
                return false;
        }
    }
    
    private void initMediaSession() {
        // La voiture en tient déjà une : la même, jamais une seconde (voir CarSession).
        mediaSession = CarSession.held() != null ? CarSession.held() : new MediaSessionCompat(this, "SevenzMedia");
        forgetSent();
        // SANS ce callback, les contrôles de la notification système MediaSession
        // (lecture/pause, suivant/précédent, barre de progression sur l'écran verrouillé
        // et le volet "Contenu dynamique") n'avaient aucun effet hors de l'app.
        mediaSession.setFlags(MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS | MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS);
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            private boolean car() { return CarSession.calling(AudioService.this, mediaSession); }
            // Touche unique d'un casque : Android la comprend comme « lecture » dès que rien ne
            // s'entend. Pendant l'attente du réseau, elle doit pouvoir dire « stop ».
            @Override public boolean onMediaButtonEvent(Intent button) {
                android.view.KeyEvent key = button.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (key != null && wantsToPlay() && !player.isPlaying()
                        && (key.getKeyCode() == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                            || key.getKeyCode() == android.view.KeyEvent.KEYCODE_HEADSETHOOK)) {
                    if (key.getAction() == android.view.KeyEvent.ACTION_DOWN && key.getRepeatCount() == 0) onPause();
                    return true;
                }
                return super.onMediaButtonEvent(button);
            }
            @Override public void onPlay() { lastPauseAt = 0L; if (car()) playOrSkip(0); else resumeAudio(); }
            @Override public void onPause() {
                // Titre encore en recherche : il se chargera sans partir (voir ACTION_PLAY).
                lastPauseAt = android.os.SystemClock.elapsedRealtime();
                if (car()) CarSession.pausedWhileLoading();
                pauseAudio();
            }
            @Override public void onStop() { if (car()) NativeQueue.cancel(); stopAudio(); }
            @Override public void onSkipToNext() { if (car()) playOrSkip(1); else nextTrack(); }
            @Override public void onSkipToPrevious() { if (car()) playOrSkip(-1); else previousTrack(); }
            @Override public void onPlayFromMediaId(String id, android.os.Bundle extras) { CarSession.playItem(AudioService.this, mediaSession, id); }
            @Override public void onPlayFromSearch(String query, android.os.Bundle extras) { CarSession.playSearch(AudioService.this, mediaSession, query, extras); }
            @Override public void onFastForward() { forward(10000); }
            @Override public void onRewind() { rewind(10000); }
            @Override public void onSeekTo(long pos) { seekTo(pos); }
        });
        mediaSession.setActive(true);
    }
    
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        android.util.Log.d("AudioService", "onStartCommand called, intent=" + (intent != null ? "not null" : "null"));

        if (intent == null) {
            // Relance START_STICKY après la mort du processus : plus de lecteur,
            // rien à jouer. Ce n'est pas un startForegroundService (aucune
            // obligation de startForeground, qui serait d'ailleurs refusé en
            // arrière-plan sur Android 12+) : on s'arrête simplement, au lieu de
            // rester vivant à vide.
            android.util.Log.d("AudioService", "Intent is null, returning START_NOT_STICKY");
            if (player == null) stopSelf();
            return START_NOT_STICKY;
        }

        if (Intent.ACTION_MEDIA_BUTTON.equals(intent.getAction())) {
            if (player == null) {
                // Bouton casque/Bluetooth alors que rien ne joue : MediaButtonReceiver
                // nous a lancés via startForegroundService. Sans startForeground,
                // Android 12+ tue l'app (ForegroundServiceDidNotStartInTimeException).
                // On honore le contrat puis on s'arrête aussitôt.
                try {
                    startForeground(NOTIFICATION_ID, buildNotification());
                } catch (Exception e) {
                    android.util.Log.w("AudioService", "startForeground refusé (bouton média à vide)", e);
                }
                stopForeground(STOP_FOREGROUND_REMOVE);
                stopSelf();
                return START_NOT_STICKY;
            }
            MediaButtonReceiver.handleIntent(mediaSession, intent);
            return START_STICKY;
        }

        String action = intent.getStringExtra("action");
        if (action == null) {
            action = intent.getAction();
        }

        android.util.Log.d("AudioService", "Action received: " + action);

        if (action == null) {
            android.util.Log.d("AudioService", "Action is null, returning START_NOT_STICKY");
            return START_NOT_STICKY;
        }
        
        switch (action) {
            case ACTION_PLAY:
                AudioPlayerPlugin.playArrived();
                String url = intent.getStringExtra("url");
                String playVideoId = intent.getStringExtra("videoId");
                currentTitle = intent.getStringExtra("title");
                currentArtist = intent.getStringExtra("artist");
                currentThumb = intent.getStringExtra("thumb");
                android.util.Log.d("AudioService", "PLAY action - URL: " + (url != null ? "present (" + url.length() + " chars)" : "NULL"));
                // Seule une pause arrivée PENDANT la préparation de ce titre (extraction
                // en cours) l'empêche de démarrer. Avant, toute pause restait mémorisée :
                // pause, puis toucher un autre titre -> titre chargé mais muet, alors que
                // l'app affichait la lecture. requestedAt absent (avance native) : on joue.
                long requestedAt = intent.getLongExtra("requestedAt", 0L);
                boolean autoPlay = !(requestedAt > 0 && lastPauseAt > requestedAt);
                shouldAutoPlay = autoPlay;
                playAudio(url, playVideoId, intent.getFloatExtra("loudnessDb", Float.NaN));
                // Après playAudio(), qui remet currentVideoId à vide.
                currentVideoId = playVideoId != null ? playVideoId : "";
                long startAt = intent.getLongExtra("startAtMs", 0L);   // reprise depuis le widget
                if (startAt > 3000 && player != null) player.seekTo(startAt);
                // La page croit la lecture lancée dès que le titre est trouvé : la détromper.
                if (!autoPlay) {
                    releaseWakeLock();
                    AudioPlayerPlugin.notifyPlaybackStateChanged(false);
                }
                updatePlaybackState();   // le nouveau titre, en chargement, sans attendre le premier son
                break;
            case ACTION_PAUSE:
                android.util.Log.d("AudioService", "PAUSE action");
                // Daté, pas mémorisé : voir ACTION_PLAY (pause pendant l'extraction).
                lastPauseAt = android.os.SystemClock.elapsedRealtime();
                if (player != null) {
                    pauseAudio();
                }
                break;
            case ACTION_RESUME:
                android.util.Log.d("AudioService", "RESUME action");
                lastPauseAt = 0L;
                if (player != null) {
                    resumeAudio();
                }
                break;
            case ACTION_STOP:
                android.util.Log.d("AudioService", "STOP action");
                if (intent.getBooleanExtra("forget", false)) {
                    // Avant stopAudio(), qui remet le dernier titre sur l'écran de la voiture.
                    NativeQueue.forget(this);
                    PlayerWidget.forget(this);
                    currentVideoId = "";   // sinon stopAudio() réenregistre la position de ce titre
                }
                stopAudio();
                break;
            case ACTION_NEXT:
                android.util.Log.d("AudioService", "NEXT action");
                nextTrack();
                break;
            case ACTION_PREV:
                android.util.Log.d("AudioService", "PREV action");
                previousTrack();
                break;
            case ACTION_REWIND:
                android.util.Log.d("AudioService", "REWIND action");
                rewind(10000);
                break;
            case ACTION_FORWARD:
                android.util.Log.d("AudioService", "FORWARD action");
                forward(10000);
                break;
            case ACTION_SEEK:
                long seekMs = intent.getLongExtra("positionMs", 0);
                android.util.Log.d("AudioService", "SEEK action: " + seekMs + "ms");
                seekTo(seekMs);
                break;
            case ACTION_SET_CROSSFADE:
                int durationMs = intent.getIntExtra("durationMs", 0);
                android.util.Log.d("AudioService", "SET_CROSSFADE: " + durationMs + "ms");
                setCrossfade(durationMs);
                break;
            case ACTION_LOAD_NEXT:
                android.util.Log.d("AudioService", "LOAD_NEXT action");
                prepareNextPlayer(
                    intent.getStringExtra("url"),
                    intent.getStringExtra("videoId"),
                    intent.getStringExtra("title"),
                    intent.getStringExtra("artist"),
                    intent.getStringExtra("thumb"),
                    intent.getFloatExtra("loudnessDb", Float.NaN)
                );
                break;
            case ACTION_ABORT_CROSSFADE:
                // Le JS signale que l'utilisateur a repris la main.
                android.util.Log.d("AudioService", "ABORT_CROSSFADE action");
                abortCrossfade();
                break;
            case ACTION_LOADING:
                onLoading(intent);
                break;
            case ACTION_LOAD_FAILED:
                if (wantsToPlay()) {
                    updateNotification();   // le titre d'avant joue encore
                    updatePlaybackState();
                } else {
                    if (player == null) stopAudio();
                    else onSearchOver();
                    PlayerWidget.failed(this);
                    CarSession.failed(this);
                }
                break;
            case ACTION_WIDGET:
                onWidgetCommand(intent.getStringExtra("cmd"));
                break;
        }
        
        return START_STICKY;
    }
    
    // Titre demandé sans la page web, son pas encore trouvé : le service passe au premier
    // plan tout de suite, sinon Android le tue avant la fin de la recherche.
    private void onLoading(Intent intent) {
        if (mediaSession == null) initMediaSession();
        if (player == null) {
            currentVideoId = intent.getStringExtra("videoId");
            currentTitle = intent.getStringExtra("title");
            currentArtist = intent.getStringExtra("artist");
            currentThumb = intent.getStringExtra("thumb");
        }
        startForeground(NOTIFICATION_ID, buildNotification());
        acquireWakeLock();
        if (player == null) PlayerWidget.loading(this, currentTitle, currentArtist);
    }

    // Bouton du widget. Le service vient peut-être de naître (app fermée) : passer au
    // premier plan est obligatoire, qu'il y ait ou non quelque chose à jouer.
    private void onWidgetCommand(String cmd) {
        if (mediaSession == null) initMediaSession();
        try {
            startForeground(NOTIFICATION_ID, buildNotification());
        } catch (Exception e) {
            android.util.Log.w("AudioService", "startForeground refusé (widget)", e);
        }
        if ("toggle".equals(cmd) && wantsToPlay()) {
            lastPauseAt = android.os.SystemClock.elapsedRealtime();
            pauseAudio();
        } else {
            playOrSkip("next".equals(cmd) ? 1 : "prev".equals(cmd) ? -1 : 0);
        }
    }

    // Widget ou voiture : 0 = lecture, 1 = suivant, -1 = précédent, même si plus rien n'est chargé.
    private void playOrSkip(int step) {
        lastPauseAt = 0L;
        int state = player == null ? Player.STATE_IDLE : player.getPlaybackState();
        if (state == Player.STATE_IDLE || state == Player.STATE_ENDED) {
            if (AudioPlayerPlugin.isSearchingNext()) {   // il arrive : ne pas relancer la recherche
                if (step != 0) NativeQueue.skip(this, step);
                else resumeAudio();
            } else if (!NativeQueue.resumeLast(this, step)) {
                stopAudio();
            }
        } else if (step != 0) {
            NativeQueue.skip(this, step);
        } else {
            resumeAudio();
        }
    }

    // Single player for stable playback (crossfade disabled)
    private ExoPlayer player;
    // Set false by a PAUSE that arrives while still extracting/loading,
    // so the upcoming track doesn't auto-start once the player is ready.
    private volatile boolean shouldAutoPlay = true;
    // Titre lu depuis un fichier téléchargé, et non par le réseau.
    private boolean readingFile = false;
    // Heure (elapsedRealtime) de la dernière pause demandée par l'app ou la notification.
    private volatile long lastPauseAt = 0L;
    
    // `videoId` sert de clé au cache disque (voir AudioCache) : il faut le
    // connaître ici, avant que currentVideoId ne soit posé par l'appelant.
    private void playAudio(String url, String videoId, float loudnessDb) {
        android.util.Log.d("AudioService", "playAudio called, URL: " + (url != null ? url.substring(0, Math.min(50, url.length())) + "..." : "NULL"));

        if (url == null || url.isEmpty()) {
            android.util.Log.e("AudioService", "URL is null or empty, cannot play");
            return;
        }
        
        // stopAudio() libère la MediaSession et la met à null. Si le service est
        // réutilisé avant sa destruction effective, onCreate() n'est pas rejoué :
        // sans cette recréation, updatePlaybackState() sortirait aussitôt et la barre
        // de progression (alimentée par lastPositionMs) resterait figée à 0.
        if (mediaSession == null) initMediaSession();

        currentVideoId = "";
        readingFile = url.startsWith("file:");
        stalled = false;

        // CRITICAL: Must call startForeground within 5 seconds of service start
        // Start with placeholder notification immediately
        startForeground(NOTIFICATION_ID, buildNotification());
        android.util.Log.d("AudioService", "startForeground called immediately");
        acquireWakeLock();
        rearmSleepTimer();
        
        // Une nouvelle lecture (choix utilisateur, skip, avance de repli) invalide
        // tout chevauchement et toute piste suivante déjà préparée.
        abortCrossfade();
        cancelFade();

        // Stop any existing playback
        if (player != null) {
            player.stop();
            player.release();
        }

        // Create new player
        player = createSimpleExoPlayer();
        deadUrl = false;
        stalled = shouldAutoPlay;   // la page croit déjà à la lecture : ne lui dire que si elle s'arrête
        activePlayer = player;
        currentLoudnessDb = loudnessDb;
        setGain(player, loudnessDb);

        // Si le fondu est activé, la piste démarrera en fondu d'ENTRÉE (volume 0->1)
        // une fois READY. Sinon volume plein immédiat (comportement historique).
        boolean fadeIn = crossfadeDuration > 0 && shouldAutoPlay;
        pendingFadeIn = fadeIn;

        try {
            android.util.Log.d("AudioService", "Setting media item and preparing...");
            player.setMediaItem(buildMediaItem(url, videoId));
            setVol(player, fadeIn ? 0f : 1f);
            player.setPlayWhenReady(shouldAutoPlay);
            shouldAutoPlay = true; // consumed; default back to auto-play for the next track
            player.prepare();

            // Load artwork (updates notification when ready)
            loadArtwork(currentThumb);
            startProgressUpdates();
            // (Re)démarre la surveillance de fondu pour cette nouvelle piste.
            startCrossfadeMonitoring();

        } catch (Exception e) {
            android.util.Log.e("AudioService", "Error playing audio", e);
        }
    }
    
    @OptIn(markerClass = UnstableApi.class)
    private ExoPlayer createSimpleExoPlayer() {
        android.util.Log.d("AudioService", "Creating simple ExoPlayer");
        LoadControl loadControl = new DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                50000,  // minBufferMs : près d'une minute d'avance, pour passer un trou de réseau
                50000,  // maxBufferMs
                500,    // bufferForPlaybackMs - fast start
                1000    // bufferForPlaybackAfterRebufferMs
            )
            .build();
        
        // Référence à soi-même : permet au listener de vérifier qu'il s'agit bien
        // du player ACTIF (et pas d'un ancien player déjà retiré).
        final ExoPlayer[] selfRef = new ExoPlayer[1];
        // IMPORTANT : on NE gère PAS le focus audio explicitement (comportement
        // historique stable). `handleAudioFocus=true` faisait pauser/reprendre le
        // player tout seul sur les changements de focus -> bouton play et timeline
        // désynchronisés. Avec un seul lecteur, ce focus explicite est inutile.
        ExoPlayer.Builder builder = new ExoPlayer.Builder(this)
            .setLoadControl(loadControl);
        // Cache disque partagé : une réécoute démarre sans attendre le réseau.
        // Si le cache est indisponible, fabrique par défaut (lecture réseau seule).
        androidx.media3.exoplayer.source.MediaSource.Factory cached = AudioCache.mediaSourceFactory(this);
        if (cached != null) builder.setMediaSourceFactory(cached);
        ExoPlayer newPlayer = builder.build();
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();
        newPlayer.setAudioAttributes(audioAttributes, false);
        newPlayer.setHandleAudioBecomingNoisy(true);
        // Session audio commune aux deux lecteurs du fondu : l'égaliseur, attaché
        // à cette session, s'applique aux deux sans saut à la bascule.
        int fxSession = AudioFx.sessionId(this);
        if (fxSession != 0) {
            newPlayer.setAudioSessionId(fxSession);
            AudioFx.attach(this);
        }
        // WAKE_MODE_NETWORK pose un WakeLock CPU *et* un WifiLock. Le service
        // tenait déjà le CPU, mais rien ne gardait la radio Wi-Fi active : en
        // veille profonde, l'extraction réseau de la piste suivante pouvait
        // échouer sans bruit sur certains appareils.
        newPlayer.setWakeMode(C.WAKE_MODE_NETWORK);
        selfRef[0] = newPlayer;

        newPlayer.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (selfRef[0] != player) return; // ignore un ancien player
                android.util.Log.d("AudioService", "Playback state: " + playbackState);

                // Fondu d'ENTRÉE : la piste vient d'être bufferisée et démarre à vol 0.
                if (playbackState == Player.STATE_READY && pendingFadeIn) {
                    pendingFadeIn = false;
                    startFadeIn();
                }

                if (playbackState == Player.STATE_IDLE) {
                    boolean failed = player.getPlayerError() != null;
                    if (!failed || !wantsToPlay()) tellPageStopped();
                    // Après une erreur, la montre resterait sur « en chargement ».
                    if (failed) { updatePlaybackState(); updateNotification(); }
                }

                if (playbackState == Player.STATE_ENDED) {
                    // Chevauchement en cours : la piste sortante a fini pendant le fondu,
                    // c'est normal. La promotion est pilotée par la fin de la rampe —
                    // surtout ne pas prévenir le JS, il avancerait la file deux fois.
                    if (crossfadeRunning) {
                        android.util.Log.d("AudioService", "STATE_ENDED pendant le fondu -> ignoré");
                        return;
                    }

                    // La suivante est prête mais le fondu n'a pas pu démarrer à temps
                    // (extraction tardive) : on bascule quand même tout de suite, ce qui
                    // évite l'aller-retour réseau par le JS et donc le blanc entre titres.
                    if (nextPlayer != null && nextPlayer.getPlaybackState() == Player.STATE_READY) {
                        android.util.Log.d("AudioService", "Track ended - suivante prête, bascule directe");
                        cancelFade();
                        // Différé d'un tour de boucle : promoteNextPlayer() libère ce
                        // lecteur-ci, or on est en train d'itérer sur SES listeners.
                        crossfadeHandler.post(new Runnable() {
                            @Override public void run() { promoteNextPlayer(); }
                        });
                        return;
                    }

                    android.util.Log.d("AudioService", "Track ended - notifying JS");
                    shortenWakeLock();
                    // Le fondu de sortie a déjà ramené le volume à ~0 ; on libère la rampe.
                    cancelFade();
                    releaseNextPlayer();
                    AudioPlayerPlugin.notifyTrackEnded(getApplicationContext());
                    if (!wantsToPlay()) tellPageStopped();
                }
            }

            // Le lecteur PRINCIPAL n'avait aucun gestionnaire d'erreur : une URL
            // refusée (403 sur lien périmé) le faisait passer en STATE_IDLE et non
            // STATE_ENDED, donc le JS n'était jamais prévenu — silence définitif,
            // sans même une ligne de log.
            @Override
            public void onPlayerError(androidx.media3.common.PlaybackException error) {
                if (selfRef[0] != player) return;
                android.util.Log.e("AudioService", "Lecteur principal en erreur: "
                    + error.getErrorCodeName(), error);
                final String failedId = currentVideoId;
                final long resumeAt = Math.max(0, player.getCurrentPosition());
                PlayerWidget.savePosition(AudioService.this, failedId, resumeAt);
                // En pause : rien à réparer tout de suite, sinon la musique repartirait toute seule.
                // Le titre reste chargé, « lecture » le reprendra ici (voir resumeAudio).
                if (!player.getPlayWhenReady()) { deadUrl = isExpiredUrlError(error); return; }
                shortenWakeLock();

                // Toujours pas de réseau après une longue attente (voir AudioCache) : ce titre
                // n'y est pour rien. Il reste chargé, « lecture » le reprendra au même endroit.
                if (!readingFile && !AudioPlayerPlugin.waitsForPick() && !NativeQueue.isOnline(AudioService.this)) return;

                // Format refusé, coupure réseau... : la même extraction fournit
                // d'autres adresses (autre format, autre débit). On en essaie une
                // avant toute ré-extraction. Inutile sur un 403/410 : toutes les
                // adresses d'une extraction expirent ensemble.
                if (!isExpiredUrlError(error)) {
                    final String alt = AudioPlayerPlugin.nextAlternateUrl(failedId);
                    if (alt != null) {
                        final boolean keepPlaying = player.getPlayWhenReady();
                        final float loudness = currentLoudnessDb; // même piste, même gain
                        android.util.Log.w("AudioService", "Adresse de secours pour " + failedId);
                        // Différé : playAudio() libère ce lecteur, dont on parcourt
                        // justement les listeners.
                        crossfadeHandler.post(new Runnable() {
                            @Override public void run() {
                                if (!failedId.equals(currentVideoId)) return; // autre piste entre-temps
                                shouldAutoPlay = keepPlaying;
                                playAudio(alt, failedId, loudness);
                                currentVideoId = failedId;  // playAudio() le remet à vide
                                // Reprise au même endroit : pas de fondu d'entrée.
                                pendingFadeIn = false;
                                if (player != null) {
                                    setVol(player, 1f);
                                    if (resumeAt > 0) player.seekTo(resumeAt);
                                }
                                updatePlaybackState();
                            }
                        });
                        AudioPlayerPlugin.notifyPlaybackError(failedId, error.getErrorCodeName(),
                            true, false);
                        return;
                    }
                }

                // L'URL est probablement morte : ne pas la resservir depuis le cache.
                AudioPlayerPlugin.invalidateUrl(failedId, readingFile);
                // Reprise native (écran verrouillé, le JS dort) : 1re erreur ->
                // ré-extraction de la même piste ; 2e -> piste suivante de la file.
                int handled = AudioPlayerPlugin.retryAfterError(getApplicationContext(),
                    failedId, currentTitle, currentArtist, currentThumb, resumeAt, error.getErrorCodeName());
                if (handled != 3) AudioPlayerPlugin.notifyPlaybackError(failedId, error.getErrorCodeName(),
                    handled != 0, handled == 2);
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (selfRef[0] != player) return;
                android.util.Log.d("AudioService", "isPlaying: " + isPlaying);
                // Les deux boucles s'arrêtent d'elles-mêmes quand la lecture cesse :
                // les relancer ici couvre TOUS les chemins de reprise (notification,
                // casque, JS, promotion). Sans le startProgressUpdates(), une bascule
                // sur un lecteur pas encore "isPlaying" figeait la position remontée
                // au JS, donc la barre de progression. Les deux appels sont idempotents.
                if (isPlaying) {
                    AudioPlayerPlugin.notifyPlaybackStarted(currentVideoId);
                    startCrossfadeMonitoring();
                    startProgressUpdates();
                }
                updatePlaybackState();
                updateNotification();
                // Réseau lent : la lecture est toujours demandée. L'annoncer « en pause » à la
                // page changeait son bouton, et on ne pouvait plus mettre en pause.
                stalled = !isPlaying && wantsToPlay();
                if (!stalled) AudioPlayerPlugin.notifyPlaybackStateChanged(isPlaying);
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (selfRef[0] != player || playWhenReady) return;
                // Écouteurs débranchés : un titre encore en recherche ne doit pas partir non plus.
                if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY)
                    lastPauseAt = android.os.SystemClock.elapsedRealtime();
                tellPageStopped();
                // Écouteurs débranchés : le lecteur se met en pause seul, sans passer par pauseAudio().
                releaseWakeLock();
            }
        });

        return newPlayer;
    }

    /** La lecture est demandée et suit son cours, même si le son attend le réseau ou le titre suivant. */
    private boolean wantsToPlay() {
        return player != null && player.getPlayWhenReady()
            && (player.getPlaybackState() != Player.STATE_IDLE && player.getPlaybackState() != Player.STATE_ENDED
                || AudioPlayerPlugin.isSearchingNext());
    }

    /** Vrai si la musique est demandée mais qu'aucun son ne sort encore. */
    public static boolean isWaiting() { return lastWaiting; }
    private static volatile boolean lastWaiting = false;

    /** La recherche du titre suivant est abandonnée : ne plus annoncer un chargement. */
    public static void searchOver() {
        new Handler(Looper.getMainLooper()).post(() -> { if (live != null) live.onSearchOver(); });
    }
    private void onSearchOver() {
        if (wantsToPlay()) return;   // autre titre demandé entre-temps
        tellPageStopped();
        updatePlaybackState();
        updateNotification();
    }

    // Vrai tant que le son attend le réseau : la page croit encore à la lecture.
    private boolean stalled = false;
    private void tellPageStopped() {
        if (!stalled) return;
        stalled = false;
        AudioPlayerPlugin.notifyPlaybackStateChanged(false);
    }

    // Clé de cache = videoId + format (itag), jamais l'URL : les URLs googlevideo
    // changent à chaque extraction, une clé par URL ne resservirait jamais rien.
    // L'itag sépare les formats : une adresse de secours d'un autre format ne
    // doit jamais relire les octets mis en cache pour le premier.
    private static MediaItem buildMediaItem(String url, String videoId) {
        MediaItem.Builder b = new MediaItem.Builder().setUri(url);
        if (videoId != null && !videoId.isEmpty()) {
            String itag = queryParam(url, "itag");
            b.setCustomCacheKey(itag != null ? videoId + ":" + itag : videoId);
        }
        return b.build();
    }

    private static String queryParam(String url, String name) {
        if (url == null) return null;
        java.util.regex.Matcher m = java.util.regex.Pattern
            .compile("[?&]" + name + "=([^&]+)").matcher(url);
        return m.find() ? m.group(1) : null;
    }

    // ══════════════════════════════════════════════════════════════
    // FONDU MONO-LECTEUR (fade-out de fin + fade-in de début)
    // Toutes ces méthodes tournent sur le MAIN THREAD (handlers main looper).
    //
    // Principe : UN seul ExoPlayer. On NE joue PAS deux flux en même temps
    // (c'était la cause des saccades / du focus disputé / du "promu KO").
    //  - Quand on approche de la fin du titre : rampe de volume 1->0 (fade-out)
    //    sur la fenêtre configurée, et on demande la suivante au JS (extraction).
    //  - À STATE_ENDED : avance NORMALE (notifyTrackEnded -> playNext), fiable.
    //  - Quand le nouveau player devient READY : rampe 0->1 (fade-in court).
    // Ce n'est pas un overlap parfait mais c'est FLUIDE, STABLE, et la suivante
    // démarre TOUJOURS (on réutilise le chemin d'avance déjà éprouvé).
    // ══════════════════════════════════════════════════════════════

    private void setCrossfade(int durationMs) {
        if (durationMs < 0) durationMs = 0;
        crossfadeDuration = durationMs;
        android.util.Log.d("AudioService", "setCrossfade: " + durationMs + "ms");
        if (crossfadeDuration > 0) {
            startCrossfadeMonitoring();
        } else {
            // Désactivation : on stoppe la surveillance, on annule tout fondu en cours
            // et on REMET le volume à fond (sinon le titre courant resterait baissé).
            stopCrossfadeMonitoring();
            abortCrossfade();
            cancelFade();
            if (player != null) {
                try { setVol(player, 1f); } catch (Exception ignored) {}
            }
        }
    }

    private void startCrossfadeMonitoring() {
        crossfadeHandler.removeCallbacks(crossfadeCheckRunnable);
        if (crossfadeDuration > 0 && player != null) {
            crossfadeHandler.postDelayed(crossfadeCheckRunnable, CROSSFADE_CHECK_INTERVAL_MS);
        }
    }

    private void stopCrossfadeMonitoring() {
        crossfadeHandler.removeCallbacks(crossfadeCheckRunnable);
    }

    private void checkCrossfadeTrigger() {
        if (crossfadeDuration <= 0 || player == null) return;
        if (!player.isPlaying()) return;

        long duration = player.getDuration();
        long position = player.getCurrentPosition();
        // Durée inconnue (live / pas encore connue) -> pas de fondu possible.
        if (duration <= 0) return;

        // Clamp : sur un titre plus court que le fondu, on limite la fenêtre à la
        // moitié du titre pour ne pas fondre quasi tout le morceau.
        long effectiveCf = Math.min(crossfadeDuration, Math.max(0, duration / 2));
        if (effectiveCf <= 0) return;

        long remaining = duration - position;

        // Filet de sécurité : on est sorti de la fenêtre de fondu alors qu'une rampe
        // de sortie avait démarré (durée réévaluée par ExoPlayer, seek non passé par
        // seekTo...). Sans ça le titre resterait muet jusqu'à la fin.
        if (fadeOutStarted) {
            if (remaining > effectiveCf + 1500) cancelFadeRestoreVolume();
            return;
        }

        // 1) Demander la suivante au JS, assez tôt pour l'extraction réseau.
        //    (Le JS la met en cache via preload ; l'avance réelle reste sur trackEnded.)
        if (!nextTrackRequested && remaining <= effectiveCf + REQUEST_NEXT_LEAD_MS) {
            nextTrackRequested = true;
            android.util.Log.d("AudioService", "Fade: requesting next track (remaining=" + remaining + "ms)");
            AudioPlayerPlugin.notifyRequestNextTrack(getApplicationContext());
        }

        // 2) Entrée dans la fenêtre de fondu.
        if (remaining <= effectiveCf) {
            if (nextPlayer != null && nextPlayer.getPlaybackState() == Player.STATE_READY) {
                // Cas nominal : la suivante est bufferisée -> VRAI crossfade.
                startRealCrossfade(remaining);
            } else {
                // Repli : suivante pas prête. Simple fondu de sortie, puis avance
                // normale par STATE_ENDED -> JS (chemin historique, toujours fiable).
                android.util.Log.d("AudioService", "Fondu: suivante pas prête -> repli fondu de sortie");
                startFadeOut(remaining);
            }
        }
    }

    // ══════════════════════════════════════════════════════════════
    // 2e LECTEUR : préparation, chevauchement, promotion
    // ══════════════════════════════════════════════════════════════

    // Prépare la piste suivante dans un lecteur séparé : muet, en pause, mais en train
    // de bufferiser. Appelé bien avant la fenêtre de fondu (voir REQUEST_NEXT_LEAD_MS).
    private void prepareNextPlayer(String url, String videoId, String title, String artist, String thumb,
                                   float loudnessDb) {
        if (url == null || url.isEmpty()) {
            android.util.Log.w("AudioService", "prepareNextPlayer: URL vide, ignoré");
            return;
        }
        if (crossfadeDuration <= 0) return;            // fondu désactivé entre-temps
        if (crossfadeRunning) return;                  // chevauchement déjà en cours
        // Demande restée en attente pendant le sommeil de la page : c'est le titre en cours.
        if (videoId != null && !videoId.isEmpty() && videoId.equals(currentVideoId)) return;

        releaseNextPlayer();                           // idempotent

        nextVideoId = videoId != null ? videoId : "";
        nextIsFile = url.startsWith("file:");
        nextTitle  = title  != null ? title  : "";
        nextArtist = artist != null ? artist : "";
        nextThumb  = thumb  != null ? thumb  : "";

        try {
            final ExoPlayer np = createSimpleExoPlayer();
            nextPlayer = np;
            nextLoudnessDb = loudnessDb;
            setGain(np, loudnessDb);

            // Listener dédié au rôle "suivante" : il se neutralise tout seul dès que
            // np n'est plus nextPlayer (donc après promotion ou libération).
            np.addListener(new Player.Listener() {
                @Override
                public void onPlayerError(androidx.media3.common.PlaybackException error) {
                    if (np != nextPlayer) return;
                    android.util.Log.e("AudioService", "nextPlayer en erreur -> abandon du chevauchement", error);
                    AudioPlayerPlugin.notifyCrossfadeDebug("suivante KO -> repli");
                    // CRUCIAL : sortir du chevauchement IMMÉDIATEMENT. Si
                    // `crossfadeRunning` restait à true, le STATE_ENDED de la sortante
                    // serait avalé par sa garde, la promotion sortirait à vide, et plus
                    // aucun événement n'atteindrait le JS : la lecture s'arrêterait
                    // pour de bon. Ces lignes ne sont que des écritures de champs et un
                    // setVolume sur l'AUTRE lecteur : sans danger depuis ce callback.
                    stopFadeRamp();
                    crossfadeRunning = false;
                    fadeOutStarted = false;
                    nextTrackRequested = false;
                    pendingFadeIn = false;
                    if (player != null) {
                        try { setVol(player, 1f); } catch (Exception ignored) {}
                    }

                    // La libération, elle, est différée d'un tour de boucle : on est
                    // dans le listener de CE lecteur, et le release() d'un ExoPlayer
                    // pendant l'itération de ses propres listeners n'est pas sûr.
                    // On le détache tout de suite pour que plus personne ne l'utilise.
                    final ExoPlayer dead = np;
                    nextPlayer = null;
                    crossfadeHandler.post(new Runnable() {
                        @Override public void run() {
                            try { dead.release(); } catch (Exception ignored) {}
                        }
                    });
                }
            });

            np.setMediaItem(buildMediaItem(url, nextVideoId));
            setVol(np, 0f);            // silencieux jusqu'au fondu
            np.setPlayWhenReady(false);  // bufferise sans jouer
            np.prepare();

            android.util.Log.d("AudioService", "nextPlayer préparé: " + nextTitle);
            AudioPlayerPlugin.notifyCrossfadeDebug("suivante préparée");
        } catch (Exception e) {
            android.util.Log.e("AudioService", "prepareNextPlayer a échoué", e);
            releaseNextPlayer();
        }
    }

    // Libère le lecteur "suivante" sans toucher au lecteur courant.
    private void releaseNextPlayer() {
        if (nextPlayer == null) return;
        ExoPlayer np = nextPlayer;
        nextPlayer = null;   // mis à null AVANT release : neutralise les listeners
        try { np.stop(); } catch (Exception ignored) {}
        try { np.release(); } catch (Exception ignored) {}
        android.util.Log.d("AudioService", "nextPlayer libéré");
    }

    // Démarre le VRAI chevauchement : les deux lecteurs jouent ensemble le temps du
    // fondu, en rampes complémentaires, puis nextPlayer devient le lecteur courant.
    private void startRealCrossfade(long remainingMs) {
        if (crossfadeRunning || fadeOutStarted) return;
        if (player == null || nextPlayer == null) return;

        final ExoPlayer out = player;
        final ExoPlayer in  = nextPlayer;

        // Le fondu ne peut pas durer plus que ce qu'il reste de piste sortante.
        long dur = Math.max(500, Math.min(crossfadeDuration, remainingMs));

        crossfadeRunning = true;
        fadeOutStarted = true;  // bloque tout autre déclenchement sur cette piste

        try {
            setVol(in, 0f);
            in.play();
        } catch (Exception e) {
            android.util.Log.e("AudioService", "Impossible de démarrer la suivante -> repli", e);
            crossfadeRunning = false;
            fadeOutStarted = false;
            releaseNextPlayer();
            startFadeOut(remainingMs);
            return;
        }

        android.util.Log.d("AudioService", "VRAI crossfade sur " + dur + "ms");
        AudioPlayerPlugin.notifyCrossfadeDebug("crossfade " + (dur / 1000.0) + "s");

        startVolumeRamp(out, in, dur, new Runnable() {
            @Override public void run() { promoteNextPlayer(); }
        });
    }

    // nextPlayer devient le lecteur courant : on bascule métadonnées, notification,
    // MediaSession et position, on libère l'ancien, et on prévient le JS pour qu'il
    // avance l'index de sa file (listener `trackChanged` -> commitCrossfadeAdvance).
    private void promoteNextPlayer() {
        if (nextPlayer == null) {
            // Rien à promouvoir (suivante tombée en erreur juste avant). Si la piste
            // courante est déjà finie, personne d'autre ne préviendra le JS : on le
            // fait ici, sinon la lecture resterait muette indéfiniment.
            crossfadeRunning = false;
            if (player != null && player.getPlaybackState() == Player.STATE_ENDED) {
                android.util.Log.w("AudioService", "Promotion à vide sur piste finie -> trackEnded de secours");
                cancelFade();
                AudioPlayerPlugin.notifyTrackEnded(getApplicationContext());
            }
            return;
        }

        // Intention de lecture AVANT bascule : si quelque chose a mis la lecture en
        // pause pendant le chevauchement (casque débranché -> becomingNoisy agit
        // directement sur le lecteur, sans passer par pauseAudio), il ne faut
        // surtout pas redémarrer tout seul dans le haut-parleur.
        final boolean wasPlaying = (player == null) || player.getPlayWhenReady();

        ExoPlayer old = player;
        player = nextPlayer;
        nextPlayer = null;
        activePlayer = player;
        crossfadeRunning = false;

        // L'ancien lecteur est retiré AVANT release : son listener, qui teste
        // `selfRef[0] != player`, devient inerte et ne peut plus notifier le JS.
        if (old != null) {
            try { old.stop(); } catch (Exception ignored) {}
            try { old.release(); } catch (Exception ignored) {}
        }

        currentVideoId = nextVideoId;
        readingFile = nextIsFile;
        stalled = false;
        // La piste promue était en tête de la file native : la retirer, sinon
        // l'avance native (écran verrouillé) la rejouerait en fin de morceau.
        AudioPlayerPlugin.consumeUpcoming(currentVideoId);
        currentTitle   = nextTitle;
        currentArtist  = nextArtist;
        currentThumb   = nextThumb;
        currentLoudnessDb = nextLoudnessDb;   // le gain, lui, est déjà attaché au lecteur promu
        // On GARDE l'ancienne pochette jusqu'à l'arrivée de la nouvelle : la mettre
        // à null ferait clignoter l'écran verrouillé le temps du chargement Glide.

        try {
            setVol(player, 1f);
            if (wasPlaying) player.play();   // no-op si le chevauchement l'avait démarré
            else player.pause();             // pause externe pendant le fondu : on la respecte
        } catch (Exception ignored) {}

        // Réarme les drapeaux pour que la piste promue puisse à son tour enchaîner.
        stopFadeRamp();
        fadeOutStarted = false;
        nextTrackRequested = false;
        pendingFadeIn = false;

        android.util.Log.d("AudioService", "Promotion -> " + currentTitle);
        AudioPlayerPlugin.notifyCrossfadeDebug("bascule: " + currentTitle);

        loadArtwork(currentThumb);       // rafraîchit la notification à l'arrivée
        updatePlaybackState();
        updateNotification();
        startProgressUpdates();
        startCrossfadeMonitoring();

        // Aucun onIsPlayingChanged ne sera émis (le lecteur promu jouait déjà) :
        // il faut donc pousser l'état au JS à la main.
        AudioPlayerPlugin.notifyPlaybackStateChanged(wasPlaying);
        AudioPlayerPlugin.notifyTrackChanged(getApplicationContext(), currentVideoId);
    }

    // Abandonne un chevauchement en cours et revient proprement au lecteur courant
    // à plein volume (pause, seek, nouvelle piste choisie par l'utilisateur...).
    private void abortCrossfade() {
        stopFadeRamp();
        crossfadeRunning = false;
        releaseNextPlayer();
        // Réarmer l'état de fondu, sinon après une pause en plein chevauchement
        // fadeOutStarted resterait à true : la piste finirait sans aucun fondu ET
        // aucune suivante ne serait re-préparée pour la transition d'après.
        fadeOutStarted = false;
        nextTrackRequested = false;
        pendingFadeIn = false;
        if (player != null) {
            try { setVol(player, 1f); } catch (Exception ignored) {}
        }
    }

    // Rampe de volume DESCENDANTE sur le seul player actif, calée sur le temps
    // restant réel pour atteindre ~0 pile à la fin du titre.
    private void startFadeOut(long remainingMs) {
        if (fadeOutStarted || player == null) return;
        fadeOutStarted = true;   // NE PAS appeler cancelFade() ensuite : il remettrait
                                 // ce drapeau à false et la rampe repartirait de zéro
                                 // toutes les 300 ms (fondu inaudible + spam du JS).

        final ExoPlayer fp = player;
        float startVol;
        try { startVol = getVol(fp); } catch (Exception e) { startVol = 1f; }
        if (startVol <= 0.01f) startVol = 1f; // sécurité

        long dur = Math.max(200, remainingMs); // au moins 200ms de rampe
        android.util.Log.d("AudioService", "startFadeOut over " + dur + "ms (from vol=" + startVol + ")");
        AudioPlayerPlugin.notifyCrossfadeDebug("fade-out " + (dur / 1000.0) + "s");

        startVolumeRamp(fp, null, dur, null);
        // Pas de watchdog nécessaire : STATE_ENDED déclenche l'avance quoi qu'il arrive.
    }

    // Rampe de volume MONTANTE au démarrage d'une nouvelle piste (fade-in court).
    private void startFadeIn() {
        if (player == null) return;
        final ExoPlayer fp = player;
        android.util.Log.d("AudioService", "startFadeIn over " + FADE_IN_MS + "ms");
        AudioPlayerPlugin.notifyCrossfadeDebug("fade-in " + (FADE_IN_MS / 1000.0) + "s");

        startVolumeRamp(null, fp, FADE_IN_MS, null);
    }

    // Rampe de volume maison (Handler + horloge) plutôt que ValueAnimator :
    // ValueAnimator est soumis à l'ÉCHELLE D'ANIMATION SYSTÈME (options dev réglées
    // sur "Désactivée", mode économie de batterie sur beaucoup de ROMs) -> la durée
    // devient 0 et le fondu se transforme en coupure sèche. Un Handler ignore ça.
    //
    // UNE seule rampe pilote les DEUX lecteurs, ce qui garantit que les deux courbes
    // restent exactement complémentaires (pas de dérive entre deux timers séparés).
    //   out : volume -> 0   suivant cos(t*pi/2)
    //   in  : volume -> 1   suivant sin(t*pi/2)
    // Courbe "equal power" et non linéaire : cos²+sin²=1, donc la puissance sonore
    // totale reste constante pendant tout le fondu — c'est ce qui évite le creux
    // au milieu qu'on entend avec deux rampes linéaires.
    //
    // `out` ou `in` peut être null : fondu de sortie seul, ou d'entrée seul.
    private void startVolumeRamp(final ExoPlayer out, final ExoPlayer in,
                                 long durationMs, final Runnable onComplete) {
        stopFadeRamp();
        final long dur = Math.max(50, durationMs);
        final long startAt = android.os.SystemClock.uptimeMillis();
        final float outFrom;
        if (out != null) {
            float v;
            try { v = getVol(out); } catch (Exception e) { v = 1f; }
            outFrom = (v <= 0.01f) ? 1f : v;
        } else {
            outFrom = 1f;
        }

        // Génération capturée : toute annulation (nouvelle rampe, abandon, nouvelle
        // piste) l'incrémente et cette rampe-ci s'arrête d'elle-même au tick suivant.
        final int gen = ++fadeGeneration;

        fadeRunnable = new Runnable() {
            @Override
            public void run() {
                if (gen != fadeGeneration) return;   // rampe périmée

                float t = (android.os.SystemClock.uptimeMillis() - startAt) / (float) dur;
                if (t >= 1f) {
                    if (out != null) { try { setVol(out, 0f); } catch (Exception ignored) {} }
                    if (in  != null) { try { setVol(in, 1f);  } catch (Exception ignored) {} }
                    fadeRunnable = null;
                    if (onComplete != null) onComplete.run();
                    return;
                }

                double angle = t * Math.PI / 2.0;
                if (out != null) {
                    float v = clamp01((float) (outFrom * Math.cos(angle)));
                    try { setVol(out, v); } catch (Exception ignored) {}
                }
                if (in != null) {
                    float v = clamp01((float) Math.sin(angle));
                    try { setVol(in, v); } catch (Exception ignored) {}
                }
                fadeHandler.postDelayed(this, FADE_STEP_MS);
            }
        };
        fadeHandler.post(fadeRunnable);
    }

    // 403/410 du serveur vidéo : l'adresse a expiré (ou a été révoquée). Seule
    // une nouvelle extraction peut en fournir une valide.
    @OptIn(markerClass = UnstableApi.class)
    private static boolean isExpiredUrlError(androidx.media3.common.PlaybackException error) {
        for (Throwable c = error.getCause(); c != null; c = c.getCause()) {
            if (c instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
                int code = ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) c).responseCode;
                return code == 403 || code == 410;
            }
        }
        return false;
    }

    // ══════════════════════════════════════════════════════════════
    // VOLUME ÉGALISÉ
    // YouTube publie pour chaque vidéo son écart (loudnessDb) à sa cible de
    // -14 LUFS, la même que Spotify. On ne fait que BAISSER les titres trop
    // forts : setVolume plafonne à 1, et YouTube ne remonte pas non plus les
    // titres faibles. Tout le code du fondu manipule un volume « logique » 0..1 ;
    // setVol/getVol le convertissent avec le gain propre à chaque lecteur, si
    // bien que les rampes restent complémentaires et que le gain suit le
    // lecteur lors de la promotion.
    // ══════════════════════════════════════════════════════════════
    private final java.util.Map<ExoPlayer, Float> gains = new java.util.WeakHashMap<>();

    private static float gainFor(float loudnessDb) {
        if (Float.isNaN(loudnessDb) || !AudioPlayerPlugin.isNormalizeVolume()) return 1f;
        return (float) Math.min(1.0, Math.pow(10, -loudnessDb / 20.0));
    }

    private void setGain(ExoPlayer p, float loudnessDb) {
        if (p != null) gains.put(p, gainFor(loudnessDb));
    }

    private void setVol(ExoPlayer p, float logical) {
        if (p == null) return;
        Float g = gains.get(p);
        try { p.setVolume(clamp01(logical) * (g == null ? 1f : g)); } catch (Exception ignored) {}
    }

    private float getVol(ExoPlayer p) {
        Float g = gains.get(p);
        float raw = p.getVolume();
        return (g == null || g <= 0f) ? raw : clamp01(raw / g);
    }

    private static float clamp01(float v) {
        return v < 0f ? 0f : (v > 1f ? 1f : v);
    }

    // Arrête la rampe en cours SANS toucher aux drapeaux ni au volume atteint.
    private void stopFadeRamp() {
        fadeGeneration++;   // invalide la rampe éventuellement en vol
        if (fadeRunnable != null) {
            fadeHandler.removeCallbacks(fadeRunnable);
            fadeRunnable = null;
        }
    }

    // Annule toute rampe de volume en cours ET réarme les drapeaux de fondu.
    // À n'appeler QUE sur un vrai changement d'état (nouvelle piste, seek, stop,
    // désactivation du fondu) — jamais depuis startFadeOut/startFadeIn.
    // Ne touche PAS à nextPlayer ni à crossfadeRunning : c'est le rôle
    // d'abortCrossfade(), pour que les deux responsabilités restent séparées.
    private void cancelFade() {
        stopFadeRamp();
        fadeOutStarted = false;
        nextTrackRequested = false;
        pendingFadeIn = false;
    }

    private void loadArtwork(String thumbUrl) {
        if (thumbUrl == null || thumbUrl.isEmpty()) {
            currentArtwork = null;
            updateMediaMetadata();
            updateNotification(); // Update with placeholder
            return;
        }
        
        // Une pochette lente pouvait arriver APRÈS le passage à la piste
        // suivante et écraser la bonne : on ignore tout résultat périmé.
        final String requested = thumbUrl;
        Glide.with(getApplicationContext())
            .asBitmap()
            .load(thumbUrl)
            .into(new CustomTarget<Bitmap>() {
                @Override
                public void onResourceReady(@NonNull Bitmap resource, @Nullable Transition<? super Bitmap> transition) {
                    if (!requested.equals(currentThumb)) return;
                    currentArtwork = resource;
                    updateMediaMetadata();
                    updateNotification(); // Update with artwork
                }
                
                @Override
                public void onLoadCleared(@Nullable Drawable placeholder) {}
                
                @Override
                public void onLoadFailed(@Nullable Drawable errorDrawable) {
                    if (!requested.equals(currentThumb)) return;
                    currentArtwork = null;
                    updateMediaMetadata();
                    updateNotification(); // Update without artwork
                }
            });
    }
    
    private void startProgressUpdates() {
        progressHandler.removeCallbacks(updateProgressRunnable);
        progressHandler.post(updateProgressRunnable);
    }
    
    private void stopProgressUpdates() {
        progressHandler.removeCallbacks(updateProgressRunnable);
    }
    
    /** Durées attendues (s) par videoId, envoyées par le JS (durée Deezer du titre). */
    private static final java.util.concurrent.ConcurrentHashMap<String, Double> EXPECTED_DUR =
        new java.util.concurrent.ConcurrentHashMap<>();

    public static void setExpectedDuration(String videoId, double seconds) {
        if (videoId == null || videoId.isEmpty() || !(seconds > 0)) return;
        if (EXPECTED_DUR.size() > 300) EXPECTED_DUR.clear();
        EXPECTED_DUR.put(videoId, seconds);
    }

    private long cappedFor = -1;

    /** Fichier YouTube bien plus long que le titre (version album, silence final) : on
     *  saute à la fin réelle. Aller à la fin déclenche STATE_ENDED, donc l'avance normale. */
    private void capOverlongTrack() {
        if (player == null || currentVideoId.isEmpty()) return;
        Double exp = EXPECTED_DUR.get(currentVideoId);
        long dur = player.getDuration();
        if (exp == null || exp < 30 || dur <= 0 || dur <= (exp + 25) * 1000) return;
        if (player.getCurrentPosition() >= (exp + 1) * 1000 && cappedFor != dur + currentVideoId.hashCode()) {
            cappedFor = dur + currentVideoId.hashCode();
            android.util.Log.d("AudioService", "plafond de durée : " + currentVideoId + " " + exp + " s au lieu de " + dur / 1000 + " s");
            player.seekTo(dur);
        }
    }

    // Dernier envoi aux appareils connectés (montre, casque, voiture, écran verrouillé). La boucle
    // de progression passe deux fois par seconde : elle leur renvoyait à chaque fois le titre et la
    // pochette entière, même sans rien de neuf. On n'envoie plus que ce qui change.
    private int sentState = -1;
    private long sentActions, sentPosition, sentAt;
    private String sentMeta;
    private Bitmap sentArt;

    private void forgetSent() { sentState = -1; sentMeta = null; sentArt = null; }
    /** La voiture a écrit sur la session : le prochain envoi doit tout remettre. */
    static void sessionChanged() { if (live != null) live.forgetSent(); }

    /** Durée montrée : celle du titre, pas celle d'un fichier YouTube bien plus long. */
    private long shownDuration() {
        long dur = player == null ? 0 : Math.max(0, player.getDuration());
        Double exp = currentVideoId == null || currentVideoId.isEmpty() ? null : EXPECTED_DUR.get(currentVideoId);
        return exp != null && exp >= 30 && dur > (exp + 25) * 1000 ? (long) (exp * 1000) : dur;
    }

    private void updatePlaybackState() {
        if (mediaSession == null || player == null) return;
        
        boolean isPlaying = player.isPlaying();
        long position = player.getCurrentPosition();

        // Cache des valeurs pour le plugin/JS (lecture thread-safe via volatile)
        lastPositionMs = position;
        lastDurationMs = shownDuration();
        lastIsPlaying = isPlaying;
        lastWaiting = !isPlaying && wantsToPlay();
        lastVideoId = currentVideoId == null ? "" : currentVideoId;

        if (CarSession.announcing()) { forgetSent(); return; }

        int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING
            : lastWaiting ? PlaybackStateCompat.STATE_BUFFERING : PlaybackStateCompat.STATE_PAUSED;
        long actions = PlaybackStateCompat.ACTION_PLAY |
            PlaybackStateCompat.ACTION_PAUSE |
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
            PlaybackStateCompat.ACTION_SEEK_TO |
            PlaybackStateCompat.ACTION_FAST_FORWARD |
            PlaybackStateCompat.ACTION_REWIND |
            CarSession.actions();
        // Les appareils font avancer la position eux-mêmes : on ne corrige que si elle s'écarte.
        long now = android.os.SystemClock.elapsedRealtime();
        long shown = sentPosition + (sentState == PlaybackStateCompat.STATE_PLAYING ? now - sentAt : 0);
        if (state != sentState || actions != sentActions || Math.abs(position - shown) > 1000) {
            mediaSession.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(actions)
                .setState(state, position, isPlaying ? 1.0f : 0f)
                .build());
            sentState = state; sentActions = actions; sentPosition = position; sentAt = now;
        }
        updateMediaMetadata();
    }
    
    private void updateMediaMetadata() {
        if (mediaSession == null) return;
        if (CarSession.announcing()) { forgetSent(); return; }
        
        String title = currentTitle != null ? currentTitle : "Sevenz";
        String artist = currentArtist != null ? currentArtist : "Unknown";
        long duration = shownDuration();
        String meta = title + '\n' + artist + '\n' + duration;
        if (meta.equals(sentMeta) && currentArtwork == sentArt) return;
        sentMeta = meta;
        sentArt = currentArtwork;

        MediaMetadataCompat.Builder metadataBuilder = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
        
        if (currentArtwork != null) {
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, currentArtwork);
            metadataBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, currentArtwork);
        }
        
        mediaSession.setMetadata(metadataBuilder.build());
    }
    
    // Écouteurs, montre, notification, écran verrouillé. Téléphone en poche, la page web dort
    // ou a été fermée : l'ordre lui était envoyé à elle seule et se perdait. skip() ne le lui
    // confie que si elle répond, sinon le téléphone change de titre lui-même.
    private void nextTrack() { NativeQueue.skip(this, 1); }

    private void previousTrack() { NativeQueue.skip(this, -1); }
    
    // Un seek manuel pendant un fade-out doit annuler la rampe et restaurer le volume,
    // sinon l'utilisateur reviendrait en arrière sur un son baissé/muet.
    private void cancelFadeRestoreVolume() {
        if (crossfadeRunning) {
            // Chevauchement réellement en cours : la position change sous nos pieds,
            // on l'abandonne complètement.
            abortCrossfade();
        } else {
            // Simple rampe (ou rien) : on l'annule SANS toucher à nextPlayer. Le
            // détruire à chaque ±10s gâcherait les 14s de marge de préparation et
            // ferait retomber la transition suivante sur le repli.
            stopFadeRamp();
            fadeOutStarted = false;
            pendingFadeIn = false;
            if (nextPlayer == null) nextTrackRequested = false;
        }
        if (player != null) {
            try { setVol(player, 1f); } catch (Exception ignored) {}
        }
    }

    private void rewind(long ms) {
        if (player != null) {
            cancelFadeRestoreVolume();
            long newPos = Math.max(0, player.getCurrentPosition() - ms);
            player.seekTo(newPos);
            updatePlaybackState();
            updateNotification();
        }
    }

    private void forward(long ms) {
        if (player != null) {
            cancelFadeRestoreVolume();
            long newPos = Math.min(player.getDuration(), player.getCurrentPosition() + ms);
            player.seekTo(newPos);
            updatePlaybackState();
            updateNotification();
        }
    }

    private void seekTo(long ms) {
        if (player != null) {
            cancelFadeRestoreVolume();
            long dur = player.getDuration();
            long target = ms < 0 ? 0 : (dur > 0 ? Math.min(dur, ms) : ms);
            player.seekTo(target);
            updatePlaybackState();
            updateNotification();
        }
    }

    private void pauseAudio() {
        // Pendant un chevauchement, `player` est encore la piste SORTANTE : la mettre
        // seule en pause laisserait la piste entrante jouer toute seule. On abandonne
        // donc le chevauchement (retour au lecteur courant à plein volume) avant.
        if (crossfadeRunning) abortCrossfade();
        if (player != null) {
            player.pause();
            PlayerWidget.savePosition(this, currentVideoId, player.getCurrentPosition());
            stopProgressUpdates();
            updatePlaybackState();
            updateNotification();
        }
        // En pause, rien ne justifie de garder le CPU éveillé.
        releaseWakeLock();
    }

    // Adresse refusée pendant une pause (changement de réseau, longue attente).
    private boolean deadUrl = false;

    /** « Lecture » sur une adresse morte : en chercher une neuve tout de suite, au même endroit,
     *  au lieu de redemander l'ancienne plusieurs fois. */
    private boolean findAnotherUrl() {
        deadUrl = false;
        player.play();   // la demande est notée, le son viendra du nouveau lecteur
        AudioPlayerPlugin.invalidateUrl(currentVideoId, readingFile);
        if (AudioPlayerPlugin.retryAfterError(getApplicationContext(), currentVideoId, currentTitle,
                currentArtist, currentThumb, Math.max(0, player.getCurrentPosition()), "HTTP") == 0) return false;
        shortenWakeLock();
        stalled = true;
        updatePlaybackState();
        updateNotification();
        return true;
    }

    private void resumeAudio() {
        if (player != null) {
            acquireWakeLock();
            rearmSleepTimer();
            // Titre fini, ou arrêté sur une coupure de réseau : play() seul n'y fait rien.
            int state = player.getPlaybackState();
            if (state == Player.STATE_ENDED || state == Player.STATE_IDLE) {
                if (AudioPlayerPlugin.isSearchingNext()) {   // la suite arrive : ne pas rejouer celui-ci
                    shortenWakeLock();
                    player.play();   // sans effet sur un titre fini, mais la demande est notée
                    stalled = true;
                    updatePlaybackState();
                    updateNotification();
                    return;
                }
                if (state == Player.STATE_ENDED) player.seekTo(0);
                else if (deadUrl && findAnotherUrl()) return;
                else player.prepare();
            }
            player.play();
            startProgressUpdates();
            updatePlaybackState();
            updateNotification();
        }
    }
    
    private void stopAudio() {
        stopProgressUpdates();
        stopCrossfadeMonitoring();
        cancelFade();
        crossfadeRunning = false;
        releaseNextPlayer();
        lastIsPlaying = false;
        lastPositionMs = 0;
        lastWaiting = false;
        lastDurationMs = 0;   // plus rien de chargé : l'app rouverte relancera le titre elle-même
        lastVideoId = "";

        if (player != null) {
            PlayerWidget.savePosition(this, currentVideoId, player.getCurrentPosition());
            player.stop();
            player.release();
            player = null;
        }
        PlayerWidget.stopped(this);
        // Plus aucun lecteur sur la session : les effets sont libérés, le réglage
        // reste mémorisé pour la prochaine lecture.
        AudioFx.release();

        if (mediaSession != null) {
            if (!CarSession.keep(this, mediaSession)) {
                mediaSession.setActive(false);
                mediaSession.release();
            }
            mediaSession = null;
        }
        currentArtwork = null;
        releaseWakeLock();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    
    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Sevenz Audio",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Audio playback controls");
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
    
    private Notification buildNotification() {
        boolean isPlaying = wantsToPlay();
        
        // Intent to open app when notification is clicked
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPendingIntent = PendingIntent.getActivity(
            this, 0, openIntent, PendingIntent.FLAG_IMMUTABLE
        );
        
        // Previous action
        Intent prevIntent = new Intent(this, AudioService.class);
        prevIntent.putExtra("action", ACTION_PREV);
        PendingIntent prevPendingIntent = PendingIntent.getService(
            this, 1, prevIntent, PendingIntent.FLAG_IMMUTABLE
        );

        // Rewind 10s action
        Intent rewindIntent = new Intent(this, AudioService.class);
        rewindIntent.putExtra("action", ACTION_REWIND);
        PendingIntent rewindPendingIntent = PendingIntent.getService(
            this, 2, rewindIntent, PendingIntent.FLAG_IMMUTABLE
        );

        // Play/Pause action
        String playPauseAction = isPlaying ? ACTION_PAUSE : ACTION_RESUME;
        int playPauseIcon = isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play;
        Intent playPauseIntent = new Intent(this, AudioService.class);
        playPauseIntent.putExtra("action", playPauseAction);
        PendingIntent playPausePendingIntent = PendingIntent.getService(
            this, 3, playPauseIntent, PendingIntent.FLAG_IMMUTABLE
        );

        // Forward 10s action
        Intent forwardIntent = new Intent(this, AudioService.class);
        forwardIntent.putExtra("action", ACTION_FORWARD);
        PendingIntent forwardPendingIntent = PendingIntent.getService(
            this, 4, forwardIntent, PendingIntent.FLAG_IMMUTABLE
        );

        // Next action
        Intent nextIntent = new Intent(this, AudioService.class);
        nextIntent.putExtra("action", ACTION_NEXT);
        PendingIntent nextPendingIntent = PendingIntent.getService(
            this, 5, nextIntent, PendingIntent.FLAG_IMMUTABLE
        );
        
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(currentTitle != null ? currentTitle : "Sevenz")
            .setContentText(currentArtist != null ? currentArtist : "Playing...")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setLargeIcon(currentArtwork)
            .setContentIntent(openPendingIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_previous, "Previous", prevPendingIntent)
            .addAction(android.R.drawable.ic_media_rew, "-10s", rewindPendingIntent)
            .addAction(playPauseIcon, isPlaying ? "Pause" : "Play", playPausePendingIntent)
            .addAction(android.R.drawable.ic_media_ff, "+10s", forwardPendingIntent)
            .addAction(android.R.drawable.ic_media_next, "Next", nextPendingIntent);

        // mediaSession peut être null si une notification est reconstruite après
        // stopAudio()/onDestroy() (race avec le runnable de progression) -> évite un NPE.
        androidx.media.app.NotificationCompat.MediaStyle mediaStyle =
            new androidx.media.app.NotificationCompat.MediaStyle()
                .setShowActionsInCompactView(0, 2, 4);
        if (mediaSession != null) {
            mediaStyle.setMediaSession(mediaSession.getSessionToken());
        }
        builder.setStyle(mediaStyle);

        return builder.build();
    }
    
    private void updateNotification() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) {
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
        if (player != null) {
            PlayerWidget.show(this, currentVideoId, currentTitle, currentArtist, currentThumb,
                currentArtwork, player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED);
        }
    }
    
    // Idempotent : un seul WakeLock, réutilisé, jamais empilé (non compté).
    private void acquireWakeLock() {
        if (wakeLock == null) {
            PowerManager powerManager = (PowerManager) getSystemService(POWER_SERVICE);
            if (powerManager == null) return;
            wakeLock = powerManager.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "Sevenz:AudioWakeLock"
            );
            wakeLock.setReferenceCounted(false);
        }
        // Repris même s'il est déjà tenu : shortenWakeLock() a pu en réduire la durée.
        wakeLock.acquire(10 * 60 * 60 * 1000L); // 10 hours max
    }

    // Titre fini ou en erreur : le temps de trouver la suite, réseau coupé compris, puis le
    // téléphone peut dormir. Sans suite, il restait éveillé jusqu'à 10 h.
    private void shortenWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.acquire(AudioPlayerPlugin.NETWORK_PATIENCE_MS + 60_000L);
    }
    
    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
    }
    
    @Override
    public void onDestroy() {
        sleepHandler.removeCallbacks(sleepRunnable);
        if (audioManager != null) audioManager.unregisterAudioDeviceCallback(deviceCallback);
        lastIsPlaying = false;
        lastWaiting = false;
        lastPositionMs = 0;
        lastDurationMs = 0;
        lastVideoId = "";
        stopProgressUpdates();
        stopCrossfadeMonitoring();
        cancelFade();
        crossfadeRunning = false;
        releaseNextPlayer();

        if (player != null) {
            PlayerWidget.savePosition(this, currentVideoId, player.getCurrentPosition());
            player.release();
            player = null;
        }
        PlayerWidget.stopped(this);
        AudioFx.release();

        if (mediaSession != null) {
            if (!CarSession.keep(this, mediaSession)) {
                mediaSession.setActive(false);
                mediaSession.release();
            }
            mediaSession = null;
        }
        releaseWakeLock();
        serviceRunning = false;
        live = null;
        super.onDestroy();
    }
    
    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
    
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // User swiped the app away — keep audio playing in the background.
        // The foreground service is explicitly designed for this: do NOT stop audio here.
        android.util.Log.d("AudioService", "onTaskRemoved — keeping audio alive");
    }
}