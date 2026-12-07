package forge.web.browser.runtime;

import leyline.bridge.bootstrap.GameBootstrap;

/**
 * Loads Forge's card catalog for {@link BrowserRuntime}. The JVM and CheerpJ builds load it through Forge's desktop
 * model, which draft and sealed generation read. The Wasm module has its own copy of this class, which loads the
 * core catalog only.
 */
final class CatalogLoad {
    private CatalogLoad() {}

    static void load(boolean lazyCards) {
        GameBootstrap.INSTANCE.initializeCardDatabase(true, lazyCards);
    }
}
