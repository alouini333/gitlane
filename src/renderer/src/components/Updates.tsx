import { useEffect, type ReactNode } from 'react'
import { openUrl } from '../actions'
import { checkForUpdates, checkForUpdatesNow, closeUpdateDialog, openUpdateDialog, selectNotice, skipVersion, useUpdates } from '../updates'
import { cls } from '../util'
import { Icon } from './Icon'
import { Markdown } from './Markdown'

/** "Update available" button, shown when a newer release exists and hasn't been skipped. */
export function UpdateNotice({ className }: { className?: string }) {
  const show = useUpdates(selectNotice)
  const latest = useUpdates((s) => s.info?.latest)
  if (!show) return null
  return (
    <button className={cls('update-pill', className)} title={`Gitlane ${latest} is available`} onClick={openUpdateDialog}>
      <Icon name="pull" size={13} />
      Update available
    </button>
  )
}

/** The welcome screen's corner: "Update available" when there is one, otherwise the version and a way to check. */
export function WelcomeUpdate() {
  const notice = useUpdates(selectNotice)
  const version = useUpdates((s) => s.version)
  const checking = useUpdates((s) => s.checking)
  if (notice) return <UpdateNotice className="welcome-update" />
  return (
    <div className="welcome-update welcome-version">
      {version && <span>Version {version}</span>}
      <button className="link-btn small" disabled={checking} onClick={() => void checkForUpdatesNow()}>
        {checking ? 'Checking for updates…' : 'Check for updates'}
      </button>
    </div>
  )
}

function installHint(file: string | null): string {
  if (file?.endsWith('.dmg')) return 'Open the .dmg and drag Gitlane to Applications, replacing the current copy. Your settings are kept.'
  if (file?.endsWith('.exe')) return 'Run the installer; it replaces the current version. Your settings are kept.'
  if (file?.endsWith('.deb')) return `Install it with "sudo apt install ./${file}". Your settings are kept.`
  if (file?.endsWith('.AppImage')) return 'Replace your current AppImage with the new one (and make it executable). Your settings are kept.'
  return 'Download the installer for your system from the release page.'
}

export function UpdateDialog() {
  const open = useUpdates((s) => s.dialogOpen)
  const info = useUpdates((s) => s.info)
  const checking = useUpdates((s) => s.checking)
  const error = useUpdates((s) => s.error)
  const version = useUpdates((s) => s.version)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeUpdateDialog()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null
  // While checking, keep showing an update that's already known; otherwise say it's checking.
  if (!info?.available && (checking || error || !info)) {
    return (
      <UpdateModal
        title={checking || !error ? 'Checking for updates…' : 'Couldn’t check for updates'}
        message={checking || !error ? `You have Gitlane ${version || '…'}. Asking GitHub for the latest release.` : error!}
      >
        {!checking && error && (
          <button className="btn" onClick={() => void checkForUpdates(true)}>
            Try again
          </button>
        )}
        <button className="btn btn-primary" autoFocus onClick={closeUpdateDialog}>
          Close
        </button>
      </UpdateModal>
    )
  }
  if (!info.latest) {
    return (
      <UpdateModal title="No releases yet" message={`You have Gitlane ${info.current}. No release has been published on GitHub yet.`}>
        <button className="btn btn-primary" autoFocus onClick={closeUpdateDialog}>
          Close
        </button>
      </UpdateModal>
    )
  }
  const released = info.publishedAt
    ? new Date(info.publishedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
    : null
  const download = info.downloadUrl
  return (
    <UpdateModal
      title={info.available ? `Gitlane ${info.latest} is available` : 'Gitlane is up to date'}
      message={
        info.available
          ? `You have ${info.current}${released ? `. ${info.latest} was released on ${released}.` : '.'}`
          : `You have ${info.current}, the latest version.`
      }
      body={
        info.available && (
          <>
            {info.notesHtml && <Markdown className="update-notes" html={info.notesHtml} />}
            <p className="pref-detail">{installHint(info.downloadName)}</p>
          </>
        )
      }
    >
      {info.available && (
        <button className="btn update-skip" onClick={() => skipVersion(info.latest!)}>
          Skip this version
        </button>
      )}
      {info.releaseUrl && (
        <button className="btn" onClick={() => openUrl(info.releaseUrl!)}>
          {info.available ? 'Release page' : 'What’s new'}
        </button>
      )}
      {info.available && download ? (
        <>
          <button className="btn" onClick={closeUpdateDialog}>
            Later
          </button>
          <button
            className="btn btn-primary"
            autoFocus
            onClick={() => {
              openUrl(download)
              closeUpdateDialog()
            }}
          >
            Download
          </button>
        </>
      ) : (
        <button className="btn btn-primary" autoFocus onClick={closeUpdateDialog}>
          Close
        </button>
      )}
    </UpdateModal>
  )
}

function UpdateModal({ title, message, body, children }: { title: string; message: string; body?: ReactNode; children: ReactNode }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeUpdateDialog()}>
      <div className="modal update-dialog">
        <h2>{title}</h2>
        <p className="modal-message">{message}</p>
        {body}
        <div className="modal-actions">{children}</div>
      </div>
    </div>
  )
}
