// Screen geometry, reported insets and visible obstructions are independent inputs.
type Size = { width: number; height: number }
type Insets = { top: number; right: number; bottom: number; left: number }
type Chrome = {
  corner?: number
  cutout?: Size
  home?: Size
  homeGap?: number
  status?: number
}

export type DeviceProfile = {
  name: string
  screen: Size
  heightOffset: number
  insets: Insets
  installed: boolean
  touchDevice?: string
  chrome?: Chrome
}

const size = (width: number, height: number) => ({ width, height })
const noInsets = { top: 0, right: 0, bottom: 0, left: 0 }
const iphone = { touchDevice: 'iPhone 13' }
const ipad = { touchDevice: 'iPad Pro 11' }
const ipadStatusBar = 24

function profile<T extends Partial<DeviceProfile>>(name: string, screen: Size, options: T) {
  return { name, screen, heightOffset: 0, insets: noInsets, installed: false, ...options }
}

export const deviceProfiles = {
  desktop: profile('Desktop', size(1440, 900), {}),
  iphone: profile('iPhone landscape PWA', size(874, 402), {
    ...iphone,
    installed: true,
    insets: { top: 0, right: 62, bottom: 20, left: 62 },
    chrome: { corner: 44, cutout: size(36, 126), home: size(138, 5), homeGap: 6 },
  }),
  ipad: profile('iPad landscape PWA', size(1180, 820), {
    ...ipad,
    installed: true,
    heightOffset: ipadStatusBar,
    insets: { ...noInsets, top: ipadStatusBar },
    chrome: { status: ipadStatusBar },
  }),
  laptop: profile('Laptop', size(1280, 720), {}),
  phone: profile('Phone portrait', size(390, 844), iphone),
  landscape: profile('Phone landscape', size(844, 390), iphone),
  'phone-browser': profile('Short phone landscape browser', size(852, 320), iphone),
  'tablet-portrait': profile('Tablet portrait', size(820, 1180), ipad),
}

export const comparisonProfiles = ['desktop', 'iphone', 'ipad']
export const deviceViews = ['realistic', 'debug', 'unobstructed']
export const viewportNames = { phonePortrait: 'phone', phoneLandscape: 'landscape', tablet: 'ipad' }

export function deviceProfile(name: string): DeviceProfile | undefined {
  return Object.hasOwn(deviceProfiles, name)
    ? deviceProfiles[name as keyof typeof deviceProfiles]
    : undefined
}

export function usableHeight(profile: DeviceProfile, zeroOffset = false) {
  return profile.screen.height - (zeroOffset ? 0 : profile.heightOffset)
}

export const viewportOptions = Object.fromEntries(
  Object.entries<DeviceProfile>(deviceProfiles).map(([id, { name, screen, touchDevice }]) => [
    id,
    {
      name,
      styles: { width: `${screen.width}px`, height: `${screen.height}px` },
      type: touchDevice?.startsWith('iPhone') ? 'mobile' : touchDevice ? 'tablet' : 'desktop',
    },
  ]),
)
