package com.gallry.app;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;
import org.tensorflow.lite.Interpreter;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * On-device image tagging with TensorFlow Lite (MobileNetV4 Conv Small, ImageNet-1k, int8).
 * The model and labels are bundled in assets. No network is used.
 */
@SuppressWarnings("unused")
@CapacitorPlugin(name = "GallryAI")
public class GallryAI extends Plugin {

    private static final String MODEL_FILE = "mobilenetv4_int8.tflite";
    private static final String LABELS_FILE = "imagenet_labels.json";
    private static final int INPUT_SIZE = 224;
    private static final int NUM_CLASSES = 1000;
    private static final double MIN_CONFIDENCE = 0.12;

    private Interpreter interpreter;
    private final List<String> labels = new ArrayList<>();
    private boolean available = false;

    @Override
    public void load() {
        try {
            byte[] modelBytes = readBytes(getContext().getAssets().open(MODEL_FILE));
            String labelsJson = new String(readBytes(getContext().getAssets().open(LABELS_FILE)), StandardCharsets.UTF_8);
            JSONArray labelArray = new JSONArray(labelsJson);
            for (int i = 0; i < labelArray.length(); i++) {
                JSONObject entry = labelArray.getJSONObject(i);
                labels.add(entry.optString("label", "class " + i));
            }

            Interpreter.Options options = new Interpreter.Options();
            options.setNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors())));
            ByteBuffer modelBuffer = ByteBuffer.allocateDirect(modelBytes.length).order(ByteOrder.nativeOrder());
            modelBuffer.put(modelBytes);
            modelBuffer.rewind();
            interpreter = new Interpreter(modelBuffer, options);
            available = true;
        } catch (Exception e) {
            available = false;
            interpreter = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (interpreter != null) {
            interpreter.close();
            interpreter = null;
        }
    }

    private static byte[] readBytes(InputStream in) throws Exception {
        try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stream.read(buffer)) != -1) out.write(buffer, 0, read);
            return out.toByteArray();
        }
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", available);
        call.resolve(result);
    }

    @PluginMethod
    public void classifyImage(PluginCall call) {
        String path = call.getString("path");
        JSObject result = new JSObject();
        JSArray labelArray = new JSArray();

        if (!available || interpreter == null || path == null || path.isEmpty()) {
            result.put("available", false);
            result.put("labels", labelArray);
            call.resolve(result);
            return;
        }

        Bitmap source = null;
        Bitmap scaled = null;
        Bitmap cropped = null;
        try {
            // Decode at a reduced size to keep memory low on very large photos.
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(path, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
                result.put("available", true);
                result.put("labels", labelArray);
                call.resolve(result);
                return;
            }
            int shortSide = Math.min(bounds.outWidth, bounds.outHeight);
            int sampleSize = 1;
            while (shortSide / (sampleSize * 2) >= 224 && shortSide / (sampleSize * 2) <= 448) {
                sampleSize *= 2;
            }
            BitmapFactory.Options decodeOptions = new BitmapFactory.Options();
            decodeOptions.inSampleSize = sampleSize;
            decodeOptions.inPreferredConfig = Bitmap.Config.ARGB_8888;
            source = BitmapFactory.decodeFile(path, decodeOptions);
            if (source == null) {
                result.put("available", true);
                result.put("labels", labelArray);
                call.resolve(result);
                return;
            }

            // Resize so the short side is 224, then center crop to 224x224.
            int srcW = source.getWidth();
            int srcH = source.getHeight();
            int srcShort = Math.min(srcW, srcH);
            int newW = Math.max(INPUT_SIZE, (INPUT_SIZE * srcW) / srcShort);
            int newH = Math.max(INPUT_SIZE, (INPUT_SIZE * srcH) / srcShort);
            scaled = Bitmap.createScaledBitmap(source, newW, newH, true);

            int left = (int) Math.round((newW - INPUT_SIZE) / 2.0);
            int top = (int) Math.round((newH - INPUT_SIZE) / 2.0);
            cropped = Bitmap.createBitmap(scaled, left, top, INPUT_SIZE, INPUT_SIZE);

            int[] pixels = new int[INPUT_SIZE * INPUT_SIZE];
            cropped.getPixels(pixels, 0, INPUT_SIZE, 0, 0, INPUT_SIZE, INPUT_SIZE);

            // Model input: int8 RGB [1, 224, 224, 3], pixel - 128. Normalization is inside the graph.
            ByteBuffer input = ByteBuffer.allocateDirect(INPUT_SIZE * INPUT_SIZE * 3).order(ByteOrder.nativeOrder());
            for (int pixel : pixels) {
                int r = (pixel >> 16) & 0xFF;
                int g = (pixel >> 8) & 0xFF;
                int b = pixel & 0xFF;
                input.put((byte) (r - 128));
                input.put((byte) (g - 128));
                input.put((byte) (b - 128));
            }
            input.rewind();

            // Model output: int8 [1, 1000], probability = (code + 128) / 256. No extra softmax.
            ByteBuffer output = ByteBuffer.allocateDirect(NUM_CLASSES).order(ByteOrder.nativeOrder());
            interpreter.run(input, output);

            int labelCount = Math.min(labels.size(), NUM_CLASSES);
            boolean[] used = new boolean[labelCount];
            for (int k = 0; k < 3; k++) {
                int bestIndex = -1;
                double bestProb = -1;
                for (int i = 0; i < labelCount; i++) {
                    if (used[i]) continue;
                    double p = (output.get(i) + 128) / 256.0;
                    if (p > bestProb) {
                        bestProb = p;
                        bestIndex = i;
                    }
                }
                if (bestIndex < 0) break;
                used[bestIndex] = true;
                if (bestProb < MIN_CONFIDENCE) break;
                JSObject labelObj = new JSObject();
                labelObj.put("label", labels.get(bestIndex));
                labelObj.put("confidence", Math.round(bestProb * 1000.0) / 1000.0);
                labelArray.put(labelObj);
            }

            result.put("available", true);
            result.put("labels", labelArray);
            call.resolve(result);
        } catch (Exception e) {
            result.put("available", true);
            result.put("labels", new JSArray());
            call.resolve(result);
        } finally {
            if (cropped != null && cropped != scaled && cropped != source) cropped.recycle();
            if (scaled != null && scaled != source) scaled.recycle();
            if (source != null && !source.isRecycled()) source.recycle();
        }
    }
}
