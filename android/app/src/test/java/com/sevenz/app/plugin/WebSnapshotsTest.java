package com.sevenz.app.plugin;

import static org.junit.Assert.*;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

public class WebSnapshotsTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private WebSnapshots snaps;
    private final Map<String, byte[]> server = new HashMap<>();

    @Before public void setUp() { snaps = new WebSnapshots(new File(tmp.getRoot(), "web")); }

    private Map<String, String> publish(String... pathsAndTexts) throws Exception {
        Map<String, String> files = new LinkedHashMap<>();
        for (int i = 0; i < pathsAndTexts.length; i += 2) {
            byte[] data = pathsAndTexts[i + 1].getBytes("UTF-8");
            server.put(pathsAndTexts[i], data);
            files.put(pathsAndTexts[i], WebSnapshots.copy(new ByteArrayInputStream(data), tmp.newFile()));
        }
        return files;
    }

    private void stage(String version, Map<String, String> files) throws IOException {
        snaps.stage(version, files, p -> {
            if (!server.containsKey(p)) throw new IOException("HTTP 404");
            return new ByteArrayInputStream(server.get(p));
        });
    }

    @Test public void versionComplete_estPrete() throws Exception {
        stage("v1", publish("index.html", "bonjour", "fonts/a b.woff2", "police"));
        assertTrue(snaps.has("v1"));
        assertTrue(new File(snaps.dir("v1"), "fonts/a b.woff2").isFile());
    }

    @Test public void fichierAbime_neRemplaceRien() throws Exception {
        stage("v1", publish("index.html", "bonjour"));
        Map<String, String> files = publish("index.html", "nouveau", "app.js", "code");
        server.put("app.js", "coupé".getBytes("UTF-8"));
        assertThrows(IOException.class, () -> stage("v2", files));
        assertFalse(snaps.has("v2"));
        assertFalse(new File(snaps.dir("v2").getPath() + ".tmp").exists());
        assertTrue(snaps.has("v1"));
    }

    @Test public void versionDejaLaMaisAbimee_estReprise() throws Exception {
        Map<String, String> files = publish("index.html", "bonjour");
        stage("v1", files);
        File index = new File(snaps.dir("v1"), "index.html");
        new java.io.FileOutputStream(index).close();   // vidé, comme après une coupure de courant
        assertEquals(0, index.length());
        stage("v1", files);
        assertEquals(files.get("index.html"), WebSnapshots.sha256(index));
    }

    @Test public void coupureReseau_neLaisseRien() throws Exception {
        Map<String, String> files = publish("index.html", "a", "app.js", "b");
        server.remove("app.js");
        assertThrows(IOException.class, () -> stage("v2", files));
        assertFalse(snaps.has("v2"));
    }

    @Test public void cheminsEtVersionsDangereux_refuses() throws Exception {
        assertFalse(WebSnapshots.validPath("../x"));
        assertFalse(WebSnapshots.validPath("a/../../x"));
        assertFalse(WebSnapshots.validPath("/etc/x"));
        assertFalse(WebSnapshots.validVersion(".."));
        assertFalse(WebSnapshots.validVersion("a/b"));
        assertFalse(WebSnapshots.validVersion(""));
        Map<String, String> files = publish("index.html", "a");
        files.put("../evil", "00");
        assertThrows(IOException.class, () -> stage("v3", files));
        assertFalse(new File(tmp.getRoot(), "evil").exists());
    }

    @Test public void menage_gardeCellesDemandees() throws Exception {
        Map<String, String> files = publish("index.html", "a");
        stage("v1", files); stage("v2", files); stage("v3", files);
        snaps.cleanup("v2", "v3");
        assertFalse(snaps.has("v1"));
        assertTrue(snaps.has("v2") && snaps.has("v3"));
    }
}
