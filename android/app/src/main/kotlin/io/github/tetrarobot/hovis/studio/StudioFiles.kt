package io.github.tetrarobot.hovis.studio

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * The files the Studio page may touch: the app's own studio folders, and single files the user chose in
 * Android's file window. Those get a name of the form /picked/3/dance.json for as long as the app runs.
 *
 * Everything returns text for JavaScript: base64 for bytes, or "!CODE message" when it did not work.
 */
class StudioFiles(context: Context) {
    private val resolver: ContentResolver = context.contentResolver
    private val home = File(context.filesDir, "studio")
    private val temp = File(context.cacheDir, "studio")
    private val picked = ConcurrentHashMap<String, Uri>()
    private val numbers = AtomicInteger()

    /** Names as in main/host.js. */
    fun folders(): JSONObject = JSONObject()
        .put("userData", made(File(home, "settings")))
        .put("appData", made(File(home, "appdata")))
        .put("documents", made(File(home, "documents")))
        .put("downloads", made(File(home, "downloads")))
        .put("temp", made(temp))

    private fun made(folder: File): String = folder.apply { mkdirs() }.canonicalPath

    /** The page is our own code, but nothing it passes on may lead out of these folders. */
    private fun own(name: String): File {
        val file = File(name).canonicalFile
        val inside = listOf(home, temp).any { file.path == it.canonicalPath || file.path.startsWith(it.canonicalPath + File.separator) }
        if (!inside) throw SecurityException(name)
        return file
    }

    private inline fun answer(job: () -> String): String = try {
        job()
    } catch (e: FileNotFoundException) {
        "!ENOENT ${e.message}"
    } catch (e: SecurityException) {
        "!EACCES ${e.message}"
    } catch (e: Exception) {
        "!EIO ${e.message}"
    }

    fun read(name: String): String = answer {
        val uri = picked[name]
        val bytes = if (uri != null) resolver.openInputStream(uri)?.use { it.readBytes() } else own(name).readBytes()
        Base64.encodeToString(bytes ?: throw FileNotFoundException(name), Base64.NO_WRAP)
    }

    fun write(name: String, base64: String): String = answer {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val uri = picked[name]
        if (uri != null) {
            // "wt": a shorter file must not keep the end of the longer one it replaces.
            (resolver.openOutputStream(uri, "wt") ?: throw FileNotFoundException(name)).use { it.write(bytes) }
        } else {
            FileOutputStream(own(name)).use {
                it.write(bytes)
                it.fd.sync()
            }
        }
        ""
    }

    fun stat(name: String): String = answer {
        if (picked.containsKey(name)) return@answer JSONObject().put("dir", false).toString()
        val file = own(name)
        if (!file.exists()) throw FileNotFoundException(name)
        JSONObject().put("dir", file.isDirectory).toString()
    }

    fun list(name: String): String = answer {
        val files = own(name).listFiles() ?: throw FileNotFoundException(name)
        JSONArray(files.map { JSONObject().put("name", it.name).put("dir", it.isDirectory) }).toString()
    }

    fun mkdir(name: String): String = answer {
        val folder = own(name)
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("mkdir $name")
        ""
    }

    fun rename(from: String, to: String): String = answer {
        if (!own(from).renameTo(own(to))) throw IOException("rename $from")
        ""
    }

    fun remove(name: String): String = answer {
        if (!own(name).delete()) throw IOException("remove $name")
        ""
    }

    fun realpath(name: String): String = answer {
        val file = own(name)
        if (!file.exists()) throw FileNotFoundException(name)
        file.path
    }

    // ---- what the user chose ---------------------------------------------------------------

    /** The name under which the page may read and write [uri] from now on. */
    fun admit(uri: Uri, fallback: String): String {
        val shown = (displayName(uri) ?: fallback).replace('/', '_').ifBlank { "file" }
        val name = "/picked/${numbers.incrementAndGet()}/$shown"
        picked[name] = uri
        return name
    }

    private fun displayName(uri: Uri): String? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
    }.getOrNull()

    /** Files in one of our own folders that a list can offer; none for a folder that is not ours. */
    fun offered(folder: String, extensions: List<String>): List<File> {
        if (folder.isEmpty()) return emptyList()
        val dir = runCatching { own(folder) }.getOrNull()?.takeIf { it.isDirectory } ?: return emptyList()
        return dir.listFiles().orEmpty()
            .filter { f -> f.isFile && (extensions.isEmpty() || extensions.any { f.name.endsWith(".$it", ignoreCase = true) }) }
            .sortedBy { it.name.lowercase() }
    }

    /**
     * Copies what the Studio can use from a folder the user chose (DR-SIM, or a robot definition) into the
     * app, because the services read folders by name. Returns the copy; null when nothing in it is of use.
     */
    fun import(tree: Uri): File? {
        val rootId = DocumentsContract.getTreeDocumentId(tree)
        val name = displayName(DocumentsContract.buildDocumentUriUsingTree(tree, rootId))?.replace(Regex("[^\\p{L}\\p{N} ._()-]"), "_")?.trim('.', ' ').orEmpty()
        val target = File(home, "imported/${name.ifBlank { "folder" }}")
        val fresh = File(target.path + ".new")
        fresh.deleteRecursively()
        val copied = copyFolder(tree, rootId, fresh, 0)
        if (copied == 0) {
            fresh.deleteRecursively()
            return null
        }
        target.deleteRecursively()
        if (!fresh.renameTo(target)) throw IOException("rename ${target.name}")
        return target
    }

    private fun copyFolder(tree: Uri, id: String, to: File, depth: Int): Int {
        if (depth > MAX_DEPTH) return 0
        class Entry(val id: String, val name: String, val folder: Boolean)
        val columns = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
        )
        val entries = mutableListOf<Entry>()
        resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, id), columns, null, null, null)?.use {
            while (it.moveToNext()) {
                entries += Entry(it.getString(0), it.getString(1).orEmpty(), it.getString(2) == DocumentsContract.Document.MIME_TYPE_DIR)
            }
        }
        var copied = 0
        for (e in entries) {
            if (e.name.isEmpty() || e.name == ".." || '/' in e.name) continue
            val file = File(to, e.name)
            if (e.folder) copied += copyFolder(tree, e.id, file, depth + 1)
            else if (e.name.substringAfterLast('.', "").lowercase() in USEFUL) {
                to.mkdirs()
                resolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, e.id))?.use { input ->
                    file.outputStream().use { input.copyTo(it) }
                    copied += 1
                }
            }
        }
        return copied
    }

    private companion object {
        /** DR-SIM robots and parts; robot definitions with their shapes. */
        val USEFUL = setOf("dhf", "dat", "yaml", "json", "stl")
        /** An unpacked installer has DR-SIM three folders down, and its robots one below that. */
        const val MAX_DEPTH = 6
    }
}
