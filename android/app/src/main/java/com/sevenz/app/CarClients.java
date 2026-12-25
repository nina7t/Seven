package com.sevenz.app;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.os.Process;

import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Qui peut lire la bibliothèque et lancer un titre : Android Auto, l'Assistant (commandes
 * vocales en voiture) et Android lui-même. Tout le reste est refusé, y compris :
 *  - le Bluetooth, sinon SEVENZ deviendrait parcourable par AVRCP et le comportement des
 *    commandes du casque et de la voiture changerait ;
 *  - l'interface du système, qui proposerait une reprise d'écoute sans qu'on l'ait voulu.
 */
final class CarClients {

    // Empreintes SHA-256 publiées par Google (exemple UAMP et documentation de l'Assistant).
    private static final Map<String, List<String>> KNOWN = new HashMap<>();
    static {
        KNOWN.put("com.google.android.projection.gearhead", Arrays.asList(
            "fdb00c43dbde8b51cb312aa81d3b5fa17713adb94b28f598d77f8eb89daceedf",
            "1ca8dcc0bed3cbd872d2cb791200c0292ca9975768a82d676b8b424fb65b5295"));
        KNOWN.put("com.google.android.googlequicksearchbox", Collections.singletonList(
            "f0fd6c5b410f25cb25c3b53346c8972fae30f8ee7411df910480ad6b2d60db83"));
    }

    private CarClients() {}

    static boolean allowed(Context c, String pkg, int uid) {
        return uid == Process.SYSTEM_UID || isCar(c, pkg, uid);
    }

    /** Android Auto ou l'Assistant (ou nos propres essais), et non une touche de casque. */
    static boolean isCar(Context c, String pkg, int uid) {
        if (uid == Process.myUid()) return true;
        List<String> keys = KNOWN.get(pkg);
        if (keys == null) return false;
        PackageManager pm = c.getPackageManager();
        try {
            String[] owned = pm.getPackagesForUid(uid);
            if (owned == null || !Arrays.asList(owned).contains(pkg)) return false;   // nom emprunté
            ApplicationInfo app = pm.getApplicationInfo(pkg, 0);
            if ((app.flags & ApplicationInfo.FLAG_SYSTEM) != 0) return true;          // livrée avec le téléphone
            for (Signature s : signatures(pm, pkg)) if (keys.contains(sha256(s))) return true;
        } catch (Exception ignored) {}
        return false;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signatures(PackageManager pm, String pkg) throws Exception {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageInfo p = pm.getPackageInfo(pkg, PackageManager.GET_SIGNING_CERTIFICATES);
            return p.signingInfo.getApkContentsSigners();
        }
        return pm.getPackageInfo(pkg, PackageManager.GET_SIGNATURES).signatures;
    }

    private static String sha256(Signature s) throws Exception {
        StringBuilder out = new StringBuilder();
        for (byte b : MessageDigest.getInstance("SHA-256").digest(s.toByteArray())) out.append(String.format("%02x", b));
        return out.toString();
    }
}
