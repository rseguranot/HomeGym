package com.rseguranot.homegym;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(AndroidUpdatePlugin.class);
        registerPlugin(AndroidReminderPreferencesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
