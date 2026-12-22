package com.dongkuifeng.nasreader;

import android.os.Build;
import android.view.Window;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

final class ReadingSystemBars {
    private static final int PAPER = 0xfff8f6f0;

    @SuppressWarnings("deprecation")
    static void initialize(Window window) {
        // Android 15 draws the transparent status bar over the activity background.
        window.findViewById(android.R.id.content).setBackgroundColor(PAPER);
        if (Build.VERSION.SDK_INT < 35) window.setStatusBarColor(PAPER);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Build.VERSION.SDK_INT < 35)
            window.setNavigationBarColor(PAPER);
        set(window, false);
    }

    static void set(Window window, boolean fullscreen) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (fullscreen) {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_DEFAULT);
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
        ViewCompat.requestApplyInsets(window.getDecorView());
    }

    static final String EVENT = "window.addEventListener('nas-reader-fullscreen',function(e){" +
        "if(typeof e.detail==='boolean')NasReadingBars.postMessage(e.detail?'hide':'show');});";
}
