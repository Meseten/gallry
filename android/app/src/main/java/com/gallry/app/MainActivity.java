package com.gallry.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GallryMediaPlugin.class);
        registerPlugin(GallryAI.class);
        super.onCreate(savedInstanceState);
    }
}