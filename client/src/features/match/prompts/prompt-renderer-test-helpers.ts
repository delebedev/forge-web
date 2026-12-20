import { isValidElement, type ReactNode, type ReactElement } from 'react'
export function buttons(node: ReactNode): Array<
  ReactElement<{
    onClick: () => void
    disabled: boolean
    'data-group-index'?: number
    'data-replacement-effect-id'?: number
    'aria-label'?: string
    'aria-disabled'?: boolean
    children?: ReactNode
    'data-instance-id'?: number
  }>
> {
  if (Array.isArray(node)) {
    return node.flatMap(buttons)
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) {
    return []
  }
  return node.type === 'button'
    ? [node as ReturnType<typeof buttons>[number]]
    : buttons(node.props.children)
}

/** The marker text each control's aria-describedby points at, in document order. */
export function describedMarkers(html: string): string[] {
  return [...html.matchAll(/aria-describedby="([^"]+)"/g)].map(([, id]) => {
    const marker = html.match(new RegExp(`<small id="${id}"[^>]*>([^<]*)</small>`))
    return marker?.[1] ?? `missing marker ${id}`
  })
}
