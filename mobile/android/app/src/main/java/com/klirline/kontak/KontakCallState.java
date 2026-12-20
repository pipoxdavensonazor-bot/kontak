package com.klirline.kontak;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import androidx.core.app.NotificationManagerCompat;

public final class KontakCallState {
    public static final String CHANNEL_CALLS = "kontak_calls";
    public static final int CALL_NOTIFICATION_ID = 9001;
    public static final String ACTION_CALL_CANCEL = "com.klirline.kontak.ACTION_CALL_CANCEL";
    public static final String ACTION_CALL_ACCEPT = "com.klirline.kontak.ACTION_CALL_ACCEPT";
    public static final String ACTION_CALL_DECLINE = "com.klirline.kontak.ACTION_CALL_DECLINE";
    public static final String EXTRA_CALL_ID = "callId";
    public static final String EXTRA_FROM_NAME = "fromName";
    public static final String EXTRA_MODE = "mode";
    public static final String EXTRA_ACTION = "action";

    private static final String PREFS = "kontak_call_prefs";
    private static final String KEY_FCM_TOKEN = "fcm_token";
    private static final String KEY_PENDING_ACTION = "pending_action";
    private static final String KEY_PENDING_CALL_ID = "pending_call_id";
    private static final String KEY_PENDING_TS = "pending_ts";

    private static volatile KontakCallPlugin activePlugin;

    private KontakCallState() {}

    public static void setPlugin(KontakCallPlugin plugin) {
        activePlugin = plugin;
    }

    public static KontakCallPlugin getPlugin() {
        return activePlugin;
    }

    public static void saveToken(Context ctx, String token) {
        if (ctx == null || token == null || token.isEmpty()) return;
        SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit().putString(KEY_FCM_TOKEN, token).apply();
        KontakCallPlugin plugin = activePlugin;
        if (plugin != null) {
            plugin.emitPushToken(token);
        }
    }

    public static String getSavedToken(Context ctx) {
        if (ctx == null) return null;
        SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return sp.getString(KEY_FCM_TOKEN, null);
    }

    public static void setPendingAction(Context ctx, String action, String callId) {
        if (ctx == null || action == null) return;
        SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        sp.edit()
            .putString(KEY_PENDING_ACTION, action)
            .putString(KEY_PENDING_CALL_ID, callId == null ? "" : callId)
            .putLong(KEY_PENDING_TS, System.currentTimeMillis())
            .apply();
    }

    public static String[] consumePendingAction(Context ctx) {
        if (ctx == null) return null;
        SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String action = sp.getString(KEY_PENDING_ACTION, null);
        String callId = sp.getString(KEY_PENDING_CALL_ID, "");
        long ts = sp.getLong(KEY_PENDING_TS, 0L);
        sp.edit().remove(KEY_PENDING_ACTION).remove(KEY_PENDING_CALL_ID).remove(KEY_PENDING_TS).apply();
        if (action == null || System.currentTimeMillis() - ts > 60_000L) {
            return null;
        }
        return new String[] { action, callId };
    }

    public static void cancelIncomingUi(Context ctx, String callId) {
        if (ctx == null) return;
        try {
            NotificationManagerCompat.from(ctx).cancel(CALL_NOTIFICATION_ID);
        } catch (Exception ignored) {}
        Intent cancel = new Intent(ACTION_CALL_CANCEL);
        cancel.setPackage(ctx.getPackageName());
        if (callId != null) cancel.putExtra(EXTRA_CALL_ID, callId);
        ctx.sendBroadcast(cancel);
    }
}
