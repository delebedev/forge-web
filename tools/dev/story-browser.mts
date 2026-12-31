import { devices, type BrowserContextOptions } from '@playwright/test'
import type { DeviceProfile } from '../../.storybook/device-profiles.mts'

export function deviceContext({
  screen,
  touchDevice,
}: Pick<DeviceProfile, 'screen' | 'touchDevice'>): BrowserContextOptions {
  const device = touchDevice ? devices[touchDevice] : undefined
  return {
    viewport: screen,
    screen,
    colorScheme: 'dark',
    hasTouch: device?.hasTouch ?? false,
    isMobile: device?.isMobile ?? false,
    deviceScaleFactor: device?.deviceScaleFactor ?? 1,
    userAgent: device?.userAgent,
  }
}
