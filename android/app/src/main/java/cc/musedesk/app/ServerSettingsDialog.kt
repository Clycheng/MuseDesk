package cc.musedesk.app

import android.content.Context
import android.view.LayoutInflater
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.textfield.TextInputEditText
import com.google.android.material.textfield.TextInputLayout

/**
 * Native Material dialog for viewing, editing, and resetting the MuseDesk server URL.
 */
object ServerSettingsDialog {

    fun show(
        context: Context,
        currentUrl: String,
        onUrlUpdated: (String) -> Unit
    ): AlertDialog {
        val view = LayoutInflater.from(context).inflate(R.layout.dialog_server_settings, null)
        val inputLayout = view.findViewById<TextInputLayout>(R.id.serverUrlInputLayout)
        val editText = view.findViewById<TextInputEditText>(R.id.serverUrlEditText)
        editText.setText(currentUrl)
        editText.setSelection(currentUrl.length)

        val dialog = MaterialAlertDialogBuilder(context)
            .setTitle(R.string.server_dialog_title)
            .setView(view)
            .setPositiveButton(R.string.action_save, null)
            .setNeutralButton(R.string.action_reset_default, null)
            .setNegativeButton(R.string.action_cancel, null)
            .create()

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val raw = editText.text?.toString().orEmpty()
                when (val result = ServerUrlValidator.validateAndNormalize(raw)) {
                    is ServerUrlValidator.ValidationResult.Valid -> {
                        inputLayout.error = null
                        onUrlUpdated(result.normalizedUrl)
                        Toast.makeText(context, R.string.server_saved_toast, Toast.LENGTH_SHORT).show()
                        dialog.dismiss()
                    }
                    is ServerUrlValidator.ValidationResult.Invalid -> {
                        inputLayout.error = context.getString(errorMessageRes(result.reason))
                    }
                }
            }

            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                inputLayout.error = null
                onUrlUpdated(AppConfig.DEFAULT_SERVER_URL)
                Toast.makeText(context, R.string.server_reset_toast, Toast.LENGTH_SHORT).show()
                dialog.dismiss()
            }
        }

        dialog.show()
        return dialog
    }

    private fun errorMessageRes(error: ServerUrlValidator.ValidationError): Int = when (error) {
        ServerUrlValidator.ValidationError.EMPTY -> R.string.url_error_empty
        ServerUrlValidator.ValidationError.UNSUPPORTED_SCHEME -> R.string.url_error_scheme
        ServerUrlValidator.ValidationError.MALFORMED_URL -> R.string.url_error_malformed
        ServerUrlValidator.ValidationError.MISSING_HOST -> R.string.url_error_host
        ServerUrlValidator.ValidationError.CREDENTIALS_NOT_ALLOWED -> R.string.url_error_credentials
        ServerUrlValidator.ValidationError.CLEARTEXT_PUBLIC_HOST_NOT_ALLOWED -> R.string.url_error_cleartext_public
        ServerUrlValidator.ValidationError.INVALID_PORT -> R.string.url_error_port
    }
}
