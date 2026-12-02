package br.pucminas.ajuda_ai

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.ByteArrayOutputStream

/**
 * Abre a galeria do aparelho com ACTION_PICK. Os plugins de seleção usam
 * ACTION_GET_CONTENT, que o Android redireciona para o painel do Google Fotos;
 * a galeria do fabricante só aparece com ACTION_PICK.
 */
class MainActivity : FlutterActivity() {
    private var resultadoPendente: MethodChannel.Result? = null
    private var limiteBytes: Long = 0

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CANAL)
            .setMethodCallHandler { chamada, resultado ->
                if (chamada.method != "escolherImagem") {
                    resultado.notImplemented()
                    return@setMethodCallHandler
                }
                if (resultadoPendente != null) {
                    resultado.error("ocupado", "A galeria já está aberta.", null)
                    return@setMethodCallHandler
                }
                val intent = Intent(Intent.ACTION_PICK).apply {
                    setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*")
                }
                if (intent.resolveActivity(packageManager) == null) {
                    resultado.error("sem_galeria", "Nenhum app de galeria disponível.", null)
                    return@setMethodCallHandler
                }
                limiteBytes = (chamada.argument<Number>("limiteBytes") ?: 0).toLong()
                resultadoPendente = resultado
                @Suppress("DEPRECATION")
                startActivityForResult(intent, PEDIDO_GALERIA)
            }
    }

    @Deprecated("Usado pelo FlutterActivity para resultados de outras activities.")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != PEDIDO_GALERIA) {
            @Suppress("DEPRECATION")
            super.onActivityResult(requestCode, resultCode, data)
            return
        }
        val resultado = resultadoPendente ?: return
        resultadoPendente = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            resultado.success(null)
            return
        }
        // A leitura pode levar alguns instantes; fica fora da thread de UI.
        Thread {
            val resposta = try {
                lerImagem(uri)
            } catch (erro: Exception) {
                runOnUiThread {
                    resultado.error("falha_leitura", erro.message ?: "Não foi possível ler a imagem.", null)
                }
                return@Thread
            }
            runOnUiThread {
                if (resposta == null) {
                    resultado.error("muito_grande", "Imagem acima do limite.", null)
                } else {
                    resultado.success(resposta)
                }
            }
        }.start()
    }

    /** null quando a imagem passa de [limiteBytes] (0 = sem limite). */
    private fun lerImagem(uri: Uri): Map<String, Any>? {
        var nome = "imagem"
        var tamanho = -1L
        contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val indiceNome = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (indiceNome >= 0 && !cursor.isNull(indiceNome)) nome = cursor.getString(indiceNome)
                val indiceTamanho = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (indiceTamanho >= 0 && !cursor.isNull(indiceTamanho)) tamanho = cursor.getLong(indiceTamanho)
            }
        }
        if (limiteBytes > 0 && tamanho > limiteBytes) return null
        val saida = ByteArrayOutputStream()
        contentResolver.openInputStream(uri)?.use { entrada ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val lidos = entrada.read(buffer)
                if (lidos < 0) break
                // O tamanho informado pode faltar: o limite vale também na leitura.
                if (limiteBytes > 0 && saida.size() + lidos > limiteBytes) return null
                saida.write(buffer, 0, lidos)
            }
        } ?: throw IllegalStateException("Não foi possível abrir a imagem escolhida.")
        return mapOf(
            "nome" to nome,
            "tipo" to (contentResolver.getType(uri) ?: ""),
            "bytes" to saida.toByteArray(),
        )
    }

    private companion object {
        const val CANAL = "br.pucminas.ajuda_ai/galeria"
        const val PEDIDO_GALERIA = 4701
    }
}
