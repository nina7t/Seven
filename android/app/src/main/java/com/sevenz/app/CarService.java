package com.sevenz.app;

import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.MediaDescriptionCompat;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media.MediaBrowserServiceCompat;
import androidx.media.utils.MediaConstants;

import com.sevenz.app.plugin.SongQueue.Song;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Bibliothèque montrée par Android Auto : récents, titres likés, playlists, téléchargements.
 * Lue sur disque (résumé envoyé par la page web), donc disponible app fermée. Ce service ne
 * joue rien : il transmet les demandes à CarSession, et la lecture reste à AudioService.
 */
public class CarService extends MediaBrowserServiceCompat {

    private static final String TAG = "CarService", FILE = "library.json", ROOT = "root", PLAYLISTS = "playlists";
    private static final ExecutorService io = Executors.newSingleThreadExecutor();
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static CarService live;

    // ── Bibliothèque ──

    private static SongLibrary cached;
    private static long cachedAt;

    /** Résumé envoyé par la page. */
    public static void saveLibrary(Context context, String json) {
        final Context app = context.getApplicationContext();
        io.execute(() -> {
            if (!SmallFile.write(new File(app.getFilesDir(), FILE), json)) return;
            main.post(() -> {
                if (live == null) return;
                for (String id : new String[]{ ROOT, SongLibrary.RECENT, SongLibrary.LIKED, PLAYLISTS, SongLibrary.OFFLINE }) {
                    live.notifyChildrenChanged(id);
                }
            });
        });
    }

    /** Répond sur le fil principal ; null si l'app n'a encore rien envoyé. */
    static void withLibrary(Context context, Consumer<SongLibrary> then) {
        final Context app = context.getApplicationContext();
        io.execute(() -> {
            SongLibrary l = load(app);
            main.post(() -> then.accept(l));
        });
    }

    // Sur `io` seulement.
    private static SongLibrary load(Context app) {
        File f = new File(app.getFilesDir(), FILE);
        if (cached == null || cachedAt != f.lastModified()) {
            cachedAt = f.lastModified();
            cached = parse(app, SmallFile.read(f));
        }
        return cached;
    }

    private static SongLibrary parse(Context app, String json) {
        if (json == null) return null;
        try {
            JSONObject o = new JSONObject(json);
            JSONArray a = o.getJSONArray("tracks");
            List<Song> all = new ArrayList<>(a.length());
            for (int i = 0; i < a.length(); i++) {
                JSONObject t = a.getJSONObject(i);
                all.add(new Song(t.optString("id"), t.optString("title"), t.optString("artist"), t.optString("thumb"), t.optInt("dur")));
            }
            List<SongLibrary.Section> sections = new ArrayList<>();
            sections.add(new SongLibrary.Section(SongLibrary.RECENT, app.getString(R.string.car_recent), pick(all, o.optJSONArray("recent"))));
            sections.add(new SongLibrary.Section(SongLibrary.LIKED, app.getString(R.string.car_liked), pick(all, o.optJSONArray("liked"))));
            // Le dossier fait foi : un fichier a pu être retiré depuis.
            OfflineStore.init(app);
            List<Song> offline = new ArrayList<>();
            for (Song s : pick(all, o.optJSONArray("offline"))) if (OfflineStore.localUri(s.id) != null) offline.add(s);
            sections.add(new SongLibrary.Section(SongLibrary.OFFLINE, app.getString(R.string.car_offline_tab), offline));
            JSONArray p = o.optJSONArray("playlists");
            for (int i = 0; p != null && i < p.length(); i++) {
                JSONObject pl = p.getJSONObject(i);
                sections.add(new SongLibrary.Section(SongLibrary.PLAYLIST + pl.optString("id"), pl.optString("name"), pick(all, pl.optJSONArray("tracks"))));
            }
            return new SongLibrary(sections);
        } catch (Exception e) {
            Log.w(TAG, "Bibliothèque illisible", e);
            return null;
        }
    }

    private static List<Song> pick(List<Song> all, JSONArray places) {
        List<Song> out = new ArrayList<>();
        for (int i = 0; places != null && i < places.length(); i++) {
            int n = places.optInt(i, -1);
            if (n >= 0 && n < all.size()) out.add(all.get(n));
        }
        return out;
    }

    // ── Service ──

    @Override public void onCreate() { super.onCreate(); live = this; }

    @Override
    public void onDestroy() {
        live = null;
        CarSession.detach();
        super.onDestroy();
    }

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String client, int uid, @Nullable Bundle hints) {
        if (!CarClients.allowed(this, client, uid)) {
            Log.i(TAG, "Accès refusé à " + client);
            return null;
        }
        // Racines spéciales (reprise, suggestions) : pas proposées, et surtout pas fabriquées.
        if (hints != null && (hints.getBoolean(BrowserRoot.EXTRA_RECENT) || hints.getBoolean(BrowserRoot.EXTRA_SUGGESTED))) return null;
        // Après la réponse : posé pendant, le client serait prévenu deux fois de la connexion.
        main.post(() -> { if (live == this && getSessionToken() == null) setSessionToken(CarSession.attach(this)); });
        Bundle style = new Bundle();
        style.putBoolean(MediaConstants.BROWSER_SERVICE_EXTRAS_KEY_SEARCH_SUPPORTED, true);
        style.putInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_PLAYABLE, MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM);
        style.putInt(MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_BROWSABLE, MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM);
        return new BrowserRoot(ROOT, style);
    }

    @Override
    public void onLoadChildren(@NonNull String parent, @NonNull Result<List<MediaItem>> result) {
        result.detach();
        withLibrary(this, library -> result.sendResult(library == null ? new ArrayList<>() : children(library, parent)));
    }

    @Override
    public void onSearch(@NonNull String query, Bundle extras, @NonNull Result<List<MediaItem>> result) {
        result.detach();
        withLibrary(this, library -> result.sendResult(library == null ? new ArrayList<>() : songs(library.search(query))));
    }

    private List<MediaItem> children(SongLibrary library, String parent) {
        List<MediaItem> out = new ArrayList<>();
        if (ROOT.equals(parent)) {
            // Quatre onglets : c'est le maximum d'Android Auto.
            out.add(tab(SongLibrary.RECENT, R.string.car_recent, "ic_car_recent"));
            out.add(tab(SongLibrary.LIKED, R.string.car_liked, "ic_car_liked"));
            out.add(tab(PLAYLISTS, R.string.car_playlists, "ic_car_playlists"));
            out.add(tab(SongLibrary.OFFLINE, R.string.car_offline_tab, "ic_car_offline"));
        } else if (PLAYLISTS.equals(parent)) {
            for (SongLibrary.Section s : library.playlists()) {
                if (s.songs.isEmpty()) continue;
                int n = s.songs.size();
                out.add(new MediaItem(new MediaDescriptionCompat.Builder().setMediaId(s.id).setTitle(s.name)
                    .setSubtitle(getResources().getQuantityString(R.plurals.car_songs, n, n))
                    .setIconUri(ArtProvider.uriOf(s.songs.get(0).thumb)).build(), MediaItem.FLAG_BROWSABLE));
            }
        } else {
            SongLibrary.Section s = library.section(parent);
            if (s != null) return songs(s);
        }
        return out;
    }

    private static List<MediaItem> songs(SongLibrary.Section s) {
        List<MediaItem> out = new ArrayList<>();
        for (int i = 0; i < s.songs.size(); i++) {
            Song t = s.songs.get(i);
            out.add(new MediaItem(new MediaDescriptionCompat.Builder().setMediaId(s.itemId(i)).setTitle(t.title)
                .setSubtitle(t.artist).setIconUri(ArtProvider.uriOf(t.thumb)).build(), MediaItem.FLAG_PLAYABLE));
        }
        return out;
    }

    private MediaItem tab(String id, int name, String icon) {
        return new MediaItem(new MediaDescriptionCompat.Builder().setMediaId(id).setTitle(getString(name))
            .setIconUri(Uri.parse("android.resource://" + getPackageName() + "/drawable/" + icon)).build(), MediaItem.FLAG_BROWSABLE);
    }
}
