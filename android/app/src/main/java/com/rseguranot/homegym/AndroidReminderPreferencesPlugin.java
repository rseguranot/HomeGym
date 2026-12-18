package com.rseguranot.homegym;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

@CapacitorPlugin(name = "AndroidReminderPreferences")
public class AndroidReminderPreferencesPlugin extends Plugin {
    private static final String STORE = "homegym_demo_reminder_preferences";
    private static final int MAX_VALUE_LENGTH = 4096;
    private static final Pattern PROFILE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");
    private static final Object STORAGE_LOCK = new Object();

    @PluginMethod
    public void get(PluginCall call) {
        String profileId = call.getString("profileId");
        boolean hasInitial = call.getData().has("initial");
        String initial = call.getString("initial");
        if (!validProfileId(profileId) || (hasInitial && !validValue(initial))) {
            rejectInput(call);
            return;
        }

        try {
            String current;
            boolean initialized = true;
            synchronized (STORAGE_LOCK) {
                SharedPreferences store = preferences();
                current = store.getString(profileId, null);
                if (current == null && hasInitial) {
                    initialized = commit(store, profileId, initial, null);
                    if (initialized) current = initial;
                }
            }
            if (!initialized) {
                rejectWrite(call);
                return;
            }
            if (current != null && !validValue(current)) {
                rejectRead(call);
                return;
            }
            JSObject result = new JSObject();
            result.put("value", current == null ? JSONObject.NULL : current);
            call.resolve(result);
        } catch (RuntimeException error) {
            rejectRead(call);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String profileId = call.getString("profileId");
        String value = call.getString("value");
        if (!validProfileId(profileId) || !validValue(value)) {
            rejectInput(call);
            return;
        }

        try {
            boolean written;
            synchronized (STORAGE_LOCK) {
                SharedPreferences store = preferences();
                written = commit(store, profileId, value, store.getString(profileId, null));
            }
            if (written) call.resolve();
            else rejectWrite(call);
        } catch (RuntimeException error) {
            rejectWrite(call);
        }
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences(STORE, Context.MODE_PRIVATE);
    }

    private static boolean commit(SharedPreferences store, String profileId, String value, String previous) {
        // Capacitor invoca los métodos del plugin en su hilo de trabajo.
        if (store.edit().putString(profileId, value).commit()) return true;

        // Un commit fallido puede haber cambiado la copia en memoria. Restaurar
        // el valor anterior para que una lectura no confirme esa escritura.
        SharedPreferences.Editor rollback = store.edit();
        if (previous == null) rollback.remove(profileId);
        else rollback.putString(profileId, previous);
        rollback.commit();
        return false;
    }

    private static boolean validProfileId(String profileId) {
        return profileId != null && PROFILE_ID.matcher(profileId).matches();
    }

    private static boolean validValue(String value) {
        if (value == null || value.length() > MAX_VALUE_LENGTH || value.indexOf('\0') >= 0) return false;
        try {
            JSONTokener parser = new JSONTokener(value);
            return parser.nextValue() instanceof JSONObject && parser.nextClean() == '\0' && !parser.more();
        } catch (JSONException error) {
            return false;
        }
    }

    private static void rejectInput(PluginCall call) {
        call.reject("Preferencia de avisos o perfil inválido.", "INVALID_INPUT");
    }

    private static void rejectRead(PluginCall call) {
        call.reject("No se pudieron leer los avisos guardados en Android.", "READ_FAILED");
    }

    private static void rejectWrite(PluginCall call) {
        call.reject("No se pudieron guardar los avisos en Android.", "WRITE_FAILED");
    }
}
