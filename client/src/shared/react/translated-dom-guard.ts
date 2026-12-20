/**
 * Keeps React working while the browser translates the page.
 *
 * Page translation (Chrome's built-in translation and similar extensions) replaces each text
 * node with its own `<font>` elements. React still holds the original text node, so a later
 * removal or insertion relative to it throws `NotFoundError`, and the root error boundary blanks
 * the app. A removal of a node that is no longer a child is skipped, leaving the translated text
 * in place; an insertion before such a node appends instead, so new content still shows
 * (facebook/react#11538).
 */
export function guardTranslatedDom(proto: Node = Node.prototype): void {
  const removeChild = proto.removeChild
  const insertBefore = proto.insertBefore
  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      return child
    }
    return removeChild.call(this, child) as T
  }
  proto.insertBefore = function <T extends Node>(this: Node, node: T, child: Node | null): T {
    const before = child && child.parentNode !== this ? null : child
    return insertBefore.call(this, node, before) as T
  }
}
