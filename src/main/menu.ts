// The application menu: Electron's standard menus, plus "Check for Updates…" where each system puts it
// (the app menu on macOS, Help elsewhere).
import type { MenuItemConstructorOptions } from 'electron'
import type { MenuCommand } from '../shared/types'

export interface MenuActions {
  /** Pass a command on to the window. */
  send(command: MenuCommand): void
  openUrl(url: string): void
}

export function menuTemplate(platform: NodeJS.Platform, appName: string, repoUrl: string, actions: MenuActions): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin'
  const checkUpdates: MenuItemConstructorOptions = { id: 'check-updates', label: 'Check for Updates…', click: () => actions.send('check-updates') }
  const help: MenuItemConstructorOptions[] = [
    ...(mac ? [] : [checkUpdates, { type: 'separator' } as const]),
    { label: `${appName} on GitHub`, click: () => actions.openUrl(repoUrl) },
    { label: 'Report an Issue', click: () => actions.openUrl(`${repoUrl}/issues/new`) }
  ]
  return [
    ...(mac
      ? [
          {
            label: appName,
            submenu: [
              { role: 'about' },
              checkUpdates,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          } satisfies MenuItemConstructorOptions
        ]
      : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    { role: 'help', submenu: help }
  ]
}
