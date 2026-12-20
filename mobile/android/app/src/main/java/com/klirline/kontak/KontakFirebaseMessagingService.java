package com.klirline.kontak;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class KontakFirebaseMessagingService extends FirebaseMessagingService {

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        KontakCallState.saveToken(this, token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();
        if (data == null || data.isEmpty()) return;

        String kind = data.get("kind");
        String callId = data.get("callId");
        String fromName = data.get("fromName");
        String mode = data.get("mode");

        if ("call".equals(kind)) {
            showIncomingCall(callId != null ? callId : "", fromName != null ? fromName : "Kontak", mode != null ? mode : "audio");
        } else if ("call_cancel".equals(kind) || "call_answered".equals(kind)) {
            KontakCallState.cancelIncomingUi(this, callId);
        }
    }

    private void ensureCallChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        if (nm.getNotificationChannel(KontakCallState.CHANNEL_CALLS) != null) return;

        NotificationChannel channel = new NotificationChannel(
            KontakCallState.CHANNEL_CALLS,
            "Apèl Kontak",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Notifikasyon pou apèl k ap antre");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        channel.enableVibration(true);
        channel.setVibrationPattern(new long[] { 0, 600, 400, 600, 1000 });
        Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(ringtoneUri, attrs);
        nm.createNotificationChannel(channel);
    }

    private void showIncomingCall(String callId, String fromName, String mode) {
        ensureCallChannel();

        Intent fullScreenIntent = new Intent(this, IncomingCallActivity.class);
        fullScreenIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        fullScreenIntent.putExtra(KontakCallState.EXTRA_CALL_ID, callId);
        fullScreenIntent.putExtra(KontakCallState.EXTRA_FROM_NAME, fromName);
        fullScreenIntent.putExtra(KontakCallState.EXTRA_MODE, mode);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent fullScreenPending = PendingIntent.getActivity(this, 1001, fullScreenIntent, flags);

        Intent acceptIntent = new Intent(this, CallActionReceiver.class);
        acceptIntent.setAction(KontakCallState.ACTION_CALL_ACCEPT);
        acceptIntent.putExtra(KontakCallState.EXTRA_CALL_ID, callId);
        PendingIntent acceptPending = PendingIntent.getBroadcast(this, 1002, acceptIntent, flags);

        Intent declineIntent = new Intent(this, CallActionReceiver.class);
        declineIntent.setAction(KontakCallState.ACTION_CALL_DECLINE);
        declineIntent.putExtra(KontakCallState.EXTRA_CALL_ID, callId);
        PendingIntent declinePending = PendingIntent.getBroadcast(this, 1003, declineIntent, flags);

        String subtitle = "video".equals(mode) ? "Apèl videyo Kontak" : "Apèl odyo Kontak";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, KontakCallState.CHANNEL_CALLS)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setContentTitle(fromName)
            .setContentText(subtitle)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(true)
            .setTimeoutAfter(45_000L)
            .setFullScreenIntent(fullScreenPending, true)
            .addAction(android.R.drawable.ic_menu_call, "Asepte", acceptPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Refize", declinePending);

        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.notify(KontakCallState.CALL_NOTIFICATION_ID, builder.build());
        }

        try {
            startActivity(fullScreenIntent);
        } catch (Exception ignored) {
            // Android 10+ may restrict background startActivity; fullScreenIntent handles lock-screen wake.
        }
    }
}
