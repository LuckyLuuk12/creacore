package dev.creacore.app

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import java.io.File
import java.security.MessageDigest
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private var webView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // A downloaded update is installed (or was cancelled) by the time the app starts again.
    File(cacheDir, "updates").deleteRecursively()
    // Edge to edge draws the page under the status and navigation bars: keep it clear of them
    // (and of the keyboard, so focused inputs stay visible).
    val content = findViewById<android.view.View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    // The back button or gesture goes to the app first (it closes a dialog, returns from a
    // panel or goes back a folder); only when the app has nothing to go back to does Android
    // leave it as usual.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val view = webView ?: return leave()
        view.evaluateJavascript("(window.__creacoreBack ? window.__creacoreBack() : false)") { result ->
          if (result != "true") leave()
        }
      }

      private fun leave() {
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = true
      }
    })
  }

  override fun onWebViewCreate(webView: WebView) {
    this.webView = webView
    webView.addJavascriptInterface(StorageAccess(), "CreaCoreAndroid")
    webView.addJavascriptInterface(Updates(), "CreaCoreUpdates")
  }

  /** Lets the file explorer browse shared storage (Download, DCIM, ...). */
  inner class StorageAccess {
    @JavascriptInterface
    fun hasAllFilesAccess(): Boolean =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager()

    @JavascriptInterface
    fun requestAllFilesAccess() {
      runOnUiThread {
        val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName"))
        } else {
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
        }
        try {
          startActivity(intent)
        } catch (_: android.content.ActivityNotFoundException) {
          // Some phones only offer the general list of apps with all files access.
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
          }
        }
      }
    }

    @JavascriptInterface
    fun storageRoot(): String = Environment.getExternalStorageDirectory().absolutePath
  }

  /**
   * Installs the update the app downloaded and checked against its updater key
   * (`cacheDir/updates/update.apk`, written by commands/mobile_update.rs). The APK
   * must be this app, signed with the certificate this app is signed with, and
   * newer; Android's installer then asks the user and checks the certificate again.
   */
  inner class Updates {
    /** "installing", "permission" (the user must allow installing apps first) or an error message. */
    @JavascriptInterface
    fun install(): String {
      val apk = File(File(cacheDir, "updates"), "update.apk")
      if (!apk.isFile) return "The update was not downloaded."
      val problem = checkApk(apk)
      if (problem != null) {
        apk.delete()
        return problem
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
        runOnUiThread {
          startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
        }
        return "permission"
      }
      val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", apk)
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, "application/vnd.android.package-archive")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      runOnUiThread { startActivity(intent) }
      return "installing"
    }

    @JavascriptInterface
    fun canInstall(): Boolean =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()
  }

  /** Null when `apk` is a newer build of this app signed like this app, else why not. */
  private fun checkApk(apk: File): String? {
    val pm = packageManager
    @Suppress("DEPRECATION")
    val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
      else PackageManager.GET_SIGNATURES
    val update = pm.getPackageArchiveInfo(apk.absolutePath, flags) ?: return "The update is not a valid app package."
    if (update.packageName != packageName) return "The update is a different app."
    val installed = pm.getPackageInfo(packageName, flags)
    val updateSigners = signers(update)
    if (updateSigners.isEmpty() || updateSigners != signers(installed)) {
      return "The update is not signed with this app's key."
    }
    if (PackageInfoCompat.getLongVersionCode(update) <= PackageInfoCompat.getLongVersionCode(installed)) {
      return "The update is not newer than the installed version."
    }
    return null
  }

  /** SHA-256 of the certificates the package is signed with now. */
  private fun signers(info: PackageInfo): Set<String> {
    val current = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.signingInfo?.apkContentsSigners else null
    @Suppress("DEPRECATION")
    val signatures = current?.takeIf { it.isNotEmpty() } ?: info.signatures
    return signatures.orEmpty().map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString("") { b -> "%02x".format(b) } }.toSet()
  }
}
