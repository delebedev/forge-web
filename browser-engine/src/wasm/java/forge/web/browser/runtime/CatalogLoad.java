package forge.web.browser.runtime;

import leyline.bridge.bootstrap.CoreCatalog;

/**
 * The module's catalog load: the core catalog without Forge's desktop model. It replaces the JVM build's class of
 * the same name, coming before it on the module's class path; the module's {@code FModel} answers from it.
 */
final class CatalogLoad {
    private CatalogLoad() {}

    static void load(boolean lazyCards) {
        CoreCatalog.INSTANCE.initialize(true, lazyCards);
    }
}
