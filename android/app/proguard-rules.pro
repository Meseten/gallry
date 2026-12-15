# Keep Cordova / Capacitor plugins
-keep class com.getcapacitor.** { *; }
-keep class com.gallry.app.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }

# Keep TensorFlow Lite internals used through reflection / JNI
-keep class org.tensorflow.lite.** { *; }
-dontwarn org.tensorflow.lite.**
-dontwarn com.google.flatbuffers.**
