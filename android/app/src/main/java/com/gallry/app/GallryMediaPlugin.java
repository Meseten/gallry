package com.gallry.app;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.WindowManager;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

@SuppressWarnings("unused")
@CapacitorPlugin(
        name = "GallryMedia",
        permissions = {
                @Permission(
                        alias = "storage",
                        strings = { Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE }
                ),
                @Permission(
                        alias = "media",
                        strings = { Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO }
                )
        }
)
public class GallryMediaPlugin extends Plugin {

    private ActivityResultLauncher<IntentSenderRequest> mediaActionLauncher;
    private String savedCallbackId;

    @Override
    public void load() {
        mediaActionLauncher = bridge.registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(),
                result -> {
                    if (savedCallbackId == null) return;
                    PluginCall call = bridge.getSavedCall(savedCallbackId);
                    if (call != null) {
                        if (result.getResultCode() == Activity.RESULT_OK) {
                            call.resolve();
                        } else {
                            call.reject("Action denied by user or OS");
                        }
                        bridge.releaseCall(call);
                    }
                    savedCallbackId = null;
                }
        );
    }

    @PluginMethod
    public void setSecureScreen(PluginCall call) {
        boolean secure = Boolean.TRUE.equals(call.getBoolean("secure", false));
        bridge.executeOnMainThread(() -> {
            try {
                Activity activity = getActivity();
                if (activity != null) {
                    if (secure) {
                        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    } else {
                        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to change screen security", e);
            }
        });
    }

    @PluginMethod
    public void requestStoragePermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            requestPermissionForAlias("media", call, "permissionsCallback");
        } else {
            requestPermissionForAlias("storage", call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        if (getPermissionState("storage") == com.getcapacitor.PermissionState.GRANTED ||
                getPermissionState("media") == com.getcapacitor.PermissionState.GRANTED) {
            call.resolve();
        } else {
            call.reject("Storage permission is required to load media");
        }
    }

    @PluginMethod
    public void loadMedia(PluginCall call) {
        JSArray mediaArray = new JSArray();
        Integer limit = call.getInt("limit");
        Integer offset = call.getInt("offset");
        int pageOffset = offset != null ? Math.max(0, offset) : 0;
        String[] projection = {
                MediaStore.MediaColumns._ID,
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.BUCKET_DISPLAY_NAME,
                MediaStore.Files.FileColumns.MEDIA_TYPE
        };

        Uri queryUri = MediaStore.Files.getContentUri("external");
        String selection = MediaStore.Files.FileColumns.MEDIA_TYPE + "=" + MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE + " OR " +
                MediaStore.Files.FileColumns.MEDIA_TYPE + "=" + MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO;

        // The ID tiebreaker keeps page offsets stable when two files share a timestamp.
        String sortOrder = MediaStore.MediaColumns.DATE_MODIFIED + " DESC, " + MediaStore.MediaColumns._ID + " DESC";
        Cursor mediaCursor;
        try {
            if (limit != null && limit > 0) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    Bundle queryArgs = new Bundle();
                    queryArgs.putInt(ContentResolver.QUERY_ARG_LIMIT, limit);
                    queryArgs.putInt(ContentResolver.QUERY_ARG_OFFSET, pageOffset);
                    queryArgs.putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, sortOrder);
                    queryArgs.putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection);
                    mediaCursor = getContext().getContentResolver().query(queryUri, projection, queryArgs, null);
                } else {
                    mediaCursor = getContext().getContentResolver().query(queryUri, projection, selection, null,
                            sortOrder + " LIMIT " + limit + " OFFSET " + pageOffset);
                }
            } else {
                mediaCursor = getContext().getContentResolver().query(queryUri, projection, selection, null, sortOrder);
            }
        } catch (Exception e) {
            call.reject("Failed to query MediaStore", e);
            return;
        }

        try (Cursor cursor = mediaCursor) {
            if (cursor != null) {
                int idCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID);
                int dataCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATA);
                int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE);
                int dateCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DATE_MODIFIED);
                int mimeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE);
                int bucketCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME);
                int mediaTypeCol = cursor.getColumnIndexOrThrow(MediaStore.Files.FileColumns.MEDIA_TYPE);

                while (cursor.moveToNext()) {
                    long id = cursor.getLong(idCol);
                    String mimeType = cursor.getString(mimeCol);
                    int mediaType = cursor.getInt(mediaTypeCol);

                    Uri itemUri;
                    if (mediaType == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO) {
                        itemUri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
                    } else {
                        itemUri = ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id);
                    }

                    JSObject item = new JSObject();
                    item.put("id", String.valueOf(id));
                    item.put("nativeUri", itemUri.toString());
                    item.put("path", cursor.getString(dataCol));
                    item.put("size", cursor.getLong(sizeCol));
                    item.put("lastModified", cursor.getLong(dateCol) * 1000);
                    item.put("type", mimeType != null && mimeType.startsWith("video") ? "video" : "image");
                    item.put("album", cursor.getString(bucketCol) != null ? cursor.getString(bucketCol) : "Camera");
                    mediaArray.put(item);
                }
            }
            JSObject result = new JSObject();
            result.put("media", mediaArray);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to query MediaStore", e);
        }
    }

    @PluginMethod
    public void batchTrash(PluginCall call) {
        bridge.executeOnMainThread(() -> {
            try {
                JSArray uris = call.getArray("uris");
                List<Uri> uriList = new ArrayList<>();
                if (uris != null) {
                    for (int i = 0; i < uris.length(); i++) {
                        uriList.add(Uri.parse(uris.getString(i)));
                    }
                }

                if (uriList.isEmpty()) {
                    call.resolve();
                    return;
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    PendingIntent trashIntent = MediaStore.createTrashRequest(getContext().getContentResolver(), uriList, true);
                    bridge.saveCall(call);
                    savedCallbackId = call.getCallbackId();
                    IntentSenderRequest request = new IntentSenderRequest.Builder(trashIntent.getIntentSender()).build();
                    mediaActionLauncher.launch(request);
                } else {
                    for (Uri uri : uriList) {
                        getContext().getContentResolver().delete(uri, null, null);
                    }
                    call.resolve();
                }
            } catch (Exception e) {
                call.reject("Failed to delete items: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void shareMedia(PluginCall call) {
        String path = call.getString("path");
        String nativeUriStr = call.getString("nativeUri");
        String mimeType = call.getString("mimeType", "image/*");
        String title = call.getString("title", "Share Media");

        bridge.executeOnMainThread(() -> {
            try {
                Uri uriToShare = null;
                if (nativeUriStr != null && !nativeUriStr.isEmpty()) {
                    uriToShare = Uri.parse(nativeUriStr);
                } else if (path != null && !path.isEmpty()) {
                    File file = new File(path);
                    uriToShare = FileProvider.getUriForFile(
                            getContext(),
                            getContext().getPackageName() + ".fileprovider",
                            file
                    );
                }

                if (uriToShare == null) {
                    call.reject("No valid media URI or path provided for sharing");
                    return;
                }

                Intent shareIntent = new Intent(Intent.ACTION_SEND);
                shareIntent.setType(mimeType);
                shareIntent.putExtra(Intent.EXTRA_STREAM, uriToShare);
                shareIntent.setClipData(ClipData.newRawUri("media", uriToShare));
                shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

                Intent chooser = Intent.createChooser(shareIntent, title);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);

                call.resolve();
            } catch (Exception e) {
                call.reject("Native share failed: " + e.getMessage(), e);
            }
        });
    }
}