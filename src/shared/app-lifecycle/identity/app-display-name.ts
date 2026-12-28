/**
 * Local fork display name for menus, windows and the titlebar.
 * Runtime `appName`/userData and safeStorage stay "Orca" for data compatibility.
 */
export const APP_DISPLAY_NAME = 'rust-orca'

/**
 * Local fork policy: show official release notifications, but never download or install
 * official packages or auto-upgrade. Upgrade by syncing upstream source and rebuilding.
 */
export const LOCAL_FORK_UPDATE_NOTIFY_ONLY = true
