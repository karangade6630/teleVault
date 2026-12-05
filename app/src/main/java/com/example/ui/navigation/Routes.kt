package com.example.ui.navigation

import kotlinx.serialization.Serializable

@Serializable
object HomeRoute

@Serializable
object FilesRoute

@Serializable
object UploadsRoute

@Serializable
object SearchRoute

@Serializable
object SettingsRoute

@Serializable
data class FolderDetailRoute(val folderId: String)

@Serializable
data class FileInspectorRoute(val fileId: String)

@Serializable
data class MediaGalleryRoute(
    val startFileId: String,
    val folderId: String? = null,
    val fromSearch: Boolean = false,
    val fromDashboard: Boolean = false
)

@Serializable
object ChannelSetupRoute
