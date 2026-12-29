# Keep JavaScript bridge class and methods exposed to Chromium WebView
-keep class cc.musedesk.app.MuseDeskJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class cc.musedesk.app.MuseDeskJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*
