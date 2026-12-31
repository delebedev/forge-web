import type { StorybookConfig } from '@storybook/react-vite'

const config: StorybookConfig = {
  stories: ['../client/src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-docs'],
  core: {
    allowedHosts: process.env['VITE_ALLOWED_HOSTS']
      ?.split(',')
      .map((host) => host.trim())
      .filter(Boolean),
  },
  framework: '@storybook/react-vite',
  viteFinal(config) {
    config.plugins = config.plugins?.filter((plugin) => {
      const name = Array.isArray(plugin) ? plugin[0]?.name : plugin?.name
      return name !== 'forge-web-seo' && name !== 'forge-web-nearby-offline'
    })
    // Give the preview an override for each reported value, with the original CSS as its fallback.
    config.css = {
      ...config.css,
      postcss: {
        plugins: [
          {
            postcssPlugin: 'storybook-device-metrics',
            Once(root: { walkDecls: (visit: (decl: { value: string }) => void) => void }) {
              root.walkDecls((decl) => {
                decl.value = decl.value
                  .replace(
                    /env\(safe-area-inset-(top|right|bottom|left)(?:,[^)]*)?\)/g,
                    (native, edge: string) => `var(--preview-safe-${edge}, ${native})`,
                  )
                  .replace(
                    /(?<![\w.-])(\d*\.?\d+)dvh\b/g,
                    (_, units: string) => `calc(${units} * var(--preview-dvh, 1dvh))`,
                  )
              })
            },
          },
        ],
      },
    }
    const publicPort = process.env['STORYBOOK_PUBLIC_PORT']
    if (publicPort && config.server) {
      config.server.hmr = {
        ...(typeof config.server.hmr === 'object' ? config.server.hmr : {}),
        clientPort: Number(publicPort),
      }
    }
    return config
  },
}
export default config
