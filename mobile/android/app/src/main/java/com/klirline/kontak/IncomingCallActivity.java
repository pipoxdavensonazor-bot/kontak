package com.klirline.kontak;

import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

public class IncomingCallActivity extends AppCompatActivity {

    private String callId = "";
    private Ringtone ringtone;
    private Vibrator vibrator;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeoutRunnable = this::finishCallScreen;
    private final Runnable ringLoopRunnable = new Runnable() {
        @Override
        public void run() {
            if (ringtone != null && !ringtone.isPlaying()) {
                try { ringtone.play(); } catch (Exception ignored) {}
            }
            handler.postDelayed(this, 2500L);
        }
    };

    private final BroadcastReceiver cancelReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String target = intent.getStringExtra(KontakCallState.EXTRA_CALL_ID);
            if (target == null || target.isEmpty() || callId.isEmpty() || target.equals(callId)) {
                finishCallScreen();
            }
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        setContentView(R.layout.activity_incoming_call);

        callId = getIntent().getStringExtra(KontakCallState.EXTRA_CALL_ID);
        if (callId == null) callId = "";
        String fromName = getIntent().getStringExtra(KontakCallState.EXTRA_FROM_NAME);
        String mode = getIntent().getStringExtra(KontakCallState.EXTRA_MODE);

        TextView nameView = findViewById(R.id.callerName);
        TextView modeView = findViewById(R.id.callMode);
        Button acceptBtn = findViewById(R.id.btnAccept);
        Button declineBtn = findViewById(R.id.btnDecline);

        nameView.setText(fromName != null && !fromName.isEmpty() ? fromName : "Kontak");
        modeView.setText("video".equals(mode) ? "Apèl videyo Kontak" : "Apèl odyo Kontak");

        acceptBtn.setOnClickListener(v -> handleDecision("accept"));
        declineBtn.setOnClickListener(v -> handleDecision("decline"));

        IntentFilter filter = new IntentFilter(KontakCallState.ACTION_CALL_CANCEL);
        ContextCompat.registerReceiver(this, cancelReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);

        startRinging();
        handler.postDelayed(timeoutRunnable, 45_000L);
    }

    private void startRinging() {
        try {
            Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            ringtone = RingtoneManager.getRingtone(getApplicationContext(), uri);
            if (ringtone != null) {
                ringtone.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    ringtone.setLooping(true);
                } else {
                    handler.postDelayed(ringLoopRunnable, 2500L);
                }
                ringtone.play();
            }
        } catch (Exception ignored) {}

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vm != null) vibrator = vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator != null && vibrator.hasVibrator()) {
                long[] pattern = new long[] { 0, 600, 400, 600, 1200 };
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
                } else {
                    vibrator.vibrate(pattern, 0);
                }
            }
        } catch (Exception ignored) {}
    }

    private void stopRinging() {
        handler.removeCallbacks(timeoutRunnable);
        handler.removeCallbacks(ringLoopRunnable);
        if (ringtone != null) {
            try { ringtone.stop(); } catch (Exception ignored) {}
            ringtone = null;
        }
        if (vibrator != null) {
            try { vibrator.cancel(); } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void handleDecision(String action) {
        stopRinging();
        KontakCallState.cancelIncomingUi(this, callId);
        KontakCallState.setPendingAction(this, action, callId);

        KontakCallPlugin plugin = KontakCallState.getPlugin();
        if (plugin != null) {
            plugin.emitCallAction(action, callId);
        }

        if ("accept".equals(action)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                if (km != null && km.isKeyguardLocked()) {
                    km.requestDismissKeyguard(this, null);
                }
            }
            launchMain(action);
        } else if (plugin == null) {
            launchMain(action);
        }
        finish();
    }

    private void launchMain(String action) {
        Intent main = new Intent(this, MainActivity.class);
        main.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        main.putExtra(KontakCallState.EXTRA_ACTION, action);
        main.putExtra(KontakCallState.EXTRA_CALL_ID, callId);
        startActivity(main);
    }

    private void finishCallScreen() {
        stopRinging();
        if (!isFinishing()) finish();
    }

    @Override
    protected void onDestroy() {
        stopRinging();
        try { unregisterReceiver(cancelReceiver); } catch (Exception ignored) {}
        super.onDestroy();
    }
}
