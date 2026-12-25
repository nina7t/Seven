package com.sevenz.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.ParcelFileDescriptor;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;

import com.bumptech.glide.Glide;

import java.io.File;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * Pochettes pour l'écran de la voiture : Android Auto n'affiche que des images servies par
 * le téléphone, pas des adresses web. Réservé aux mêmes clients que la bibliothèque, et aux
 * serveurs de pochettes connus : ce n'est pas un passe-plat vers n'importe quelle adresse.
 */
public class ArtProvider extends ContentProvider {

    private static final String[] HOSTS = { ".ytimg.com", ".dzcdn.net", ".ggpht.com", ".googleusercontent.com" };

    static Uri uriOf(String url) {
        if (!known(url)) return null;
        String path = Base64.encodeToString(url.getBytes(StandardCharsets.UTF_8), Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        return Uri.parse("content://com.sevenz.app.art/" + path);
    }

    private static boolean known(String url) {
        if (url == null || !url.startsWith("https://")) return false;
        String host = Uri.parse(url).getHost();
        if (host != null) for (String h : HOSTS) if (host.endsWith(h)) return true;
        return false;
    }

    @Override
    public ParcelFileDescriptor openFile(@NonNull Uri uri, @NonNull String mode) throws FileNotFoundException {
        if (!"r".equals(mode) || !CarClients.allowed(getContext(), getCallingPackage(), Binder.getCallingUid())) {
            throw new SecurityException("Accès réservé à la voiture");
        }
        try {
            String url = new String(Base64.decode(uri.getLastPathSegment(), Base64.URL_SAFE), StandardCharsets.UTF_8);
            if (!known(url)) throw new FileNotFoundException("Adresse inconnue");
            File f = Glide.with(getContext().getApplicationContext()).asFile().load(url).submit().get(10, TimeUnit.SECONDS);
            return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
        } catch (FileNotFoundException e) {
            throw e;
        } catch (Exception e) {
            throw new FileNotFoundException("Pochette indisponible");
        }
    }

    @Override public boolean onCreate() { return true; }
    @Override public String getType(@NonNull Uri uri) { return "image/jpeg"; }
    @Override public Cursor query(@NonNull Uri u, @Nullable String[] p, @Nullable String s, @Nullable String[] a, @Nullable String o) { return null; }
    @Override public Uri insert(@NonNull Uri uri, @Nullable ContentValues v) { return null; }
    @Override public int delete(@NonNull Uri uri, @Nullable String s, @Nullable String[] a) { return 0; }
    @Override public int update(@NonNull Uri uri, @Nullable ContentValues v, @Nullable String s, @Nullable String[] a) { return 0; }
}
