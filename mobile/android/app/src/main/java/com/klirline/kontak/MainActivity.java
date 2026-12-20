package com.klirline.kontak;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    private static final int REQ_PERMISSIONS = 4100;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KontakCallPlugin.class);
        super.onCreate(savedInstanceState);

        requestRuntimePermissionsIfNeeded();

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    runOnUiThread(() -> request.grant(request.getResources()));
                }
            });
        }

        forwardCallIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardCallIntent(intent);
    }

    private void forwardCallIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(KontakCallState.EXTRA_ACTION);
        String callId = intent.getStringExtra(KontakCallState.EXTRA_CALL_ID);
        if (action == null) return;
        KontakCallPlugin plugin = KontakCallState.getPlugin();
        if (plugin != null) {
            plugin.emitCallAction(action, callId);
        }
    }

    private void requestRuntimePermissionsIfNeeded() {
        List<String> needed = new ArrayList<>();
        String[] wanted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            ? new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA, Manifest.permission.POST_NOTIFICATIONS }
            : new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA };
        for (String perm : wanted) {
            if (ContextCompat.checkSelfPermission(this, perm) != PackageManager.PERMISSION_GRANTED) {
                needed.add(perm);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), REQ_PERMISSIONS);
        }
    }
}
