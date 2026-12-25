package com.sevenz.app.plugin;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;
import androidx.lifecycle.Lifecycle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Mises à jour à distance.
 *  - code web (stage / activate / rollback) : même contrat que LiveUpdatePlugin.swift ;
 *    Capacitor recharge au démarrage le dossier mémorisé dans ses préférences ;
 *  - application (installApk) : télécharge l'APK, vérifie son empreinte, puis ouvre
 *    l'installateur d'Android. Android refuse de lui-même un APK signé avec une autre clé.
 */
@CapacitorPlugin(name = "LiveUpdate")
public class LiveUpdatePlugin extends Plugin {
    // Un seul travail à la fois : deux vérifications simultanées écriraient au même endroit.
    private static final ExecutorService worker = Executors.newSingleThreadExecutor();

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
    }

    private static WebSnapshots snapshots(Context c) {
        return new WebSnapshots(new File(c.getNoBackupFilesDir(), "web_snapshots"));
    }

    /**
     * À appeler AVANT super.onCreate. Nouvel APK : son code web embarqué est le bon. Capacitor
     * ne le voit que si versionCode change ; la date d'installation couvre aussi l'installation
     * par câble d'un même numéro, qui tournait sinon sur l'ancien code téléchargé.
     */
    public static void resetAfterInstall(Context c) {
        try {
            long installed = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).lastUpdateTime;
            SharedPreferences p = prefs(c);
            if (p.getLong("sevenz_installed_at", 0) == installed) return;
            p.edit().putLong("sevenz_installed_at", installed)
                .putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, "").commit();
            snapshots(c).cleanup();
            File[] apks = apkDir(c).listFiles();
            if (apks != null) for (File f : apks) f.delete();
        } catch (Exception e) {
            android.util.Log.w("LiveUpdate", "remise à zéro impossible", e);
        }
    }

    private static HttpURLConnection connect(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setUseCaches(false);
        c.setRequestProperty("Cache-Control", "no-cache");
        int code = c.getResponseCode();
        if (code != 200) { c.disconnect(); throw new IOException("HTTP " + code); }
        if (!"https".equals(c.getURL().getProtocol())) { c.disconnect(); throw new IOException("adresse non sécurisée"); }
        return c;
    }

    @PluginMethod
    public void stage(PluginCall call) {
        String given = call.getString("baseUrl", "");
        if (!given.startsWith("https://")) { call.reject("baseUrl https manquante"); return; }
        final String base = given.endsWith("/") ? given : given + "/";
        final String current = call.getString("current", "");
        worker.execute(() -> {
            try {
                ByteArrayOutputStream raw = new ByteArrayOutputStream();
                try (InputStream in = connect(base + "version.json").getInputStream()) {
                    byte[] buf = new byte[8192];
                    for (int n; (n = in.read(buf)) > 0; ) raw.write(buf, 0, n);
                }
                JSONObject manifest = new JSONObject(raw.toString("UTF-8"));
                String version = manifest.getString("version");
                JSObject res = new JSObject();
                res.put("version", version);
                if (version.equals(current)) { res.put("status", "uptodate"); call.resolve(res); return; }

                Map<String, String> files = new LinkedHashMap<>();
                JSONArray list = manifest.getJSONArray("files");
                for (int i = 0; i < list.length(); i++) {
                    JSONObject f = list.getJSONObject(i);
                    files.put(f.getString("path"), f.getString("sha256"));
                }
                WebSnapshots snaps = snapshots(getContext());
                snaps.stage(version, files, path -> connect(base + Uri.encode(path, "/")).getInputStream());
                String active = prefs(getContext()).getString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, "");
                snaps.cleanup(version, new File(active == null ? "" : active).getName());
                res.put("status", "staged");
                call.resolve(res);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void activate(PluginCall call) {
        String version = call.getString("version", "");
        WebSnapshots snaps = snapshots(getContext());
        if (!snaps.has(version)) { call.reject("version absente"); return; }
        String path = snaps.dir(version).getAbsolutePath();
        // commit() et non apply() : si l'app est tuée juste après, le choix est bien écrit.
        prefs(getContext()).edit().putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, path).commit();
        call.resolve();
        getBridge().setServerBasePath(path);
    }

    @PluginMethod
    public void rollback(PluginCall call) {
        prefs(getContext()).edit().putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, "").commit();
        call.resolve();
        getBridge().setServerAssetPath("public");
    }

    // ── Mise à jour de l'application ─────────────────────────────────

    private static void status(PluginCall call, String status) {
        JSObject res = new JSObject();
        res.put("status", status);
        call.resolve(res);
    }

    private static File apkDir(Context c) { return new File(c.getCacheDir(), "apk"); }

    @PluginMethod
    public void installApk(PluginCall call) {
        final String url = call.getString("url", "");
        final String sha = call.getString("sha256", "");
        if (!url.startsWith("https://") || !sha.matches("[0-9a-fA-F]{64}")) { call.reject("mise à jour invalide"); return; }
        // Android 8+ : la personne doit autoriser SEVENZ, une seule fois, à installer des applications.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
            // Reprise automatique (`resume`) : elle a déjà vu les réglages et n'a pas accepté.
            boolean resume = Boolean.TRUE.equals(call.getBoolean("resume", false));
            try {
                if (!resume) getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName())));
                status(call, resume ? "denied" : "permission");
            } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }   // écran absent de certains appareils
            return;
        }
        worker.execute(() -> {
            try {
                File apk = new File(apkDir(getContext()), sha.toLowerCase(java.util.Locale.ROOT) + ".apk");
                if (!apk.isFile() || !WebSnapshots.sha256(apk).equalsIgnoreCase(sha)) {
                    apkDir(getContext()).mkdirs();
                    String got;
                    try (InputStream in = connect(url).getInputStream()) { got = WebSnapshots.copy(in, apk); }
                    if (!got.equalsIgnoreCase(sha)) { apk.delete(); throw new IOException("fichier abîmé"); }
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent open = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().runOnUiThread(() -> {
                    try {
                        // App en arrière-plan : Android 10+ ignorerait l'ouverture sans aucune erreur.
                        boolean visible = getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED);
                        if (visible) getActivity().startActivity(open);
                        status(call, visible ? "opened" : "ready");
                    } catch (Exception e) { call.reject(String.valueOf(e.getMessage())); }
                });
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }
}
