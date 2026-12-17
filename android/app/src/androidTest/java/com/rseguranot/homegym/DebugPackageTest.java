package com.rseguranot.homegym;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.IOException;
import java.io.InputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DebugPackageTest {
    @Test
    public void launcherAndSplashResourcesLoad() {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(R.mipmap.ic_launcher, app.getApplicationInfo().icon);
        assertNotNull(app.getDrawable(R.mipmap.ic_launcher));
        assertNotNull(app.getDrawable(R.drawable.hg_foreground));
    }

    @Test
    public void debugHasSeparateIdAndBundledWebApp() throws IOException {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.rseguranot.homegym.debug", app.getPackageName());
        try (InputStream index = app.getAssets().open("public/index.html")) {
            assertTrue("Falta el contenido web de HomeGym", index.read() != -1);
        }
    }
}
