package com.sevenz.app;

import android.content.Context;
import android.os.SystemClock;

import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.C;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;

import com.sevenz.app.plugin.AudioPlayerPlugin;
import com.sevenz.app.plugin.NativeQueue;

import java.io.File;

/**
 * Cache disque des flux audio, partagé par tous les ExoPlayer du service.
 *
 * Un seul SimpleCache peut ouvrir un dossier donné : or deux lecteurs
 * coexistent pendant le fondu enchaîné. D'où ce singleton, créé à la demande
 * et jamais libéré (il vit aussi longtemps que le processus).
 *
 * Cache LRU complet plutôt que « début seulement » comme Spotify : ExoPlayer
 * remplit le cache au fil de la lecture, donc borner au début demanderait de
 * couper les requêtes à la main, alors qu'un LRU de 150 Mo garde déjà le début
 * (et le reste) des ~40 derniers titres écoutés sans aucune logique en plus.
 *
 * La clé de cache est le videoId, posée par l'appelant via
 * MediaItem.Builder#setCustomCacheKey : les URLs googlevideo changent à chaque
 * extraction et expirent, une clé par URL ne servirait jamais deux fois.
 */
@OptIn(markerClass = UnstableApi.class)
public final class AudioCache {

    private static final long MAX_BYTES = 150L * 1024 * 1024;

    private static SimpleCache cache;
    private static boolean failed = false;

    private AudioCache() {}

    static long remainingStreamBytes(String host, String contentLength, long position) {
        if (host == null || !(host.equals("googlevideo.com") || host.endsWith(".googlevideo.com"))) {
            return C.LENGTH_UNSET;
        }
        try {
            long total = Long.parseLong(contentLength);
            return position >= 0 && total > position ? total - position : C.LENGTH_UNSET;
        } catch (NumberFormatException e) {
            return C.LENGTH_UNSET;
        }
    }

    /** null si le cache n'a pas pu être créé (disque plein, dossier verrouillé…). */
    @Nullable
    private static synchronized SimpleCache get(Context context) {
        if (cache != null || failed) return cache;
        try {
            File dir = new File(context.getApplicationContext().getCacheDir(), "audio");
            cache = new SimpleCache(dir,
                new LeastRecentlyUsedCacheEvictor(MAX_BYTES),
                new StandaloneDatabaseProvider(context.getApplicationContext()));
        } catch (Throwable t) {
            // On ne réessaie pas à chaque piste : la lecture continue sans cache.
            failed = true;
            android.util.Log.w("AudioCache", "Cache audio indisponible, lecture sans cache", t);
        }
        return cache;
    }

    /**
     * Fabrique de sources pour les deux lecteurs, avec ou sans cache disque.
     */
    public static MediaSource.Factory mediaSourceFactory(Context context) {
        // Sans borne de fin, Google bride certains flux sous leur débit audio.
        // `clen` donne la taille exacte : ExoPlayer envoie ainsi un Range borné.
        DataSource.Factory upstream = new ResolvingDataSource.Factory(
            new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true),
            spec -> {
                if (spec.length != C.LENGTH_UNSET) return spec;
                long remaining = remainingStreamBytes(spec.uri.getHost(),
                    spec.uri.getQueryParameter("clen"), spec.position);
                return remaining > 0 ? spec.buildUpon().setLength(remaining).build() : spec;
            });
        // DefaultDataSource : les adresses file:// (titres téléchargés, OfflineStore) sont
        // lues directement sur le disque, sans passer par le cache ; le reste va au réseau.
        SimpleCache c = get(context);
        if (c == null) return patient(context, new DefaultMediaSourceFactory(new DefaultDataSource.Factory(context, upstream)));
        CacheDataSource.Factory dataSource = new CacheDataSource.Factory()
            .setCache(c)
            .setUpstreamDataSourceFactory(upstream)
            // Une erreur de lecture du cache (fichier abîmé) ne doit pas bloquer
            // la piste : on repasse par le réseau.
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
        return patient(context, new DefaultMediaSourceFactory(new DefaultDataSource.Factory(context, dataSource)));
    }

    /**
     * Réseau coupé (tunnel, zone blanche en courant) : ExoPlayer abandonnait le titre au bout de
     * 3 secondes, et les suivants avec lui. Tant que le téléphone n'a plus de réseau, il garde le
     * titre et réessaie toutes les 5 s au plus : la musique repart seule, au même endroit.
     * Avec du réseau, rien ne change : trois essais, puis l'adresse de secours (voir onPlayerError).
     */
    private static MediaSource.Factory patient(Context context, DefaultMediaSourceFactory factory) {
        final Context app = context.getApplicationContext();
        return factory.setLoadErrorHandlingPolicy(new DefaultLoadErrorHandlingPolicy() {
            private volatile long outSince, outSeenAt;

            @Override public long getRetryDelayMsFor(LoadErrorInfo info) {
                // Le serveur a répondu non : l'adresse est morte, inutile d'insister (voir onPlayerError).
                if (info.exception instanceof HttpDataSource.InvalidResponseCodeException) outSeenAt = 0;
                if (!NativeQueue.isOnline(app)) {
                    long now = SystemClock.elapsedRealtime();
                    if (outSeenAt == 0 || now - outSeenAt > BACK_ONLINE_MS) outSince = now;
                    outSeenAt = now;
                }
                return super.getRetryDelayMsFor(info);
            }

            @Override public int getMinimumLoadableRetryCount(int dataType) {
                long now = SystemClock.elapsedRealtime();
                // Titre touché, pas encore entendu : l'app doit répondre vite, pas attendre.
                boolean wait = outSeenAt > 0 && now - outSeenAt < BACK_ONLINE_MS
                    && now - outSince < AudioPlayerPlugin.NETWORK_PATIENCE_MS && !AudioPlayerPlugin.waitsForPick();
                return wait ? Integer.MAX_VALUE : super.getMinimumLoadableRetryCount(dataType);
            }
        });
    }

    /** Laisse passer un essai après le retour du réseau, avant de juger l'adresse mauvaise. */
    private static final long BACK_ONLINE_MS = 20_000;
}
