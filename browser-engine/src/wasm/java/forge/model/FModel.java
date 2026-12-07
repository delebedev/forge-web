package forge.model;

import com.google.common.base.Supplier;
import com.google.common.base.Suppliers;
import forge.StaticData;
import forge.game.GameFormat;
import forge.gamemodes.quest.QuestController;
import forge.localinstance.properties.ForgeConstants;
import forge.localinstance.properties.ForgePreferences;
import java.io.File;

/**
 * The Wasm module's replacement for forge-gui's FModel: only the accessors a browser match reaches at run time.
 * The real class's static suppliers pull achievements (XML), quest data, card-relation matrices
 * (Java serialization) and CDN caches (gson) into the module.
 */
public final class FModel {
    private FModel() { }
    private static final Supplier<ForgePreferences> preferences = Suppliers.memoize(ForgePreferences::new);
    private static final Supplier<GameFormat.Collection> formats = Suppliers.memoize(() -> new GameFormat.Collection(
            new GameFormat.Reader(new File(ForgeConstants.FORMATS_DATA_DIR), new File(ForgeConstants.USER_FORMATS_DIR), false)));
    public static ForgePreferences getPreferences() { return preferences.get(); }
    public static StaticData getMagicDb() { return StaticData.instance(); }
    public static GameFormat.Collection getFormats() { return formats.get(); }
    public static QuestController getQuest() { return null; }
}
