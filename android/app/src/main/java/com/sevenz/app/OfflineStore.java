package com.sevenz.app;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * Titres téléchargés pour l'écoute hors ligne : un fichier audio par vidéo,
 * dans le stockage privé de l'appli (files/offline/<videoId>.audio).
 *
 * Contrairement à AudioCache (LRU de 150 Mo qui s'efface tout seul), rien ici
 * n'est jamais supprimé sans demande explicite. Le fichier garde le format de
 * l'extraction (opus/webm ou m4a) : ExoPlayer reconnaît le conteneur au contenu,
 * l'extension ne sert à rien.
 *
 * La lecture n'a rien à savoir de ce module : AudioPlayerPlugin.getFreshUrl()
 * renvoie l'adresse file:// d'un titre téléchargé avant toute adresse réseau,
 * donc le toucher, l'enchaînement écran verrouillé et le préchargement en
 * profitent sans code de plus.
 */
public final class OfflineStore {

    private static volatile File dir;
    private static final Pattern VIDEO_ID = Pattern.compile("[A-Za-z0-9_-]{6,20}");
    // Morceaux bornés : sans fin de plage, googlevideo bride le débit (voir AudioCache).
    private static final long CHUNK = 4L * 1024 * 1024;

    private static final OkHttpClient http = new OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build();

    private OfflineStore() {}

    /** Appelé par le plugin et par le service : celui qui démarre en premier pose le dossier. */
    public static void init(Context context) {
        if (dir != null) return;
        File d = new File(context.getApplicationContext().getFilesDir(), "offline");
        if (!d.exists()) d.mkdirs();
        dir = d;
    }

    private static File fileFor(String videoId) {
        if (dir == null || videoId == null || !VIDEO_ID.matcher(videoId).matches()) return null;
        return new File(dir, videoId + ".audio");
    }

    /** Adresse file:// du titre téléchargé, ou null. */
    public static String localUri(String videoId) {
        File f = fileFor(videoId);
        return f != null && f.isFile() && f.length() > 0 ? android.net.Uri.fromFile(f).toString() : null;
    }

    public static boolean isLocalUri(String url) {
        return url != null && url.startsWith("file:");
    }

    public static boolean delete(String videoId) {
        File f = fileFor(videoId);
        return f != null && (!f.exists() || f.delete());
    }

    /** [videoId, taille] de chaque titre téléchargé. */
    public static java.util.List<Object[]> list() {
        java.util.List<Object[]> out = new java.util.ArrayList<>();
        File[] files = dir == null ? null : dir.listFiles();
        if (files == null) return out;
        for (File f : files) {
            String n = f.getName();
            if (!n.endsWith(".audio")) continue;   // .part : téléchargement interrompu
            out.add(new Object[] { n.substring(0, n.length() - 6), f.length() });
        }
        return out;
    }

    /**
     * Télécharge le flux `url` pour `videoId`. Écrit dans un .part renommé à la
     * fin : un téléchargement coupé (réseau, appli tuée) ne laisse jamais un
     * fichier tronqué que la lecture prendrait pour bon. Renvoie la taille.
     */
    public static long download(String videoId, String url) throws IOException {
        File target = fileFor(videoId);
        if (target == null) throw new IOException("Identifiant invalide");
        if (target.isFile() && target.length() > 0) return target.length();
        File part = new File(target.getPath() + ".part");
        long total = -1;
        try {
            String clen = android.net.Uri.parse(url).getQueryParameter("clen");
            if (clen != null) total = Long.parseLong(clen);
        } catch (Exception ignored) {}

        long pos = 0;
        try (FileOutputStream out = new FileOutputStream(part, false)) {
            byte[] buf = new byte[64 * 1024];
            while (total < 0 || pos < total) {
                long end = total > 0 ? Math.min(total, pos + CHUNK) - 1 : pos + CHUNK - 1;
                Request req = new Request.Builder().url(url)
                    .header("Range", "bytes=" + pos + "-" + end).build();
                try (Response res = http.newCall(req).execute()) {
                    if (res.code() == 416 && total < 0 && pos > 0) break;   // fin atteinte
                    if (!res.isSuccessful() || res.body() == null) {
                        throw new IOException("HTTP " + res.code());
                    }
                    if (total < 0) total = totalFromContentRange(res.header("Content-Range"));
                    long got = 0;
                    try (InputStream in = res.body().byteStream()) {
                        int n;
                        while ((n = in.read(buf)) > 0) { out.write(buf, 0, n); got += n; }
                    }
                    pos += got;
                    // Réponse 200 (plage ignorée) : le fichier entier vient d'arriver.
                    if (res.code() == 200) { total = pos; break; }
                    if (got == 0) break;
                }
            }
        } catch (IOException e) {
            part.delete();
            throw e;
        }
        if (pos == 0 || (total > 0 && pos != total)) {
            part.delete();
            throw new IOException("Téléchargement incomplet (" + pos + "/" + total + ")");
        }
        if (!part.renameTo(target)) {
            part.delete();
            throw new IOException("Écriture impossible");
        }
        return pos;
    }

    private static long totalFromContentRange(String h) {
        // « bytes 0-4194303/5123456 »
        if (h == null) return -1;
        int slash = h.lastIndexOf('/');
        try { return slash > 0 ? Long.parseLong(h.substring(slash + 1).trim()) : -1; }
        catch (NumberFormatException e) { return -1; }
    }
}
