import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';
import System from 'system';
import {applyLanguage, listLanguages} from '../common/i18n-files.js';
import {_} from '../common/i18n.js';

/** Keeps the prefs window alive: with no JS reference GJS collects it and the app exits. */
let prefsWindow: Adw.PreferencesWindow | null = null;
/** Creates and runs the preferences application. */
function createPreferencesApp(): Adw.Application {
    const app = new Adw.Application({
        application_id: 'io.github.mabel.Preferences',
        flags: Gio.ApplicationFlags.NON_UNIQUE,
    });

    const settings = new Gio.Settings({schema_id: 'org.mabel'});
    const poDir = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_current_dir(), 'po']));

    app.connect('activate', () => {
        applyLanguage(poDir, settings.get_string('language'));

        const window = new Adw.PreferencesWindow({
            title: _('Mabel Preferences'),
            default_width: 600,
            default_height: 640,
        });

        const handlers: number[] = [];
        const pages = buildPages(window, settings, handlers, poDir);
        for (const page of pages) window.add(page);
        prefsWindow = window;

        // Language change handling
        let rebuildIdle = 0;
        const languageHandler = settings.connect('changed::language', () => {
            if (rebuildIdle !== 0) return;
            rebuildIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                rebuildIdle = 0;
                applyLanguage(poDir, settings.get_string('language'));
                const oldPages = pages;
                const visible = oldPages.indexOf(window.visible_page as Adw.PreferencesPage);
                const newPages = buildPages(window, settings, handlers, poDir);
                for (const page of oldPages) window.remove(page);
                window.set_visible_page(newPages[visible >= 0 ? visible : 0]);
                for (const id of handlers) settings.disconnect(id);
                handlers.length = 0;
                return GLib.SOURCE_REMOVE;
            });
        });

        window.connect('close-request', () => {
            if (rebuildIdle !== 0) GLib.source_remove(rebuildIdle);
            settings.disconnect(languageHandler);
            for (const id of handlers) settings.disconnect(id);
            handlers.length = 0;
            return false;
        });

        window.present();
        // Associate with the app: a GtkApplication with no registered windows
        // exits its main loop immediately after activate.
        app.add_window(window);
    });

    return app;
}

const handlers: number[] = [];

function buildPages(window: Adw.PreferencesWindow, settings: Gio.Settings, handlers: number[], poDir: Gio.File): Adw.PreferencesPage[] {
    const handlersLocal: number[] = [];
    const narrow: Array<(bp: Adw.Breakpoint) => void> = [];

    const pages = [
        videoPage(settings, handlersLocal, narrow),
        pausePage(settings, handlersLocal, narrow),
        aboutPage(settings, handlersLocal, poDir),
    ];

    const breakpoint = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 560sp')});
    for (const register of narrow) register(breakpoint);
    window.add_breakpoint(breakpoint);

    return pages;
}

function videoPage(settings: Gio.Settings, handlers: number[], narrow: Array<(bp: Adw.Breakpoint) => void>): Adw.PreferencesPage {
    const page = new Adw.PreferencesPage({title: _('Video'), icon_name: 'video-x-generic-symbolic'});
    const group = new Adw.PreferencesGroup({title: _('Video')});
    page.add(group);

    const choose = new Gtk.Button({label: _('Choose…')});
    const remove = new Gtk.Button({label: _('Remove')});
    const buttons = new Gtk.Box({spacing: 6});
    buttons.append(choose);
    buttons.append(remove);
    const {row: fileRow, subtitle: fileName} = adaptiveRow(_('Video file'), buttons, narrow);
    group.add(fileRow);
    narrow.push(bp => bp.add_setter(buttons, 'halign', Gtk.Align.START));

    const showFile = (): void => {
        const uri = settings.get_string('video-uri');
        let name = '', full = '';
        if (uri !== '') {
            try {
                const file = Gio.File.new_for_uri(uri);
                name = file.get_basename() ?? '';
                full = file.get_path() ?? uri;
            } catch {}
        }
        fileName.set_label(name !== '' ? name : _('No video chosen'));
        fileName.set_tooltip_text(name !== '' ? full : null);
        remove.set_sensitive(uri !== '');
    };
    showFile();
    handlers.push(settings.connect('changed::video-uri', showFile));
    remove.connect('clicked', () => settings.set_string('video-uri', ''));
    choose.connect('clicked', () => chooseVideo(choose, uri => settings.set_string('video-uri', uri)));

    group.add(perMonitorRow(settings, handlers));

    const FIT_MODES = ['fill', 'fit', 'stretch', 'original'] as const;
    const fitLabels = (): Record<string, string> => ({
        fill: _('Fill'), fit: _('Fit'), stretch: _('Stretch'), original: _('Original'),
    });
    const fitHelp = (): Record<string, string> => ({
        fill: _('Covers the screen and crops the edges'),
        fit: _('Whole video, with black bars'),
        stretch: _('Distorts the video to cover the screen'),
        original: _('Actual size, centered, not enlarged'),
    });
    const fitGroup = toggleGroup(FIT_MODES.map(m => fitLabels()[m]), FIT_MODES.map(m => `${fitLabels()[m]}: ${fitHelp()[m]}`));
    const {row: fitRow, subtitle: fitHelpLabel} = adaptiveRow(_('Scaling'), fitGroup, narrow);
    group.add(fitRow);
    const showFitHelp = (): void => {
        const mode = FIT_MODES[fitGroup.active];
        fitHelpLabel.set_label(mode ? fitHelp()[mode] : '');
    };
    fitGroup.connect('notify::active', showFitHelp);
    bindToggleGroup(settings, 'fit-mode', fitGroup, FIT_MODES, s => s, handlers);
    showFitHelp();

    const ascii = new Adw.ExpanderRow({title: _('ASCII mode'), show_enable_switch: true});
    group.add(ascii);
    settings.bind('ascii-mode', ascii, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
    ascii.add_row(adaptiveRow(_('Character size'), endLabeledSlider(settings, 'ascii-cell-size', 6, 32, _('Fine'), _('Large')), narrow).row);
    ascii.add_row(adaptiveRow(_('Glow'), endLabeledSlider(settings, 'ascii-glow', 0, 100, _('None'), _('Strong')), narrow).row);
    const darkCharacters = new Adw.SwitchRow({title: _('Characters in dark areas'), subtitle: _('When off, dark areas stay black')});
    ascii.add_row(darkCharacters);
    settings.bind('ascii-dark-characters', darkCharacters, 'active', Gio.SettingsBindFlags.DEFAULT);
    const colorMask = new Adw.ExpanderRow({title: _('Only turn distinct colors into characters'),
        subtitle: _('Areas matching the background color keep the plain picture; pick the color from the video')});
    ascii.add_row(colorMask);
    // On/off switch for the mask feature itself
    const maskSwitch = new Adw.SwitchRow({title: _('Enable color mask')});
    colorMask.add_row(maskSwitch);
    settings.bind('ascii-color-mask-enabled', maskSwitch, 'active', Gio.SettingsBindFlags.DEFAULT);
    // Sensitivity slider (only active when mask is enabled)
    colorMask.add_row(adaptiveRow(_('Sensitivity'), endLabeledSlider(settings, 'ascii-color-mask', 1, 100,
        _('Subtle'), _('Everything but the background')), narrow).row);
    // Sensitivity slider (only active when mask is enabled)
    colorMask.add_row(adaptiveRow(_('Sensitivity'), endLabeledSlider(settings, 'ascii-color-mask', 1, 100,
        _('Subtle'), _('Everything but the background')), narrow).row);
    const bgEntry = new Adw.EntryRow({title: _('Background color (hex, e.g. 1f1f1f)')});
    colorMask.add_row(bgEntry);
    // shortcut: hex text entry instead of a color picker; upgrade if users ask for an eyedropper
    const syncEntry = (): void => {
        const v = settings.get_uint('ascii-background-color');
        bgEntry.text = v.toString(16).padStart(6, '0');
    };
    const applyEntry = (): void => {
        const m = /^([0-9a-fA-F]{1,6})$/.exec(bgEntry.text.trim());
        if (m) settings.set_uint('ascii-background-color', parseInt(m[1], 16));
    };
    bgEntry.connect('apply', applyEntry);
    settings.connect('changed::ascii-background-color', syncEntry);
    syncEntry();

    // Effects group (after ASCII)
    const effectsGroup = new Adw.PreferencesGroup({title: _('Effects')});
    page.add(effectsGroup);
    const grayscale = new Adw.SwitchRow({title: _('Black and white filter'), subtitle: _('Draw the video in grayscale')});
    effectsGroup.add(grayscale);
    settings.bind('grayscale-enabled', grayscale, 'active', Gio.SettingsBindFlags.DEFAULT);

    const sound = new Adw.PreferencesGroup({title: _('Sound')});
    page.add(sound);
    const soundRow = new Adw.ExpanderRow({title: _('Play the video\'s sound'), show_enable_switch: true});
    sound.add(soundRow);
    settings.bind('sound-enabled', soundRow, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
    const scale = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL, hexpand: true, draw_value: false, adjustment: new Gtk.Adjustment({lower: 0, upper: 100, step_increment: 1, page_increment: 10}), digits: 0, round_digits: 0});
    const percent = new Gtk.Label({xalign: 1, width_chars: 4, css_classes: ['dim-label']});
    const volume = new Gtk.Box({spacing: 12, hexpand: true});
    volume.append(scale);
    volume.append(percent);
    const showPercent = (): void => percent.set_label(`${Math.round(scale.get_value())}%`);
    scale.adjustment.connect('value-changed', showPercent);
    settings.bind('sound-volume', scale.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    showPercent();
    soundRow.add_row(adaptiveRow(_('Volume'), volume, narrow).row);

    const muteOther = new Adw.SwitchRow({title: _('Mute when another app plays sound'), subtitle: _('Music, videos in the browser and other players')});
    soundRow.add_row(muteOther);
    settings.bind('mute-with-other-audio', muteOther, 'active', Gio.SettingsBindFlags.DEFAULT);

    const muteOverview = new Adw.SwitchRow({title: _('Mute in the overview')});
    soundRow.add_row(muteOverview);
    settings.bind('mute-in-overview', muteOverview, 'active', Gio.SettingsBindFlags.DEFAULT);

    const soundAtStart = new Adw.SwitchRow({title: _('Play sound after login or unlock'), subtitle: _('When off, the video comes back silent when you turn on the computer or unlock the screen')});
    sound.add(soundAtStart);
    settings.bind('sound-at-session-start', soundAtStart, 'active', Gio.SettingsBindFlags.DEFAULT);

    const advancedGroup = new Adw.PreferencesGroup();
    page.add(advancedGroup);
    const advanced = new Adw.ExpanderRow({title: _('Advanced')});
    advancedGroup.add(advanced);
    const offload = new Adw.SwitchRow({title: _('Save CPU'), subtitle: _('The video may stutter for an instant when overlays open')});
    advanced.add_row(offload);
    settings.bind('graphics-offload', offload, 'active', Gio.SettingsBindFlags.DEFAULT);
    const syncOffload = (): void => {
        const ascii = settings.get_boolean('ascii-mode');
        offload.set_sensitive(!ascii);
        offload.set_subtitle(ascii ? _('No effect while ASCII mode is on') : offload.subtitle ?? '');
    };
    syncOffload();
    handlers.push(settings.connect('changed::ascii-mode', syncOffload));

    return page;
}

function pausePage(settings: Gio.Settings, handlers: number[], narrow: Array<(bp: Adw.Breakpoint) => void>): Adw.PreferencesPage {
    const page = new Adw.PreferencesPage({title: _('Pausing'), icon_name: 'media-playback-pause-symbolic'});

    const windows = new Adw.PreferencesGroup({title: _('Windows')});
    page.add(windows);
    windows.add(choiceRow(settings, 'pause-on-windows', _('Pause when there is a window'), [_('Never'), _('Fullscreen'), _('Maximized or fullscreen'), _('Focused on the monitor')], [_('Windows never pause the video'), _('Pauses when a window is fullscreen on the monitor'), _('Pauses with a maximized or fullscreen window on the monitor'), _('Also pauses when the focused window is on the monitor')], ['never', 'fullscreen', 'maximized', 'focused'], handlers, narrow));

    const energy = new Adw.PreferencesGroup({title: _('Power')});
    page.add(energy);
    const battery = new Adw.ExpanderRow({title: _('Pause on battery'), show_enable_switch: true});
    energy.add(battery);
    settings.bind('pause-on-battery', battery, 'enable-expansion', Gio.SettingsBindFlags.DEFAULT);
    const modeGroup = toggleGroup([_('Always'), _('Below')], [_('Always'), _('Below')]);
    battery.add_row(adaptiveRow(_('When'), modeGroup, narrow).row);
    bindToggleGroup(settings, 'battery-pause-mode', modeGroup, ['always', 'below'], s => s === 'always' ? 'always' : 'below', handlers);
    const threshold = new Adw.SpinRow({title: _('Threshold (%)'), adjustment: new Gtk.Adjustment({lower: 5, upper: 95, step_increment: 1, page_increment: 5})});
    battery.add_row(threshold);
    settings.bind('battery-threshold', threshold, 'value', Gio.SettingsBindFlags.DEFAULT);
    const syncThreshold = (): void => threshold.set_sensitive(settings.get_string('battery-pause-mode') === 'below');
    syncThreshold();
    handlers.push(settings.connect('changed::battery-pause-mode', syncThreshold));

    const saver = new Adw.SwitchRow({title: _('Pause in Power Saver mode'), subtitle: _('Power mode in the system settings')});
    energy.add(saver);
    settings.bind('pause-on-power-saver', saver, 'active', Gio.SettingsBindFlags.DEFAULT);

    const other = new Adw.PreferencesGroup({title: _('Other')});
    page.add(other);
    other.add(boolChoiceRow(settings, 'pause-in-overview', _('In the overview'), [_('Pause and show a frame'), _('Show the video live')], ['', _('Uses more resources while the overview is open')], handlers, narrow));
    const corners = boolChoiceRow(settings, 'overview-rounded-corners', _('Video corners'), [_('Rounded'), _('Square')], [_('Rounded corners use a little more GPU'), ''], handlers, narrow);
    other.add(corners);
    const syncCorners = (): void => corners.set_visible(!settings.get_boolean('pause-in-overview'));
    syncCorners();
    handlers.push(settings.connect('changed::pause-in-overview', syncCorners));
    other.add(choiceRow(settings, 'resume-mode', _('On resume'), [_('Continue where it stopped'), _('Start over')], [_('The video goes on from where it stopped'), _('Starts over if it was paused longer than the time below')], ['continue', 'restart'], handlers, narrow));
    const minutes = new Adw.SpinRow({title: _('Start over after (min)'), adjustment: new Gtk.Adjustment({lower: 1, upper: 120, step_increment: 1, page_increment: 5})});
    other.add(minutes);
    settings.bind('restart-after-minutes', minutes, 'value', Gio.SettingsBindFlags.DEFAULT);
    const syncMinutes = (): void => minutes.set_visible(settings.get_string('resume-mode') === 'restart');
    syncMinutes();
    handlers.push(settings.connect('changed::resume-mode', syncMinutes));

    return page;
}

function aboutPage(settings: Gio.Settings, handlers: number[], poDir: Gio.File): Adw.PreferencesPage {
    const page = new Adw.PreferencesPage({title: _('About'), icon_name: 'help-about-symbolic'});
    const group = new Adw.PreferencesGroup({title: 'Mabel', description: _('Mabel Ain\'t Boring Everyday Look: animated video wallpapers for Hyprland.')});
    page.add(group);

    const languages = listLanguages(poDir);
    const codes = ['', ...languages.map(l => l.code)];
    const language = new Adw.ComboRow({title: _('Language'), model: Gtk.StringList.new([_('System language'), ...languages.map(l => l.name)])});
    group.add(language);
    const fromSettings = (): void => {
        const i = codes.indexOf(settings.get_string('language'));
        const want = i >= 0 ? i : 0;
        if (language.selected !== want) language.set_selected(want);
    };
    fromSettings();
    handlers.push(settings.connect('changed::language', fromSettings));
    language.connect('notify::selected', () => {
        const code = codes[language.selected];
        if (code !== undefined && settings.get_string('language') !== code) settings.set_string('language', code);
    });

    group.add(new Adw.ActionRow({title: _('Version'), subtitle: '1.0 (Hyprland port)'}));
    group.add(new Adw.ActionRow({title: _('License'), subtitle: 'GPL-2.0-or-later'}));

    const repo = new Adw.ActionRow({title: _('Source code'), subtitle: 'https://github.com/pedroborraz/mabel', activatable: true});
    repo.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
    repo.connect('activated', () => new Gtk.UriLauncher({uri: 'https://github.com/pedroborraz/mabel'}).launch(null, null, () => {}));
    group.add(repo);

    return page;
}

function adaptiveRow(title: string, control: Gtk.Widget, narrow: Array<(bp: Adw.Breakpoint) => void>): {row: Adw.PreferencesRow; subtitle: Gtk.Label} {
    const titleLabel = new Gtk.Label({label: title, xalign: 0, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR});
    const subtitle = new Gtk.Label({xalign: 0, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, visible: false, css_classes: ['dim-label', 'caption']});
    subtitle.connect('notify::label', () => subtitle.set_visible(subtitle.label !== ''));
    const text = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2, hexpand: true, valign: Gtk.Align.CENTER});
    text.append(titleLabel);
    text.append(subtitle);
    control.set_valign(Gtk.Align.CENTER);
    const box = new Gtk.Box({spacing: 12, margin_top: 10, margin_bottom: 10, margin_start: 12, margin_end: 12});
    box.append(text);
    box.append(control);
    const row = new Adw.PreferencesRow({title, child: box, activatable: false});
    narrow.push(bp => {
        bp.add_setter(box, 'orientation', Gtk.Orientation.VERTICAL);
        bp.add_setter(box, 'spacing', 8);
        bp.add_setter(control, 'halign', Gtk.Align.FILL);
        bp.add_setter(control, 'hexpand', true);
    });
    return {row, subtitle};
}

function endLabeledSlider(settings: Gio.Settings, key: string, lower: number, upper: number, left: string, right: string): Gtk.Widget {
    const scale = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL, hexpand: true, draw_value: false, adjustment: new Gtk.Adjustment({lower, upper, step_increment: 1, page_increment: Math.max(1, (upper - lower) / 10)}), digits: 0, round_digits: 0});
    settings.bind(key, scale.adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    const box = new Gtk.Box({spacing: 8, hexpand: true});
    box.append(new Gtk.Label({label: left, css_classes: ['dim-label', 'caption']}));
    box.append(scale);
    box.append(new Gtk.Label({label: right, css_classes: ['dim-label', 'caption']}));
    return box;
}

function toggleGroup(labels: readonly string[], tooltips: readonly string[]): Adw.ToggleGroup {
    const group = new Adw.ToggleGroup({valign: Gtk.Align.CENTER});
    labels.forEach((label, i) => group.add(new Adw.Toggle({name: String(i), label, tooltip: tooltips[i] ?? label})));
    return group;
}

function bindToggleGroup(settings: Gio.Settings, key: string, group: Adw.ToggleGroup, values: readonly string[], parse: (s: string) => string, handlers: number[]): void {
    const fromSettings = (): void => {
        const i = values.indexOf(parse(settings.get_string(key)));
        if (i >= 0 && group.active !== i) group.set_active(i);
    };
    fromSettings();
    handlers.push(settings.connect(`changed::${key}`, fromSettings));
    group.connect('notify::active', () => {
        const v = values[group.active];
        if (v !== undefined && settings.get_string(key) !== v) settings.set_string(key, v);
    });
}

function dropDownRow(title: string, labels: readonly string[], help: readonly string[], narrow: Array<(bp: Adw.Breakpoint) => void>): {row: Gtk.Widget; drop: Gtk.DropDown; show: () => void} {
    const drop = new Gtk.DropDown({model: Gtk.StringList.new([...labels])});
    drop.set_list_factory(menuFactory(drop));
    const {row, subtitle} = adaptiveRow(title, drop, narrow);
    const show = (): void => {
        subtitle.set_label(help[drop.selected] ?? '');
        drop.set_tooltip_text(labels[drop.selected] ?? null);
    };
    drop.connect('notify::selected', show);
    return {row, drop, show};
}

function choiceRow(settings: Gio.Settings, key: string, title: string, labels: readonly string[], help: readonly string[], values: readonly string[], handlers: number[], narrow: Array<(bp: Adw.Breakpoint) => void>): Gtk.Widget {
    const {row, drop, show} = dropDownRow(title, labels, help, narrow);
    bindDropDown(settings, key, drop, values, s => s, handlers);
    show();
    return row;
}

function bindDropDown(settings: Gio.Settings, key: string, row: Gtk.DropDown, values: readonly string[], parse: (s: string) => string, handlers: number[]): void {
    const fromSettings = (): void => {
        const i = values.indexOf(parse(settings.get_string(key)));
        if (i >= 0 && row.selected !== i) row.set_selected(i);
    };
    fromSettings();
    handlers.push(settings.connect(`changed::${key}`, fromSettings));
    (row as Gtk.Widget).connect('notify::selected', () => {
        const v = values[row.selected];
        if (v !== undefined && settings.get_string(key) !== v) settings.set_string(key, v);
    });
}

function boolChoiceRow(settings: Gio.Settings, key: string, title: string, labels: readonly [string, string], help: readonly [string, string], handlers: number[], narrow: Array<(bp: Adw.Breakpoint) => void>): Gtk.Widget {
    const {row, drop, show} = dropDownRow(title, labels, help, narrow);
    const fromSettings = (): void => {
        const i = settings.get_boolean(key) ? 0 : 1;
        if (drop.selected !== i) drop.set_selected(i);
    };
    fromSettings();
    handlers.push(settings.connect(`changed::${key}`, fromSettings));
    drop.connect('notify::selected', () => {
        const v = drop.selected === 0;
        if (drop.selected <= 1 && settings.get_boolean(key) !== v) settings.set_boolean(key, v);
    });
    show();
    return row;
}

function menuFactory(widget: Gtk.DropDown): Gtk.SignalListItemFactory {
    const items = new Map<Gtk.ListItem, Gtk.Image>();
    const refresh = (): void => {
        for (const [item, check] of items) check.set_opacity(item.position === widget.selected ? 1 : 0);
    };
    const factory = new Gtk.SignalListItemFactory();
    factory.connect('setup', (_f, obj) => {
        const item = obj as Gtk.ListItem;
        const label = new Gtk.Label({xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.NONE, wrap: false});
        const check = new Gtk.Image({icon_name: 'object-select-symbolic'});
        const box = new Gtk.Box({spacing: 12});
        box.append(label);
        box.append(check);
        item.set_child(box);
        items.set(item, check);
    });
    factory.connect('bind', (_f, obj) => {
        const item = obj as Gtk.ListItem;
        const box = item.get_child() as Gtk.Box;
        (box.get_first_child() as Gtk.Label).set_label((item.get_item() as Gtk.StringObject).get_string());
        refresh();
    });
    factory.connect('teardown', (_f, obj) => items.delete(obj as Gtk.ListItem));
    (widget as Gtk.Widget).connect('notify::selected', refresh);
    return factory;
}

function chooseVideo(from: Gtk.Widget, onFile: (uri: string) => void, onCancel: () => void = () => {}): void {
    const filter = new Gtk.FileFilter({name: _('Videos')});
    for (const t of ['video/mp4', 'video/webm', 'video/x-matroska']) filter.add_mime_type(t);
    const filters = new Gio.ListStore({item_type: Gtk.FileFilter.$gtype});
    filters.append(filter);
    const dialog = new Gtk.FileDialog({title: _('Choose a video'), filters, default_filter: filter});
    const parent = from.get_root() as Gtk.Window | null;
    dialog.open(parent, null, (_d, res) => {
        try {
            const file = dialog.open_finish(res);
            if (file) onFile(file.get_uri()); else onCancel();
        } catch (e) {
            if (!(e instanceof GLib.Error && e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))) console.error(`[mabel-prefs] ${e}`);
            onCancel();
        }
    });
}

function perMonitorRow(settings: Gio.Settings, handlers: number[]): Adw.ExpanderRow {
    const expander = new Adw.ExpanderRow({title: _('Per monitor'), subtitle: _('The primary monitor plays the file above'), visible: false});
    let rows: Adw.ComboRow[] = [];
    let closed = false;
    let idle = 0;

    const choices = (): Record<string, string> => ({...(settings.get_value('monitor-videos').deepUnpack() as Record<string, string>)});
    const save = (id: string, value: string | null): void => {
        const all = choices();
        if (value === null) delete all[id]; else all[id] = value;
        settings.set_value('monitor-videos', new GLib.Variant('a{ss}', all));
    };
    const fileName = (uri: string): string => {
        try { return Gio.File.new_for_uri(uri).get_basename() ?? uri; } catch { return uri; }
    };
    const fill = (row: Adw.ComboRow, choice: string | undefined): void => {
        const items = [_('Same as main video'), _('No video'), _('Choose file…')];
        const own = choice !== undefined && choice !== 'none';
        if (own) items.push(fileName(choice));
        row.set_model(Gtk.StringList.new(items));
        row.set_selected(choice === undefined ? 0 : own ? 3 : 1);
        row.set_tooltip_text(own ? choice : null);
    };
    const refresh = (): void => {
        // Use a simple timeout to defer the hyprctl call, avoiding potential issues during page construction
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (closed) return GLib.SOURCE_REMOVE;
            doRefresh();
            return GLib.SOURCE_REMOVE;
        });
    };

    const doRefresh = (): void => {
        if (closed) return;
        const all = choices();
        try {
            // Use synchronous communicate to avoid GTask issues
            const proc = new Gio.Subprocess({argv: ['hyprctl', '-j', 'monitors'], flags: Gio.SubprocessFlags.STDOUT_PIPE});
            const result = proc.communicate_utf8(null, null) as [boolean, string, string];
            const stdout = result[1];
            const monitors = JSON.parse(stdout);
            if (!monitors || !Array.isArray(monitors)) return;
            for (const r of rows) expander.remove(r);
            rows = monitors.filter((m: any) => m.id !== monitors.find((p: any) => m.id === p.id)?.id).map((m: any) => {
                const row = new Adw.ComboRow({title: m.name});
                const monitorId = m.make + ':' + m.model + ':' + m.serial;
                row.connect('notify::selected', () => {
                    const picked = row.get_selected();
                    if (picked === 0) save(monitorId, null);
                    else if (picked === 1) save(monitorId, 'none');
                    else if (picked === 2) chooseVideo(row, uri => { save(monitorId, uri); refresh(); }, () => refresh());
                });
                expander.add_row(row);
                return row;
            });
            for (const r of rows) fill(r, all[r.get_title()]);
            expander.set_visible(rows.length > 0);
        } catch (e) {
            console.warn(`[mabel-prefs] monitor list: ${e}`);
        }
    };
    const refreshSoon = (): void => {
        if (idle !== 0 || closed) return;
        idle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { idle = 0; refresh(); return GLib.SOURCE_REMOVE; });
    };
    handlers.push(settings.connect('changed::monitor-videos', refreshSoon));
    handlers.push(settings.connect('changed::video-uri', () => expander.set_sensitive(settings.get_string('video-uri') !== '')));
    expander.set_sensitive(settings.get_string('video-uri') !== '');
    refresh();
    return expander;
}

/** Main entry point. */
function main(): void {
    // Initialize libadwaita before creating the application
    Adw.init();

    const app = createPreferencesApp();
    app.run([System.programInvocationName]);
}

main();