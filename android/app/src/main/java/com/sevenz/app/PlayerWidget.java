package com.sevenz.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.RequiresApi;

import com.bumptech.glide.Glide;
import com.bumptech.glide.request.target.CustomTarget;
import com.bumptech.glide.request.transition.Transition;

import java.io.File;
import java.io.FileOutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/**
 * Widget d'écran d'accueil : pochette, titre, artiste, précédent / lecture / suivant.
 *
 * Aucune minuterie : il n'est redessiné que quand AudioService change d'état (titre, pause,
 * pochette). Les boutons parlent directement au service, donc marchent app fermée. Le dernier
 * titre est gardé sur disque pour être réaffiché, et relancé, après un redémarrage.
 */
public class PlayerWidget extends AppWidgetProvider {

    /** Dernier titre entendu. */
    public static final class Last {
        public final String id, title, artist, thumb;
        public final long positionMs;
        Last(String id, String title, String artist, String thumb, long positionMs) {
            this.id = id; this.title = title; this.artist = artist; this.thumb = thumb;
            this.positionMs = positionMs;
        }
    }

    private enum State { PAUSED, PLAYING, LOADING, FAILED }

    // Un widget transporte ses images à travers le système, qui en limite la taille :
    // 360 px suffisent pour la plus grande pochette affichée (140 dp).
    private static final int COVER_PX = 360;

    private static State state = State.PAUSED;
    private static String shownId = "", shownTitle = "";
    // Titre annoncé pendant une recherche, avant d'être « le dernier entendu ».
    private static String pendingTitle, pendingArtist;
    private static Bitmap cover;          // déjà réduite et arrondie
    private static Bitmap coverSource;    // image dont `cover` est tirée

    static final String PREFS = "sevenz_widget";
    public static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** null si rien n'a encore été écouté. */
    public static Last last(Context c) {
        SharedPreferences p = prefs(c);
        String title = p.getString("title", "");
        if (title.isEmpty()) return null;
        String id = p.getString("id", "");
        return new Last(id, title, p.getString("artist", ""), p.getString("thumb", ""),
            id.equals(p.getString("pos_id", null)) ? p.getLong("pos", 0) : 0);
    }

    // ── Appelés par AudioService, sur le fil principal ──

    static void show(Context c, String id, String title, String artist, String thumb,
                     @Nullable Bitmap artwork, boolean playing) {
        if (title == null || title.isEmpty()) return;
        String key = id == null ? "" : id;
        State next = playing ? State.PLAYING : State.PAUSED;
        boolean newSong = !key.equals(shownId) || !title.equals(shownTitle);
        if (!newSong && next == state && artwork == coverSource) return;   // rien de visible n'a changé
        if (newSong) {
            shownId = key; shownTitle = title;
            prefs(c).edit().putString("id", key).putString("title", title)
                .putString("artist", artist == null ? "" : artist)
                .putString("thumb", thumb == null ? "" : thumb).apply();
        }
        state = next;
        pendingTitle = pendingArtist = null;
        if (ids(c).length == 0) { cover = coverSource = null; return; }   // aucun widget posé
        if (artwork != coverSource) {
            coverSource = artwork;
            cover = artwork == null ? null : rounded(artwork);
            saveCover(c, cover, thumb);
        }
        render(c);
    }

    public static void loading(Context c, String title, String artist) {
        state = State.LOADING;
        pendingTitle = title; pendingArtist = artist;
        render(c);
    }

    /** Lecture arrêtée : le dernier titre reste affiché, prêt à être relancé. */
    static void stopped(Context c) {
        if (state == State.PAUSED || state == State.FAILED) return;
        state = State.PAUSED;
        pendingTitle = pendingArtist = null;
        render(c);
    }

    public static void failed(Context c) {
        final Context app = c.getApplicationContext();
        new Handler(Looper.getMainLooper()).post(() -> {
            state = State.FAILED;
            pendingTitle = pendingArtist = null;
            render(app);
        });
    }

    /** Changement de compte : le widget redevient vide, comme avant la première écoute. */
    static void forget(Context c) {
        prefs(c).edit().remove("id").remove("title").remove("artist").remove("thumb")
            .remove("pos_id").remove("pos").remove("cover_of").apply();
        shownId = shownTitle = "";
        pendingTitle = pendingArtist = null;
        cover = coverSource = null;
        state = State.PAUSED;
        coverFile(c).delete();
        render(c);
    }

    static void savePosition(Context c, String id, long ms) {
        if (id == null || id.isEmpty()) return;
        prefs(c).edit().putString("pos_id", id).putLong("pos", Math.max(0, ms)).apply();
    }

    // ── Appelés par Android ──

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        render(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
        // Android 12+ choisit lui-même la mise en page parmi celles envoyées.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) render(c);
    }

    // ── Dessin ──

    private static int[] ids(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m == null ? new int[0] : m.getAppWidgetIds(new ComponentName(c, PlayerWidget.class));
    }

    private static void render(Context context) {
        Context c = context.getApplicationContext();
        int[] ids = ids(c);
        if (ids.length == 0) return;
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        try {
            Last last = last(c);
            if (last == null && state != State.LOADING) {
                m.updateAppWidget(ids, empty(c));
                return;
            }
            if (cover == null && last != null) restoreCover(c, last);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
                sizes.put(new SizeF(110, 48), row(c, last, false, false));
                sizes.put(new SizeF(190, 48), row(c, last, true, false));
                sizes.put(new SizeF(280, 48), row(c, last, true, true));
                sizes.put(new SizeF(146, 154), fill(c, R.layout.widget_square, last));
                sizes.put(new SizeF(250, 110), fill(c, R.layout.widget_large, last));
                sizes.put(new SizeF(146, 204), bigCover(fill(c, R.layout.widget_square, last), 100));
                sizes.put(new SizeF(330, 170), bigCover(fill(c, R.layout.widget_large, last), 140));
                m.updateAppWidget(ids, new RemoteViews(sizes));
            } else {
                for (int id : ids) {
                    Bundle o = m.getAppWidgetOptions(id);
                    // Portrait : largeur minimale, hauteur maximale annoncées par l'écran d'accueil.
                    int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 250);
                    int h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110);
                    RemoteViews v;
                    if (w >= 250 && h >= 110) v = fill(c, R.layout.widget_large, last);
                    else if (w >= 146 && h >= 154) v = fill(c, R.layout.widget_square, last);
                    else v = row(c, last, w >= 190, w >= 280);
                    m.updateAppWidget(id, v);
                }
            }
        } catch (Exception e) {
            android.util.Log.w("PlayerWidget", "Widget non mis à jour", e);
        }
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private static RemoteViews bigCover(RemoteViews v, int dp) {
        v.setViewLayoutWidth(R.id.widget_cover, dp, TypedValue.COMPLEX_UNIT_DIP);
        v.setViewLayoutHeight(R.id.widget_cover, dp, TypedValue.COMPLEX_UNIT_DIP);
        return v;
    }

    private static RemoteViews empty(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_empty);
        v.setOnClickPendingIntent(android.R.id.background, openApp(c));
        return v;
    }

    private static RemoteViews row(Context c, Last last, boolean text, boolean skips) {
        RemoteViews v = fill(c, R.layout.widget_row, last);
        v.setViewVisibility(R.id.widget_texts, text ? View.VISIBLE : View.INVISIBLE);
        v.setViewVisibility(R.id.widget_prev, skips ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.widget_next, skips ? View.VISIBLE : View.GONE);
        return v;
    }

    private static RemoteViews fill(Context c, int layout, @Nullable Last last) {
        RemoteViews v = new RemoteViews(c.getPackageName(), layout);
        String title = pendingTitle != null ? pendingTitle : last == null ? "" : last.title;
        String artist = pendingTitle != null ? pendingArtist : last == null ? "" : last.artist;
        boolean playing = state == State.PLAYING;
        // Pochette d'un autre titre : ne pas la montrer sous le nom de celui qu'on cherche.
        boolean ownCover = cover != null && (pendingTitle == null || last != null && pendingTitle.equals(last.title));

        v.setTextViewText(R.id.widget_title, title);
        v.setTextViewText(R.id.widget_artist, state == State.LOADING ? c.getString(R.string.widget_loading)
            : state == State.FAILED ? c.getString(R.string.widget_failed) : artist);
        if (ownCover) v.setImageViewBitmap(R.id.widget_cover, cover);
        else v.setImageViewResource(R.id.widget_cover, R.drawable.widget_no_cover);
        v.setContentDescription(R.id.widget_cover, c.getString(R.string.widget_open, title, artist));
        v.setImageViewResource(R.id.widget_toggle, playing ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play);
        v.setContentDescription(R.id.widget_toggle, c.getString(playing ? R.string.widget_pause : R.string.widget_play));

        v.setOnClickPendingIntent(android.R.id.background, openApp(c));
        v.setOnClickPendingIntent(R.id.widget_cover, openApp(c));
        v.setOnClickPendingIntent(R.id.widget_prev, command(c, "prev", 101));
        v.setOnClickPendingIntent(R.id.widget_toggle, command(c, "toggle", 102));
        v.setOnClickPendingIntent(R.id.widget_next, command(c, "next", 103));
        return v;
    }

    private static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 100, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    // Vers le service au premier plan : un geste sur un widget fait partie des cas où
    // Android autorise ce démarrage même app fermée.
    private static PendingIntent command(Context c, String cmd, int code) {
        Intent i = new Intent(c, AudioService.class).putExtra("action", AudioService.ACTION_WIDGET).putExtra("cmd", cmd);
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? PendingIntent.getForegroundService(c, code, i, flags)
            : PendingIntent.getService(c, code, i, flags);
    }

    // ── Pochette ──

    private static Bitmap rounded(Bitmap src) {
        int side = Math.min(src.getWidth(), src.getHeight());
        int px = Math.min(COVER_PX, side);
        Bitmap out = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        BitmapShader shader = new BitmapShader(src, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        Matrix m = new Matrix();
        float k = px / (float) side;
        // Vignettes YouTube : larges, avec la pochette au centre.
        m.setTranslate(-(src.getWidth() - side) / 2f, -(src.getHeight() - side) / 2f);
        m.postScale(k, k);
        shader.setLocalMatrix(m);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        float r = px * 0.05f;
        new Canvas(out).drawRoundRect(new RectF(0, 0, px, px), r, r, paint);
        return out;
    }

    private static File coverFile(Context c) { return new File(c.getFilesDir(), "widget-cover.png"); }

    private static void saveCover(Context context, Bitmap b, String thumb) {
        final Context c = context.getApplicationContext();
        prefs(c).edit().putString("cover_of", b == null ? "" : thumb).apply();
        if (b == null) return;
        new Thread(() -> {
            synchronized (PlayerWidget.class) {
                try (FileOutputStream out = new FileOutputStream(coverFile(c))) {
                    b.compress(Bitmap.CompressFormat.PNG, 100, out);
                } catch (Exception ignored) {}
            }
        }).start();
    }

    /** Après un redémarrage, ou widget posé alors qu'un titre était déjà passé. */
    private static void restoreCover(final Context c, final Last last) {
        if (last.thumb.isEmpty()) return;
        if (Objects.equals(last.thumb, prefs(c).getString("cover_of", ""))) {
            synchronized (PlayerWidget.class) { cover = BitmapFactory.decodeFile(coverFile(c).getPath()); }
            if (cover != null) return;
        }
        Glide.with(c).asBitmap().load(last.thumb).into(new CustomTarget<Bitmap>(COVER_PX, COVER_PX) {
            @Override public void onResourceReady(@NonNull Bitmap b, @Nullable Transition<? super Bitmap> t) {
                Last now = last(c);
                if (cover != null || now == null || !last.thumb.equals(now.thumb)) return;
                cover = rounded(b);
                saveCover(c, cover, last.thumb);
                render(c);
            }
            @Override public void onLoadCleared(@Nullable android.graphics.drawable.Drawable d) {}
        });
    }
}
