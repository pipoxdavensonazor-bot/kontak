package com.klirline.kontak;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CallActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String callId = intent.getStringExtra(KontakCallState.EXTRA_CALL_ID);
        String action = null;
        if (KontakCallState.ACTION_CALL_ACCEPT.equals(intent.getAction())) {
            action = "accept";
        } else if (KontakCallState.ACTION_CALL_DECLINE.equals(intent.getAction())) {
            action = "decline";
        }
        if (action == null) return;

        KontakCallState.cancelIncomingUi(context, callId);
        KontakCallState.setPendingAction(context, action, callId);

        KontakCallPlugin plugin = KontakCallState.getPlugin();
        if (plugin != null) {
            plugin.emitCallAction(action, callId);
        }

        if ("accept".equals(action) || plugin == null) {
            Intent main = new Intent(context, MainActivity.class);
            main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            main.putExtra(KontakCallState.EXTRA_ACTION, action);
            main.putExtra(KontakCallState.EXTRA_CALL_ID, callId);
            context.startActivity(main);
        }
    }
}
