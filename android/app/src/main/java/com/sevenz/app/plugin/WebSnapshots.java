package com.sevenz.app.plugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Versions téléchargées du code web, une par dossier : root/<version>/index.html…
 * Même règles que LiveUpdatePlugin.swift : une version n'existe sous son vrai nom qu'une
 * fois TOUS ses fichiers reçus et leur empreinte SHA-256 vérifiée.
 */
final class WebSnapshots {
    interface Source { InputStream open(String path) throws IOException; }

    private final File root;

    WebSnapshots(File root) { this.root = root; }

    static boolean validVersion(String v) {
        return v != null && v.matches("[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}");
    }

    static boolean validPath(String p) {
        return p != null && !p.isEmpty() && !p.startsWith("/") && !p.contains("\\")
            && !Arrays.asList(p.split("/")).contains("..");
    }

    File dir(String version) { return new File(root, version); }

    boolean has(String version) {
        return validVersion(version) && new File(dir(version), "index.html").isFile();
    }

    /** `files` : chemin -> SHA-256. Ne touche jamais à la version en cours. */
    void stage(String version, Map<String, String> files, Source source) throws IOException {
        if (!validVersion(version) || !files.containsKey("index.html")) throw new IOException("version.json invalide");
        if (has(version) && intact(version, files)) return;
        File tmp = new File(root, version + ".tmp");
        delete(tmp);
        try {
            for (Map.Entry<String, String> f : files.entrySet()) {
                if (!validPath(f.getKey())) throw new IOException("chemin refusé : " + f.getKey());
                File dest = new File(tmp, f.getKey());
                File parent = dest.getParentFile();
                if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("dossier impossible à créer");
                String hash;
                try (InputStream in = source.open(f.getKey())) { hash = copy(in, dest); }
                if (!hash.equalsIgnoreCase(f.getValue())) throw new IOException("empreinte différente : " + f.getKey());
            }
            delete(dir(version));
            if (!tmp.renameTo(dir(version))) throw new IOException("mise en place impossible");
        } finally {
            delete(tmp);
        }
    }

    /** Une coupure de courant peut laisser un fichier vide : la version est alors reprise de zéro. */
    private boolean intact(String version, Map<String, String> files) throws IOException {
        for (Map.Entry<String, String> f : files.entrySet()) {
            File file = new File(dir(version), f.getKey());
            if (!file.isFile() || !sha256(file).equalsIgnoreCase(f.getValue())) return false;
        }
        return true;
    }

    /** Supprime les autres versions (celles de `keep` restent). */
    void cleanup(String... keep) {
        Set<String> kept = new HashSet<>(Arrays.asList(keep));
        String[] names = root.list();
        if (names != null) for (String n : names) if (!kept.contains(n)) delete(new File(root, n));
    }

    /** Écrit le flux dans `dest`, jusqu'au disque, et renvoie son SHA-256. */
    static String copy(InputStream in, File dest) throws IOException {
        try (FileOutputStream out = new FileOutputStream(dest)) {
            String hash = digest(in, out);
            out.getFD().sync();
            return hash;
        }
    }

    static String sha256(File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) { return digest(in, null); }
    }

    private static String digest(InputStream in, OutputStream out) throws IOException {
        MessageDigest md;
        try { md = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IOException(e); }
        byte[] buf = new byte[65536];
        for (int n; (n = in.read(buf)) > 0; ) {
            if (out != null) out.write(buf, 0, n);
            md.update(buf, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : md.digest()) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    private static void delete(File f) {
        File[] children = f.listFiles();
        if (children != null) for (File c : children) delete(c);
        f.delete();
    }
}
