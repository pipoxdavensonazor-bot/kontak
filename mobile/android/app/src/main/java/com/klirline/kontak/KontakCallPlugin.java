package com.klirline.kontak;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(
    name = "KontakCall",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.RECORD_AUDIO }),
        @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class KontakCallPlugin extends Plugin {

    @Override
    public void load() {
        super.load();
        KontakCallState.setPlugin(this);
    }

    @Override
    protected void handleOnDestroy() {
        if (KontakCallState.getPlugin() == this) {
            KontakCallState.setPlugin(null);
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getPushToken(PluginCall call) {
        String cached = KontakCallState.getSavedToken(getContext());
        if (cached != null && !cached.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("platform", "android_fcm");
            ret.put("token", cached);
            ret.put("configured", true);
            call.resolve(ret);
            return;
        }
        try {
            if (FirebaseApp.getApps(getContext()).isEmpty()) {
                JSObject ret = new JSObject();
                ret.put("platform", "android_fcm");
                ret.put("token", JSObject.NULL);
                ret.put("configured", false);
                call.resolve(ret);
                return;
            }
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                JSObject ret = new JSObject();
                ret.put("platform", "android_fcm");
                if (task.isSuccessful() && task.getResult() != null) {
                    String token = task.getResult();
                    KontakCallState.saveToken(getContext(), token);
                    ret.put("token", token);
                    ret.put("configured", true);
                } else {
                    ret.put("token", JSObject.NULL);
                    ret.put("configured", false);
                }
                call.resolve(ret);
            });
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("platform", "android_fcm");
            ret.put("token", JSObject.NULL);
            ret.put("configured", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void consumePendingAction(PluginCall call) {
        String[] pending = KontakCallState.consumePendingAction(getContext());
        JSObject ret = new JSObject();
        if (pending != null) {
            ret.put("action", pending[0]);
            ret.put("callId", pending[1]);
        } else {
            ret.put("action", JSObject.NULL);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void endCall(PluginCall call) {
        String callId = call.getString("callId", "");
        KontakCallState.cancelIncomingUi(getContext(), callId);
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAliases(new String[] { "audio", "camera", "notifications" }, call, "permissionsCallback");
        } else {
            requestPermissionForAliases(new String[] { "audio", "camera" }, call, "permissionsCallback");
        }
    }

    public void emitPushToken(String token) {
        JSObject data = new JSObject();
        data.put("platform", "android_fcm");
        data.put("token", token);
        notifyListeners("pushToken", data, true);
    }

    public void emitCallAction(String action, String callId) {
        JSObject data = new JSObject();
        data.put("callId", callId == null ? "" : callId);
        if ("accept".equals(action)) {
            notifyListeners("callAccept", data, true);
        } else if ("decline".equals(action)) {
            notifyListeners("callDecline", data, true);
        }
    }
}
