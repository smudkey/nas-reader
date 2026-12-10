package com.dongkuifeng.nasreader;

import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

final class ReadingSystemBars {
    static void set(Window window, boolean fullscreen) {
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (fullscreen) controller.hide(WindowInsetsCompat.Type.systemBars());
        else controller.show(WindowInsetsCompat.Type.systemBars());
    }

    static final String EVENT = "window.addEventListener('nas-reader-fullscreen',function(e){" +
        "if(typeof e.detail==='boolean')NasReadingBars.postMessage(e.detail?'hide':'show');});";
}
