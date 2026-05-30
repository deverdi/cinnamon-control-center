const Applet = imports.ui.applet;
const PopupMenu = imports.ui.popupMenu;
const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const Util = imports.misc.util;
const Settings = imports.ui.settings;
const Main = imports.ui.main;

const GaussianBlur = require("./gaussian_blur");

function ControlCenterApplet(metadata, orientation, panel_height, instance_id) {
    this._init(metadata, orientation, panel_height, instance_id);
}

ControlCenterApplet.prototype = {
    __proto__: Applet.IconApplet.prototype,

    _init: function(metadata, orientation, panel_height, instance_id) {
        Applet.IconApplet.prototype._init.call(this, orientation, panel_height, instance_id);

        this.set_applet_icon_symbolic_name("preferences-system-symbolic");
        this.set_applet_tooltip(_("Control Center"));

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        // Remove style class to avoid theme interference
        this.menu.actor.remove_style_class_name('control-center-menu');
        this.menu.actor.remove_style_class_name('menu'); 
        this.menuManager.addMenu(this.menu);

        this._setting_volume = false;
        this._setting_brightness = false;
        this._volume_timeout_id = 0;
        this._brightness_timeout_id = 0;
        this._known_networks = [];
        this._last_wifi_scan = "";
        this._connecting_ssid = null;
        this._connecting_secured = false;
        this._wifi_password_prompt_ssid = null;
        this._wifi_error_ssid = null;
        this._wifi_error_message = null;
        this._wifi_success_ssid = null;
        this._wifi_expanded_ssid = null;
        this._wifi_success_timeout_id = 0;
        this._wifi_operation_id = 0;
        this._wifi_timeout_ids = [];
        this._wifi_spinner_timeout_ids = [];
        this._bt_timeout_id = 0;
        this._media_status = "Stopped";
        this._media_title = "Not Playing";
        this._media_artist = "Music";
        this._media_art_url = null;
        this._media_art_path = null;
        this._media_art_loading_url = null;
        this._media_length = 0;
        this._media_track_id = null;
        this._seeking_media = false;
        this._now_playing_progress_poll_id = 0;
        this._now_playing_progress_len_us = 0;
        this._media_player_bus = null;
        this._schema_cache = {};
        this._destroyed = false;
        this._detail_source_actor = null;
        this._detail_title = null;
        this._detail_content = null;
        this._airplay_bin = null;
        this._airplay_panel = null;
        this._airplay_content = null;
        this._focus_timer_id = 0;
        this._last_volume_boundary = null;
        this._last_brightness_boundary = null;
        this._panel_palette = null;
        this._panel_style_changed_id = 0;
        this._blur_background = null;
        this._blur_dimmer = null;
        this._blur_allocation_id = 0;
        this._blur_radius = 34;
        this.blur_enabled = true;
        this.radius_1x1 = 28;
        this.radius_1x2 = 28;
        this.radius_2x2 = 28;
        this.radius_1x4 = 28;
        this._radius_bindings_ready = false;

        this._init_settings(metadata.uuid, instance_id);

        this._build_ui();
        if (this.blur_enabled)
            this._init_blur_background();
        this._apply_panel_palette();
        if (this.panel && this.panel.actor)
            this._panel_style_changed_id = this.panel.actor.connect('style-changed', () => this._apply_panel_palette());
        this._update_status();
        this._update_sliders();
        this._update_media();
        this._update_modes();
        
        this.menu.connect('open-state-changed', (menu, open) => {
            if (open) {
                this._show_blur_background();
                this._animate_menu_open();
            } else {
                this._hide_blur_background();
                this._hide_wifi_networks();
                this._hide_detail_panel();
            }
        });

        this._update_loop_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            if (this._destroyed)
                return false;

            this._update_status();
            this._update_sliders();
            this._update_media();
            this._update_modes();
            
            if (this._modal_bin && this._modal_bin.visible && !this._wifi_password_prompt_ssid) {
                this._wifi_update_counter = (this._wifi_update_counter || 0) + 1;
                if (this._wifi_update_counter >= 2) { // Every 10 seconds instead of 5
                    this._wifi_update_counter = 0;
                    this._update_wifi_networks();
                }
            } else {
                this._wifi_update_counter = 0;
            }
            return true;
        });
    },

    _init_settings: function(uuid, instance_id) {
        try {
            this.settings = new Settings.AppletSettings(this, uuid, instance_id);
            this.settings.bind("radius-1x1", "radius_1x1", this._apply_card_radii);
            this.settings.bind("radius-1x2", "radius_1x2", this._apply_card_radii);
            this.settings.bind("radius-2x2", "radius_2x2", this._apply_card_radii);
            this.settings.bind("radius-1x4", "radius_1x4", this._apply_card_radii);
            
            this.settings.bind("use-panel-colors", "use_panel_colors", this._apply_panel_palette);
            this.settings.bind("menu-bg-color", "menu_bg_color", this._apply_panel_palette);
            this.settings.bind("card-bg-color", "card_bg_color", this._apply_panel_palette);
            this.settings.bind("card-hover-bg-color", "card_hover_bg_color", this._apply_panel_palette);
            this.settings.bind("modal-bg-color", "modal_bg_color", this._apply_panel_palette);
            this.settings.bind("text-color", "text_color", this._apply_panel_palette);
            this.settings.bind("border-color", "border_color", this._apply_panel_palette);
            this.settings.bind("blur-enabled", "blur_enabled");

            this._radius_bindings_ready = true;
        } catch (e) {
            global.logError("Control Center settings unavailable: " + e);
        }
    },

    _radius_for_card: function(kind) {
        if (kind === "1x1")
            return this.radius_1x1;
        if (kind === "1x4")
            return this.radius_1x4;
        if (kind === "2x2")
            return this.radius_2x2;
        return this.radius_1x2;
    },

    _set_card_style: function(actor, kind, base_style) {
        if (!actor)
            return;

        actor._cc_card_kind = kind;
        actor._cc_card_base_style = base_style;
        this._apply_card_style(actor);

        if (!actor._hover_connected) {
            actor.connect('enter-event', () => {
                actor._cc_hovered = true;
                this._apply_card_style(actor);
            });
            actor.connect('leave-event', () => {
                actor._cc_hovered = false;
                this._apply_card_style(actor);
            });
            actor._hover_connected = true;
        }
    },

    _apply_card_style: function(actor) {
        if (!actor || !actor._cc_card_base_style) return;
        let p = this._panel_palette || this._read_panel_palette();
        let bg = actor._cc_hovered ? p.card_hover_bg : p.card_bg;
        actor.set_style(actor._cc_card_base_style + " border-radius: " + this._radius_for_card(actor._cc_card_kind) + "px; background-color: " + bg + "; border: 1px solid " + p.border + "; color: " + p.text + ";");
    },

    _apply_card_radii: function() {
        let actors = [
            this.wifi_item ? this.wifi_item.actor : null,
            this.bt_item ? this.bt_item.actor : null,
            this.music_box,
            this.airdrop_item ? this.airdrop_item.actor : null,
            this.focus_box,
            this.darkmode_box,
            this.screenshot_box,
            this.brightness_box,
            this.sound_box
        ];

        for (let i = 0; i < actors.length; i++) {
            let actor = actors[i];
            if (actor && actor._cc_card_base_style)
                this._apply_card_style(actor);
        }
    },

    _rgba_string: function(color, alpha_override) {
        let alpha = alpha_override !== undefined ? alpha_override : ((color.alpha === undefined ? 255 : color.alpha) / 255);
        return "rgba(" + color.red + ", " + color.green + ", " + color.blue + ", " + alpha.toFixed(3) + ")";
    },

    _fallback_color: function(red, green, blue, alpha) {
        return { red: red, green: green, blue: blue, alpha: alpha };
    },

    _read_panel_palette: function() {
        if (!this.use_panel_colors) {
            return {
                menu_bg: this.menu_bg_color,
                submenu_bg: this.modal_bg_color,
                card_bg: this.card_bg_color,
                card_hover_bg: this.card_hover_bg_color,
                text: this.text_color,
                border: this.border_color,
                fg: this.text_color, // fallback for rgba_string usage
                shadow: "rgba(0, 0, 0, 0.4)"
            };
        }

        let panel = this.panel || (Main.panelManager && Main.panelManager.panels && Main.panelManager.panels.length ? Main.panelManager.panels[0] : null);
        let bg = this._fallback_color(35, 35, 35, 230);
        let fg = this._fallback_color(255, 255, 255, 255);

        try {
            if (panel && panel.actor) {
                let node = panel.actor.get_theme_node();
                let panel_bg = node.get_background_color();
                let panel_fg = node.get_foreground_color();
                if (panel_bg)
                    bg = panel_bg;
                if (panel_fg)
                    fg = panel_fg;
            }
        } catch (e) {
            global.logError("ControlCenter: Error reading panel palette: " + e);
        }

        let panel_alpha = (bg.alpha === undefined ? 255 : bg.alpha) / 255;

        return {
            bg: bg,
            fg: fg,
            panel_alpha: panel_alpha,
            // Match panel background EXACTLY
            menu_bg: this._rgba_string(bg, panel_alpha), 
            submenu_bg: this._rgba_string(bg, Math.min(1.0, panel_alpha + 0.1)),
            // Buttons ("cards") use panel color with lower opacity
            card_bg: this._rgba_string(bg, panel_alpha * 0.4),
            card_hover_bg: this._rgba_string(bg, Math.min(1.0, panel_alpha * 0.6 + 0.1)),
            control_bg: this._rgba_string(fg, 0.12),
            border: this._rgba_string(fg, 0.15),
            text: this._rgba_string(fg, 1.0),
            shadow: this._rgba_string(this._fallback_color(0, 0, 0, 255), 0.4)
        };
    },

    _parse_color: function(color_string, fallback_alpha) {
        let [ok, color] = Clutter.Color.from_string(color_string || "rgba(28,28,30,0.40)");
        if (!ok)
            [ok, color] = Clutter.Color.from_string("rgba(28,28,30,0.40)");
        if (fallback_alpha !== undefined)
            color.alpha = fallback_alpha;
        return color;
    },

    _init_blur_background: function() {
        if (this._blur_background)
            return;

        try {
            if (!Meta.is_wayland_compositor()) {
                this._blur_background = Meta.X11BackgroundActor.new_for_display(global.display);
            } else {
                this._blur_background = new Clutter.Actor({
                    width: global.stage.width,
                    height: global.stage.height
                });
            }

            if (!Meta.is_wayland_compositor()) {
                this._blur_background.add_effect_with_name("blur", new GaussianBlur.GaussianBlurEffect({
                    radius: this._blur_radius,
                    brightness: 1,
                    width: 0,
                    height: 0
                }));
            } else {
                this._blur_background.add_effect_with_name("blur", new Clutter.BlurEffect());
            }

            this._blur_dimmer = new Clutter.Actor({
                x_expand: true,
                y_expand: true,
                width: this._blur_background.width,
                height: this._blur_background.height,
                background_color: this._parse_color("rgba(28,28,30,0.32)")
            });

            this._blur_background.connect("notify::size", () => {
                if (this._blur_dimmer) {
                    this._blur_dimmer.set_width(this._blur_background.width);
                    this._blur_dimmer.set_height(this._blur_background.height);
                }
            });

            this._blur_background.add_child(this._blur_dimmer);
            global.overlay_group.add_child(this._blur_background);
            this._blur_background.hide();
        } catch (e) {
            global.logError("ControlCenter: Failed to initialize blur background: " + e);
            this._blur_background = null;
            this._blur_dimmer = null;
        }
    },

    _sync_blur_clip: function() {
        if (!this._blur_background || !this.menu || !this.menu.actor)
            return;

        let actor = this.menu.actor;
        if (!actor.visible || actor.width <= 0 || actor.height <= 0) {
            this._blur_background.set_clip(0, 0, 0, 0);
            return;
        }

        this._blur_background.set_clip(actor.x, actor.y, actor.width, actor.height);

        if (this._blur_dimmer) {
            let p = this._panel_palette || this._read_panel_palette();
            this._blur_dimmer.set_background_color(this._parse_color(p.menu_bg, 82));
        }
    },

    _show_blur_background: function() {
        if (!this.blur_enabled)
            return;
        if (!this._blur_background)
            this._init_blur_background();
        if (!this._blur_background)
            return;

        this._sync_blur_clip();
        try {
            let menu_parent = this.menu.actor.get_parent();
            if (menu_parent && this._blur_background.get_parent() === menu_parent)
                menu_parent.set_child_below_sibling(this._blur_background, this.menu.actor);
        } catch (e) {
            global.logError("ControlCenter: Failed to lower blur background: " + e);
        }
        this._blur_background.show();

        if (!this._blur_allocation_id && this.menu && this.menu.actor) {
            this._blur_allocation_id = this.menu.actor.connect("notify::allocation", () => {
                this._sync_blur_clip();
            });
        }

        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._sync_blur_clip();
            return false;
        });
    },

    _hide_blur_background: function() {
        if (this._blur_allocation_id && this.menu && this.menu.actor) {
            this.menu.actor.disconnect(this._blur_allocation_id);
            this._blur_allocation_id = 0;
        }
        if (this._blur_background)
            this._blur_background.hide();
    },

    _destroy_blur_background: function() {
        this._hide_blur_background();
        if (!this._blur_background)
            return;

        let blur = this._blur_background.get_effect("blur");
        if (blur)
            this._blur_background.remove_effect(blur);
        if (this._blur_dimmer) {
            this._blur_background.remove_child(this._blur_dimmer);
            this._blur_dimmer.destroy();
            this._blur_dimmer = null;
        }
        global.overlay_group.remove_actor(this._blur_background);
        this._blur_background.destroy();
        this._blur_background = null;
    },

    _panel_material_style: function(padding, radius, shadow_alpha) {
        let p = this._panel_palette || this._read_panel_palette();
        return "padding: " + padding + "; border-radius: " + radius + "px; " +
            "background-color: " + p.submenu_bg + "; color: " + p.text + "; " +
            "border: 1px solid " + p.border + "; " +
            "box-shadow: 0 12px 36px " + (p.shadow || "rgba(0,0,0,0.4)") + ";";
    },

    _card_material_style: function() {
        let p = this._panel_palette || this._read_panel_palette();
        return " background-color: " + p.card_bg + "; border: 1px solid " + p.border + "; color: " + p.text + ";";
    },

    _apply_panel_palette: function() {
        this._panel_palette = this._read_panel_palette();
        
        // Applet on panel should be fully transparent
        this.actor.set_style("background-color: transparent !important; border: none !important; box-shadow: none !important;");

        if (this.menu && this.menu.actor) {
            let menu_style = "background-color: rgba(255, 255, 255, 0.04) !important; " +
                             "background-image: none !important; " +
                             "background-gradient-direction: none !important; " +
                             "color: " + this._panel_palette.text + " !important; " +
                             "border-color: " + this._panel_palette.border + " !important; " +
                             "border: 1px solid " + this._panel_palette.border + " !important; " +
                             "border-radius: 42px !important; " +
                             "padding: 18px !important;";
            
            // Apply the actual color to the main actor
            this.menu.actor.set_style(menu_style);
            
            // BoxPointer (the popup bubble) often has a 'bin' child that holds the background
            if (this.menu.actor._delegate && this.menu.actor._delegate._container) {
                this.menu.actor._delegate._container.set_style("background-color: transparent !important; background-image: none !important; border: none !important; box-shadow: none !important;");
            }

            // Force all internal layers to be completely transparent
            if (this.menu.box) {
                this.menu.box.set_style("background-color: transparent !important; background-image: none !important; border: none !important;");
            }
            if (this.menu._contentBox) {
                this.menu._contentBox.set_style("background-color: transparent !important; background-image: none !important; border: none !important;");
            }
        }

        
        if (this.wifi_modal)
            this.wifi_modal.set_style(this._panel_material_style("12px", 30, 0.9));
        if (this.detail_panel)
            this.detail_panel.set_style(this._panel_material_style(this._detail_full_panel ? "14px" : "12px", 30, 0.9));
        if (this._airplay_panel)
            this._airplay_panel.set_style(this._panel_material_style("10px", 24, 0.9) + " width: 294px; min-width: 294px; max-width: 294px;");
        
        this._apply_card_radii();
        this._sync_blur_clip();
    },

    _build_ui: function() {
        this.menu.actor.style = ""; // Palette is applied after UI construction.

        this.view_container = new St.Widget({ layout_manager: new Clutter.BinLayout() });
        this.view_container.set_width(376);
        this.view_container.set_style("width: 376px; min-width: 376px; max-width: 376px; height: 528px; min-height: 528px; max-height: 528px;");
        this.menu.addActor(this.view_container);

        // Overlay layer for popovers - FixedLayout respects set_position()
        this._overlay = new St.Widget({ layout_manager: new Clutter.FixedLayout() });
        this._overlay.set_width(376);
        this._overlay.set_size(376, 528);
        this._overlay.set_clip(0, 0, 376, 528);
        this._overlay.set_style("width: 376px; min-width: 376px; max-width: 376px; height: 528px; min-height: 528px; max-height: 528px;");

        this.main_box = new St.BoxLayout({ vertical: true });
        this.main_box.set_style("width: 376px; padding: 14px; transition-duration: 200ms;");
        this.view_container.add_actor(this.main_box);

        let w_1x1 = 85;
        let w_1x2 = 182;
        let w_1x4 = 376;
        let h_1x1 = 70;
        let h_1x2 = 70;
        let h_2x2 = 150; // 70 + 10 (gap) + 70
        let gap_x = 12;
        let gap_y = 10;

        // --- ROW 1 & 2: Connectivity (Left, two 1x2) | Now Playing (Right, one 2x2) ---
        let row1 = new St.BoxLayout({ vertical: false });
        row1.set_style("margin-bottom: " + gap_y + "px;");
        this.main_box.add_actor(row1);

        let col1_left = new St.BoxLayout({ vertical: true });
        col1_left.set_style("width: " + w_1x2 + "px; margin-right: " + gap_x + "px;");
        row1.add_actor(col1_left);

        this.wifi_item = this._create_conn_item(
            "network-wireless-symbolic", "Wi-Fi", "Connected", 
            () => this._toggle_wifi(),
            () => { this._show_wifi_networks(); }
        );
        this._set_card_style(this.wifi_item.actor, "1x2", "width: " + w_1x2 + "px; min-width: " + w_1x2 + "px; max-width: " + w_1x2 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px; margin-bottom: " + gap_y + "px; padding: 0;");
        
        this.bt_item = this._create_conn_item(
            "bluetooth-active-symbolic", "Bluetooth", "On", 
            () => this._toggle_bt(),
            () => this._show_bluetooth_detail()
        );
        this._set_card_style(this.bt_item.actor, "1x2", "width: " + w_1x2 + "px; min-width: " + w_1x2 + "px; max-width: " + w_1x2 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px; padding: 0;");
        
        col1_left.add_actor(this.wifi_item.actor);
        col1_left.add_actor(this.bt_item.actor);

        // Music Box (2x2)
        let col1_right = new St.BoxLayout({ vertical: true });
        row1.add_actor(col1_right);

        this.music_box = new St.BoxLayout({ vertical: true, style_class: 'control-center-box' });
        this._set_card_style(this.music_box, "2x2", "width: " + w_1x2 + "px; min-width: " + w_1x2 + "px; max-width: " + w_1x2 + "px; height: " + h_2x2 + "px; min-height: " + h_2x2 + "px; max-height: " + h_2x2 + "px; padding: 0;");
        
        let music_content = new St.BoxLayout({ vertical: true });
        music_content.set_style("align-items: stretch; width: 148px; min-width: 148px; max-width: 148px; height: 130px; min-height: 130px; max-height: 130px; padding: 10px;");

        this.music_top_row = new St.BoxLayout({ vertical: false });
        this.music_top_row.set_style("width: 100%; height: 46px;");
        this.music_art_frame = new St.Bin();
        this.music_art_frame.set_style(this._media_art_frame_style(42, 10, ""));
        this.music_art = new St.Icon({ icon_name: "audio-x-generic-symbolic", icon_size: 22 });
        this.music_art_frame.set_child(this.music_art);
        this.music_top_row.add_actor(this.music_art_frame);
        let music_spacer = new St.Widget({ x_expand: true });
        this.music_top_row.add_actor(music_spacer);
        this.music_airplay_btn = this._create_media_button("audio-speakers-symbolic", () => this._show_sound_detail());
        this.music_airplay_btn.set_style("margin-top: 1px;");
        this.music_top_row.add_actor(this.music_airplay_btn);
        music_content.add_actor(this.music_top_row);

        this.music_title_label = new St.Label({ text: "Not Playing", style_class: "control-center-label-bold", style: "font-size: 12px; margin-top: 7px;" });
        this.music_artist_label = new St.Label({ text: "Music", style_class: "control-center-label-dim", style: "font-size: 11px; margin-top: 2px;" });
        this.music_empty_label = new St.Label({ text: "Not Playing", style_class: "control-center-label-dim", style: "font-size: 12px; font-weight: 400; margin-top: 58px;" });
        music_content.add_actor(this.music_title_label);
        music_content.add_actor(this.music_artist_label);
        music_content.add_actor(this.music_empty_label);

        let controls = new St.BoxLayout({ vertical: false, style_class: 'control-center-media-controls' });
        controls.set_style("margin-top: 9px; align-items: center;");
        this.music_controls = controls;
        this.music_prev_btn = this._create_media_button("media-skip-backward-symbolic", () => this._playerctl("previous"));
        this.music_play_btn = this._create_media_button("media-playback-start-symbolic", () => this._playerctl("play-pause"));
        this.music_next_btn = this._create_media_button("media-skip-forward-symbolic", () => this._playerctl("next"));
        controls.add_actor(this.music_prev_btn);
        controls.add_actor(this.music_play_btn);
        controls.add_actor(this.music_next_btn);
        music_content.add_actor(controls);
        this.music_top_row.visible = false;
        this.music_title_label.visible = false;
        this.music_artist_label.visible = false;
        this.music_controls.visible = false;
        
        this.music_box.add_actor(music_content);
        this.music_box.reactive = true;
        this.music_box.connect('button-press-event', () => {
            this._show_now_playing_detail();
            return false;
        });
        col1_right.add_actor(this.music_box);

        // --- ROW 3: AirDrop (1x2) | Focus (1x2) ---
        let row3 = new St.BoxLayout({ vertical: false });
        row3.set_style("margin-bottom: " + gap_y + "px;");
        this.main_box.add_actor(row3);

        this.airdrop_item = this._create_conn_item(
            "folder-publicshare-symbolic", "Sharing", "Nearby", 
            () => this._show_sharing_detail(),
            () => this._show_sharing_detail()
        );
        this._set_card_style(this.airdrop_item.actor, "1x2", "width: " + w_1x2 + "px; min-width: " + w_1x2 + "px; max-width: " + w_1x2 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px; margin-right: " + gap_x + "px; padding: 0;");
        row3.add_actor(this.airdrop_item.actor);

        this.focus_box = this._create_action_tile("notifications-symbolic", "Focus", "large", () => this._show_focus_detail());
        this._set_card_style(this.focus_box, "1x2", "width: " + w_1x2 + "px; min-width: " + w_1x2 + "px; max-width: " + w_1x2 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px;");
        row3.add_actor(this.focus_box);

        // --- ROW 4: Dark Mode (1x1) | Screenshot (1x1) | Empty Space ---
        let row4 = new St.BoxLayout({ vertical: false });
        row4.set_style("margin-bottom: " + gap_y + "px;");
        this.main_box.add_actor(row4);

        this.darkmode_box = this._create_action_tile("weather-clear-night-symbolic", "Dark Mode", "small", () => this._toggle_darkmode());
        this._set_card_style(this.darkmode_box, "1x1", "width: " + w_1x1 + "px; min-width: " + w_1x1 + "px; max-width: " + w_1x1 + "px; height: " + h_1x1 + "px; min-height: " + h_1x1 + "px; max-height: " + h_1x1 + "px; margin-right: " + gap_x + "px;");
        row4.add_actor(this.darkmode_box);

        this.screenshot_box = this._create_action_tile("camera-photo-symbolic", "Screenshot", "small", () => this._take_screenshot());
        this._set_card_style(this.screenshot_box, "1x1", "width: " + w_1x1 + "px; min-width: " + w_1x1 + "px; max-width: " + w_1x1 + "px; height: " + h_1x1 + "px; min-height: " + h_1x1 + "px; max-height: " + h_1x1 + "px;");
        row4.add_actor(this.screenshot_box);

        // --- ROW 5: Display Slider (1x4) ---
        this.brightness_box = new St.BoxLayout({ vertical: true, style_class: 'control-center-box' });
        this._set_card_style(this.brightness_box, "1x4", "padding: 0; margin-bottom: " + gap_y + "px; width: " + w_1x4 + "px; min-width: " + w_1x4 + "px; max-width: " + w_1x4 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px;");
        let brightness_header = this._create_slider_header("Display");
        brightness_header.actor.reactive = true;
        brightness_header.actor.connect('button-press-event', () => {
            this._show_display_detail();
            return true;
        });
        this.brightness_value_label = brightness_header.value;
        this.brightness_box.add_actor(brightness_header.actor);
        this.brightness_slider = this._add_slider(this.brightness_box, "display-brightness-symbolic", (icon) => {
            this.brightness_icon = icon;
            return null;
        }, (slider, value) => this._set_brightness(value));
        this.main_box.add_actor(this.brightness_box);

        // --- ROW 6: Sound Slider (1x4) ---
        this.sound_box = new St.BoxLayout({ vertical: true, style_class: 'control-center-box' });
        this._set_card_style(this.sound_box, "1x4", "padding: 0; width: " + w_1x4 + "px; min-width: " + w_1x4 + "px; max-width: " + w_1x4 + "px; height: " + h_1x2 + "px; min-height: " + h_1x2 + "px; max-height: " + h_1x2 + "px;");
        let sound_header = this._create_slider_header("Sound");
        sound_header.actor.reactive = true;
        sound_header.actor.connect('button-press-event', () => {
            this._show_sound_detail();
            return true;
        });
        this.volume_value_label = sound_header.value;
        this.sound_box.add_actor(sound_header.actor);
        this.volume_slider = this._add_slider(this.sound_box, "audio-volume-high-symbolic", (icon) => {
            this.volume_icon = icon;
            return () => this._toggle_mute();
        }, (slider, value) => this._set_volume(value));
        this.main_box.add_actor(this.sound_box);

        // Transparent backdrop - shown behind wifi modal to capture clicks outside it
        this._modal_backdrop = new St.Button({ reactive: true });
        this._modal_backdrop.set_style("background-color: transparent;");
        this._modal_backdrop.connect('clicked', () => {
            this._hide_wifi_networks();
            this._hide_airplay_overlay();
            this._hide_detail_panel();
        });
        this.view_container.add_actor(this._modal_backdrop);
        this._modal_backdrop.hide();
        this.view_container.add_actor(this._overlay);

        this._build_wifi_modal();
        this._build_detail_panel();
    },

    _build_wifi_modal: function() {
        this.wifi_modal = new St.BoxLayout({ vertical: true, style_class: 'control-center-menu control-center-submenu-panel', reactive: true });
        this.wifi_modal.set_style(this._panel_material_style("12px", 30, 0.9));
        this.wifi_modal.set_width(220);

        this._modal_bin = new St.Bin({ child: this.wifi_modal, x_align: Clutter.ActorAlign.START });
        this._modal_bin.set_style("width: 220px; min-width: 220px; max-width: 220px;");

        this._overlay.add_actor(this._modal_bin);
        this._modal_bin.hide();

        // Header
        let header = new St.BoxLayout({ vertical: false, x_expand: true });
        header.set_style("margin-bottom: 12px; height: 32px; align-items: center;");

        let back_btn = new St.Button({ style_class: 'control-center-box control-center-box-hoverable' });
        back_btn.set_style("border-radius: 16px; width: 32px; height: 32px; margin-right: 8px; padding: 0;");
        let back_icon = new St.Icon({ icon_name: "go-previous-symbolic", icon_size: 14 });
        back_icon.set_style("margin: 0;");
        let back_bin = new St.Bin({ child: back_icon, x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE });
        back_btn.set_child(back_bin);
        this._connect_press_animation(back_btn);
        back_btn.connect('clicked', () => { this._hide_wifi_networks(); });
        header.add_actor(back_btn);

        let title = new St.Label({ text: "Wi-Fi", style_class: "control-center-label-bold", x_expand: true });
        title.set_style("font-size: 13px; margin-bottom: 2px;");
        header.add_actor(title);

        // Toggle Switch in Header
        this.wifi_modal_toggle = new St.Button({ reactive: true, can_focus: true });
        this.wifi_modal_toggle.set_style("width: 42px; height: 22px; border-radius: 11px; background-color: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.1); transition-duration: 200ms;");
        
        this._wifi_toggle_thumb = new St.Widget({ style: "width: 16px; height: 16px; border-radius: 8px; background-color: white; margin: 2px; transition-duration: 200ms;" });
        this.wifi_modal_toggle.set_child(this._wifi_toggle_thumb);
        
        this.wifi_modal_toggle.connect('clicked', () => { this._toggle_wifi(); });
        header.add_actor(this.wifi_modal_toggle);

        this.wifi_modal.add_actor(header);

        // Network List Area
        this.network_scroll = new St.ScrollView({ x_fill: true, y_fill: true, y_align: St.Align.START, x_expand: true, y_expand: true });
        this.network_box = new St.BoxLayout({ vertical: true, style_class: 'control-center-submenu-content' });
        this.network_scroll.add_actor(this.network_box);
        this.wifi_modal.add_actor(this.network_scroll);

        // Fixed Footer for Wi-Fi Settings
        let footer = new St.BoxLayout({ vertical: true, x_expand: true });
        let sep = new St.BoxLayout({ style: "height: 1px; background-color: rgba(255,255,255,0.1); margin: 8px 0;" });
        footer.add_actor(sep);

        let settings_btn = new St.Button({ style_class: 'control-center-check-row' });
        let settings_box = new St.BoxLayout({ vertical: false, x_expand: true });
        settings_box.set_style("align-items: center;");
        let settings_icon = new St.Icon({ icon_name: "emblem-system-symbolic", icon_size: 14, style_class: "control-center-source-icon" });
        settings_icon.set_style("margin-right: 8px;");
        settings_box.add_actor(settings_icon);
        settings_box.add_actor(new St.Label({ text: "Wi-Fi Settings", style_class: "control-center-row-title", x_expand: true }));
        settings_btn.set_child(settings_box);
        settings_btn.connect('clicked', () => {
            this._open_network_settings();
            this.menu.close();
        });
        this._connect_press_animation(settings_btn);
        footer.add_actor(settings_btn);

        this.wifi_modal.add_actor(footer);
    },


    _build_detail_panel: function() {
        this.detail_panel = new St.BoxLayout({ vertical: true, style_class: 'control-center-menu', reactive: true });
        this.detail_panel.set_style(this._panel_material_style("12px", 30, 0.9));
        this.detail_panel.set_width(220);

        this._detail_bin = new St.Bin({ child: this.detail_panel, x_align: Clutter.ActorAlign.START });
        this._detail_bin.set_style("width: 220px; min-width: 220px; max-width: 220px;");
        this._overlay.add_actor(this._detail_bin);
        this._detail_bin.hide();

        let header = new St.BoxLayout({ vertical: false, x_expand: true });
        header.set_style("margin-bottom: 12px; height: 32px; align-items: center;");

        let back_btn = new St.Button({ style_class: 'control-center-box control-center-box-hoverable' });
        back_btn.set_style("border-radius: 16px; width: 32px; height: 32px; margin-right: 8px; padding: 0;");
        let back_icon = new St.Icon({ icon_name: "go-previous-symbolic", icon_size: 14 });
        back_icon.set_style("margin: 0;"); 
        
        // Use a bin to perfectly center the icon inside the 32x32 button
        let icon_bin = new St.Bin({ child: back_icon, x_align: St.Align.MIDDLE, y_align: St.Align.MIDDLE });
        back_btn.set_child(icon_bin);
        
        this._connect_press_animation(back_btn);
        back_btn.connect('clicked', () => this._hide_detail_panel());
        header.add_actor(back_btn);

        this._detail_title = new St.Label({ text: "", style_class: "control-center-label-bold", x_expand: true });
        this._detail_title.set_style("font-size: 13px; margin-bottom: 2px;"); // Slight adjustment for label baseline
        header.add_actor(this._detail_title);
        this.detail_panel.add_actor(header);

        this._detail_content = new St.BoxLayout({ vertical: true });
        this.detail_panel.add_actor(this._detail_content);
    },


    _start_spinner: function(spinner) {
        spinner.visible = true;
        spinner.pivot_point = new Clutter.Point({ x: 0.5, y: 0.5 });
        this._spinner_angle = 0;
        if (this._spinner_timeout) GLib.source_remove(this._spinner_timeout);
        this._spinner_timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => {
            if (!spinner.visible || !spinner.get_stage()) return false;
            this._spinner_angle = (this._spinner_angle + 10) % 360;
            spinner.set_rotation_angle(Clutter.RotateAxis.Z_AXIS, this._spinner_angle);
            return true;
        });
    },

    _animate_menu_open: function() {
        if (!this.menu || !this.menu.actor || !this.menu.actor.ease)
            return;

        this.menu.actor.opacity = 0;
        this.menu.actor.translation_y = -8;
        this.menu.actor.scale_x = 0.98;
        this.menu.actor.scale_y = 0.98;
        this.menu.actor.ease({
            opacity: 255,
            translation_y: 0,
            scale_x: 1.0,
            scale_y: 1.0,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD
        });
    },

    _stop_spinner: function(spinner) {
        spinner.visible = false;
        if (this._spinner_timeout) {
            GLib.source_remove(this._spinner_timeout);
            this._spinner_timeout = 0;
        }
    },

    _create_action_tile: function(icon_name, title, size, callback) {
        let btn = new St.Button({ style_class: 'control-center-box control-center-box-hoverable' });
        let content = new St.BoxLayout({ vertical: size === "small" });
        
        let icon_container = new St.Bin();
        let icon_bg = new St.BoxLayout({ style_class: 'control-center-button', vertical: false });
        icon_bg.set_style("align-items: center; justify-content: center; width: 56px; height: 56px; border-radius: 28px;");
        let icon = new St.Icon({ icon_name: icon_name, icon_size: 20 });
        icon_bg.add_actor(icon);
        icon_container.set_child(icon_bg);
        
        content.add_actor(icon_container);

        let label = new St.Label({
            text: title,
            style_class: "control-center-label-bold"
        });
        
        if (size === "small") {
            content.set_style("align-items: center; justify-content: center; width: 100%; height: 100%;");
            icon_container.set_style("margin: 0;");
            label.set_style("font-size: 9px; text-align: center;");
        } else {
            content.set_style("align-items: center; width: 100%; height: 100%; padding: 0 10px;");
            label.set_style("margin-left: 9px; font-size: 12px;");
        }

        if (size !== "small")
            content.add_actor(label);
        let status_label = new St.Label({
            text: "",
            style_class: "control-center-label-dim"
        });
        status_label.set_style(size === "small" ? "font-size: 10px; text-align: center; margin-top: 2px;" : "font-size: 11px; margin-left: 10px; margin-top: 2px;");
        if (size === "large")
            content.add_actor(status_label);
        btn.set_child(content);
        btn._cc_icon_bg = icon_bg;
        btn._cc_status = status_label;

        if (callback)
            btn.connect('clicked', callback);
        this._connect_press_animation(btn);

        return btn;
    },

    _create_media_button: function(icon_name, callback) {
        let btn = new St.Button({ style_class: 'control-center-media-button' });
        let icon = new St.Icon({ icon_name: icon_name, icon_size: 14 });
        icon.set_style("margin: 8px;");
        btn.set_child(icon);
        btn._cc_icon = icon;

        if (callback)
            btn.connect('clicked', callback);
        this._connect_press_animation(btn);

        return btn;
    },

    _create_conn_item: function(icon_name, title, status, on_toggle, on_body) {
        let container = new St.BoxLayout({ vertical: true, style_class: 'control-center-box' });
        
        let row = new St.BoxLayout({ vertical: false });
        row.set_style("height: 70px;");

        // Icon Button (Toggle)
        let icon_btn = new St.Button({ style_class: 'control-center-button' });
        let icon = new St.Icon({ icon_name: icon_name, icon_size: 18 });
        icon.set_style("margin: 12px;");
        icon_btn.set_child(icon);
        if (on_toggle) icon_btn.connect('clicked', on_toggle);
        icon_btn.set_style("margin: 14px 0 14px 10px; width: 42px; height: 42px; border-radius: 21px;");
        this._connect_press_animation(icon_btn);

        // Body Button (Dropdown/Menu)
        let body_btn = new St.Button({ style_class: 'control-center-body-btn', x_expand: true, y_expand: true });
        let body_box = new St.BoxLayout({ vertical: false });
        body_box.set_style("align-items: center; width: 100%; height: 100%; padding-right: 10px;");
        
        let texts = new St.BoxLayout({ vertical: true, x_expand: true });
        texts.set_style("margin-left: 10px; justify-content: center;");
        texts.add_actor(new St.Label({ text: title, style_class: "control-center-label-bold", style: "font-size: 13px;" }));
        let s_label = new St.Label({ text: status, style_class: "control-center-label-dim", style: "margin-top: 2px;" });
        texts.add_actor(s_label);
        body_box.add_actor(texts);

        let chevron = new St.Icon({ icon_name: "go-next-symbolic", icon_size: 14, style_class: "control-center-chevron" });
        body_box.add_actor(chevron);
        
        body_btn.set_child(body_box);
        if (on_body) body_btn.connect('clicked', on_body);
        body_btn.set_style("margin: 4px;");
        this._connect_press_animation(body_btn);

        row.add_actor(icon_btn);
        row.add_actor(body_btn);
        container.add_actor(row);

        return { actor: container, icon: icon_btn, status: s_label };
    },

    _toggle_darkmode: function() {
        let color_settings = this._get_settings("org.gnome.desktop.interface");
        if (color_settings && this._settings_has_key(color_settings, "color-scheme")) {
            let current = this._settings_get_string(color_settings, "color-scheme", "default");
            this._settings_set_string(color_settings, "color-scheme", current === "prefer-dark" ? "default" : "prefer-dark");
            this._update_modes();
            return;
        }

        this._open_settings("themes");
    },

    _toggle_focus: function() {
        let target = this._get_focus_settings();
        if (!target) {
            this._open_settings("notifications");
            return;
        }

        let current = this._settings_get_boolean(target.settings, target.key, target.enabled_value);
        let next = !current;
        this._settings_set_boolean(target.settings, target.key, next ? target.enabled_value : !target.enabled_value);
        this._update_modes();
    },

    _take_screenshot: function() {
        if (this._program_exists("gnome-screenshot")) {
            Util.spawnCommandLine("gnome-screenshot -i");
            this.menu.close();
        } else if (this._program_exists("cinnamon-screenshot")) {
            Util.spawnCommandLine("cinnamon-screenshot -i");
            this.menu.close();
        } else {
            this._set_tile_active(this.screenshot_box, false, "Unavailable");
        }
    },

    _show_detail_panel: function(title, source_actor, builder, full_panel) {
        this._hide_wifi_networks();
        this._detail_full_panel = !!full_panel;
        this._detail_source_actor = source_actor || this.main_box;
        
        // Hide main box to focus on the detail panel
        this.main_box.hide();
        
        this._position_detail_panel();
        this._detail_title.set_text(title);
        this._detail_content.destroy_all_children();
        builder(this._detail_content);
        this._modal_backdrop.show();
        this._detail_bin.opacity = 0;
        this._detail_bin.translation_x = 22;
        this._detail_bin.scale_x = 0.98;
        this._detail_bin.scale_y = 0.98;
        this._detail_bin.show();
        this._detail_bin.raise_top();
        this._detail_bin.ease({
            opacity: 255,
            translation_x: 0,
            scale_x: 1.0,
            scale_y: 1.0,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD
        });
    },

    _position_detail_panel: function() {
        // Since we hide main_box, always show as full panel or centered
        this._detail_bin.set_position(0, 0);
        this._detail_bin.set_width(376);
        this._detail_bin.set_height(528);
        this._detail_bin.set_style("width: 376px; min-width: 376px; max-width: 376px; height: 528px; min-height: 528px; max-height: 528px;");
        this.detail_panel.set_width(376);
        this.detail_panel.set_height(528);
        this.detail_panel.set_style(this._panel_material_style("14px", 30, 0.9) + " height: 528px;");
    },

    _hide_detail_panel: function() {
        if (!this._detail_bin)
            return;

        if (!this._detail_bin.visible) {
            if (!this._modal_bin.visible)
                this._modal_backdrop.hide();
            this.main_box.show();
            return;
        }

        this._detail_bin.ease({
            opacity: 0,
            translation_x: 18,
            scale_x: 0.98,
            scale_y: 0.98,
            duration: 160,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                this._stop_now_playing_progress_poll();
                this._hide_airplay_overlay();
                this._detail_bin.hide();
                this._detail_bin.opacity = 255;
                this._detail_bin.translation_x = 0;
                this._detail_bin.scale_x = 1.0;
                this._detail_bin.scale_y = 1.0;
                this._detail_content.destroy_all_children();
                this._detail_source_actor = null;
                this._detail_full_panel = false;
                if (!this._modal_bin.visible)
                    this._modal_backdrop.hide();
                
                // Restore main box
                this.main_box.show();
                this.main_box.opacity = 0;
                this.main_box.ease({
                    opacity: 255,
                    duration: 150,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD
                });
            }
        });
    },


    _add_section_header: function(parent, text) {
        let label = new St.Label({ text: text, style_class: "control-center-section-header" });
        parent.add_actor(label);
        return label;
    },

    _add_submenu_separator: function(parent) {
        let sep = new St.BoxLayout({ style: "height: 1px; background-color: rgba(255,255,255,0.08); margin: 8px 2px;" });
        parent.add_actor(sep);
        return sep;
    },

    _add_detail_row: function(parent, icon_name, title, subtitle, active, callback) {
        let row = new St.Button({ style_class: active ? 'control-center-source-row control-center-source-row-active' : 'control-center-source-row' });
        let box = new St.BoxLayout({ vertical: false, x_expand: true });
        box.set_style("align-items: center;");

        if (icon_name) {
            let icon = new St.Icon({ icon_name: icon_name, icon_size: 16, style_class: 'control-center-source-icon' });
            icon.set_style("margin-right: 8px;");
            box.add_actor(icon);
        }

        let texts = new St.BoxLayout({ vertical: true, x_expand: true });
        texts.add_actor(new St.Label({ text: title, style_class: "control-center-row-title" }));
        if (subtitle)
            texts.add_actor(new St.Label({ text: subtitle, style_class: "control-center-row-subtitle" }));
        box.add_actor(texts);

        if (active)
            box.add_actor(new St.Label({ text: "*", style_class: "control-center-checkmark" }));

        row.set_child(box);
        if (callback)
            row.connect('clicked', callback);
        this._connect_press_animation(row);
        parent.add_actor(row);
        return row;
    },

    _add_check_row: function(parent, title, active, callback) {
        let row = new St.Button({ style_class: active ? 'control-center-check-row control-center-check-row-active' : 'control-center-check-row' });
        let box = new St.BoxLayout({ vertical: false, x_expand: true });
        box.set_style("align-items: center;");
        box.add_actor(new St.Label({ text: active ? "*" : "", style_class: "control-center-checkmark" }));
        let label = new St.Label({ text: title, style_class: "control-center-row-title", x_expand: true });
        box.add_actor(label);
        row.set_child(box);
        if (callback)
            row.connect('clicked', callback);
        this._connect_press_animation(row);
        parent.add_actor(row);
        return row;
    },

    _add_pill_button: function(parent, title, active, callback) {
        let btn = new St.Button({ label: title, style_class: active ? 'control-center-pill-button control-center-pill-button-active' : 'control-center-pill-button' });
        btn.connect('clicked', callback);
        this._connect_press_animation(btn);
        parent.add_actor(btn);
        return btn;
    },

    _show_bluetooth_detail: function() {
        this._show_detail_panel("Bluetooth", this.bt_item.actor, (box) => {
            if (!this._program_exists("bluetoothctl")) {
                this._add_detail_row(box, "dialog-error-symbolic", "Bluetooth unavailable", "bluetoothctl was not found", false, null);
                return;
            }

            let powered = this.bt_item.status.get_text() !== "Off" && this.bt_item.status.get_text() !== "Unavailable";
            this._add_check_row(box, "Bluetooth", powered, () => {
                this._toggle_bt();
                this._show_bluetooth_detail();
            });
            this._add_section_header(box, "My Devices");
            this._add_detail_row(box, "view-refresh-symbolic", "Scanning", "Loading paired devices...", false, null);

            Util.spawn_async(['sh', '-c', "bluetoothctl devices Paired 2>/dev/null | sed 's/^Device //'"], (out) => {
                if (this._destroyed || !this._detail_bin.visible)
                    return;

                this._detail_content.destroy_all_children();
                this._add_check_row(this._detail_content, "Bluetooth", powered, () => {
                    this._toggle_bt();
                    this._show_bluetooth_detail();
                });
                this._add_section_header(this._detail_content, "My Devices");

                let lines = out ? out.trim().split('\n') : [];
                let shown = 0;
                for (let i = 0; i < lines.length; i++) {
                    let line = lines[i].trim();
                    if (!line)
                        continue;

                    let space = line.indexOf(" ");
                    let mac = space === -1 ? line : line.substr(0, space);
                    let name = space === -1 ? line : line.substr(space + 1);
                    shown++;
                    this._add_bluetooth_device_row(this._detail_content, mac, name);
                }

                if (!shown)
                    this._add_detail_row(this._detail_content, "bluetooth-active-symbolic", "No paired devices", "Open settings to pair a device", false, null);

                this._add_section_header(this._detail_content, "More");
                this._add_detail_row(this._detail_content, "emblem-system-symbolic", "Bluetooth Settings", "Pair and manage devices", false, () => this._open_settings("bluetooth"));
            });
        });
    },

    _add_bluetooth_device_row: function(parent, mac, name) {
        Util.spawn_async(['sh', '-c', "bluetoothctl info " + GLib.shell_quote(mac) + " 2>/dev/null | grep -q 'Connected: yes' && echo yes || echo no"], (out) => {
            if (this._destroyed || !this._detail_bin.visible)
                return;

            let connected = out && out.trim() === "yes";
            this._add_detail_row(parent, connected ? "object-select-symbolic" : "bluetooth-active-symbolic", name, connected ? "Connected" : "Not Connected", connected, () => {
                let command = connected ? "disconnect" : "connect";
                Util.spawnCommandLine("bluetoothctl " + command + " " + GLib.shell_quote(mac));
                if (this._bt_timeout_id)
                    GLib.source_remove(this._bt_timeout_id);
                this._bt_timeout_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
                    this._bt_timeout_id = 0;
                    this._update_status();
                    this._show_bluetooth_detail();
                    return false;
                });
            });
        });
    },

    _show_sharing_detail: function() {
        this._show_detail_panel("Sharing", this.airdrop_item.actor, (box) => {
            this._add_section_header(box, "Nearby Sharing");
            if (this._program_exists("warpinator"))
                this._add_detail_row(box, "folder-publicshare-symbolic", "Warpinator", "Send files to nearby Linux devices", false, () => {
                    Util.spawnCommandLine("warpinator");
                    this.menu.close();
                });
            else
                this._add_detail_row(box, "folder-publicshare-symbolic", "Nearby sharing unavailable", "Install or open sharing settings", false, null);

            this._add_section_header(box, "Visibility");
            this._add_check_row(box, "Off", false, () => this._open_settings("sharing"));
            this._add_check_row(box, "Contacts Only", false, () => this._open_settings("sharing"));
            this._add_check_row(box, "Everyone", false, () => this._open_settings("sharing"));
            this._add_section_header(box, "More");
            this._add_detail_row(box, "emblem-system-symbolic", "Sharing Settings", "Network name, file sharing, remote access", false, () => this._open_settings("sharing"));
        });
    },

    _show_focus_detail: function() {
        this._show_detail_panel("Focus", this.focus_box, (box) => {
            let target = this._get_focus_settings();
            if (!target) {
                this._add_detail_row(box, "notifications-symbolic", "Focus unavailable", "Open notification settings", false, () => this._open_settings("notifications"));
                return;
            }

            let enabled = this._settings_get_boolean(target.settings, target.key, target.enabled_value);
            this._add_check_row(box, "Focus", enabled, () => {
                this._settings_set_boolean(target.settings, target.key, enabled ? !target.enabled_value : target.enabled_value);
                this._update_modes();
                this._show_focus_detail();
            });

            this._add_section_header(box, "Modes");
            this._add_detail_row(box, enabled ? "object-select-symbolic" : "notifications-symbolic", "Do Not Disturb", enabled ? "On" : "Off", enabled, () => {
                this._settings_set_boolean(target.settings, target.key, enabled ? !target.enabled_value : target.enabled_value);
                this._update_modes();
                this._show_focus_detail();
            });

            this._add_section_header(box, "Duration");
            this._add_detail_row(box, "alarm-symbolic", "For 1 Hour", "Turn off automatically", false, () => this._set_focus_for_seconds(3600));
            this._add_detail_row(box, "weather-clear-night-symbolic", "Until Evening", "Approximate local evening", false, () => this._set_focus_for_seconds(4 * 3600));
            this._add_detail_row(box, "process-stop-symbolic", "Off", enabled ? "Disable Focus now" : "Already disabled", !enabled, () => {
                this._settings_set_boolean(target.settings, target.key, !target.enabled_value);
                if (this._focus_timer_id) {
                    GLib.source_remove(this._focus_timer_id);
                    this._focus_timer_id = 0;
                }
                this._update_modes();
                this._show_focus_detail();
            });
            this._add_section_header(box, "More");
            this._add_detail_row(box, "emblem-system-symbolic", "Notification Settings", "Apps, banners and sounds", false, () => this._open_settings("notifications"));
        });
    },

    _set_focus_for_seconds: function(seconds) {
        let target = this._get_focus_settings();
        if (!target)
            return;

        this._settings_set_boolean(target.settings, target.key, target.enabled_value);
        if (this._focus_timer_id)
            GLib.source_remove(this._focus_timer_id);
        this._focus_timer_id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._focus_timer_id = 0;
            this._settings_set_boolean(target.settings, target.key, !target.enabled_value);
            this._update_modes();
            return false;
        });
        this._update_modes();
        this.menu.close();
    },

    _show_display_detail: function() {
        this._show_detail_panel("Display", this.brightness_box, (box) => {
            this._add_section_header(box, "Appearance");
            this._add_check_row(box, "Dark Mode", this._is_dark_mode(), () => {
                this._toggle_darkmode();
                this._show_display_detail();
            });

            let night = this._get_settings("org.gnome.settings-daemon.plugins.color");
            let night_enabled = night && this._settings_has_key(night, "night-light-enabled") && night.get_boolean("night-light-enabled");
            this._add_check_row(box, "Night Light", !!night_enabled, () => {
                if (night && this._settings_has_key(night, "night-light-enabled"))
                    night.set_boolean("night-light-enabled", !night_enabled);
                this._show_display_detail();
            });

            this._add_section_header(box, "Displays");
            this._add_detail_row(box, "video-display-symbolic", "Built-in Display", this.brightness_value_label ? this.brightness_value_label.get_text() : "", true, null);
            this._add_detail_row(box, "emblem-system-symbolic", "Display Settings", "Resolution, scale, night light", false, () => this._open_settings("display"));
        });
    },

    _show_sound_detail: function() {
        this._show_detail_panel("Sound", this.sound_box, (box) => {
            if (!this._program_exists("pactl")) {
                this._add_detail_row(box, "dialog-error-symbolic", "Sound unavailable", "pactl was not found", false, null);
                return;
            }

            this._add_section_header(box, "Output");
            this._add_detail_row(box, "view-refresh-symbolic", "Loading outputs", "Reading PulseAudio sinks...", false, null);
            Util.spawn_async(['sh', '-c', "pactl get-default-sink 2>/dev/null; pactl list short sinks 2>/dev/null"], (out) => {
                if (this._destroyed || !this._detail_bin.visible)
                    return;

                this._detail_content.destroy_all_children();
                this._add_section_header(this._detail_content, "Output");
                let lines = out ? out.trim().split('\n') : [];
                let current = lines.length ? lines[0].trim() : "";
                let shown = 0;
                for (let i = 1; i < lines.length; i++) {
                    let parts = lines[i].split('\t');
                    if (parts.length < 2)
                        continue;
                    let sink = parts[1];
                    shown++;
                    this._add_detail_row(this._detail_content, sink === current ? "object-select-symbolic" : "audio-speakers-symbolic", this._friendly_device_name(sink), sink === current ? "Current output" : "Available", sink === current, () => {
                        this._set_default_sink(sink);
                    });
                }
                if (!shown)
                    this._add_detail_row(this._detail_content, "audio-speakers-symbolic", "No outputs found", "Open sound settings", false, null);
                this._add_section_header(this._detail_content, "More");
                this._add_detail_row(this._detail_content, "emblem-system-symbolic", "Sound Settings", "Input, output and alerts", false, () => this._open_settings("sound"));
            });
        });
    },

    _set_default_sink: function(sink) {
        Util.spawnCommandLine("pactl set-default-sink " + GLib.shell_quote(sink));
        Util.spawn_async(['sh', '-c', "pactl list short sink-inputs 2>/dev/null | cut -f1"], (out) => {
            let ids = out ? out.trim().split('\n') : [];
            for (let i = 0; i < ids.length; i++) {
                if (ids[i])
                    Util.spawnCommandLine("pactl move-sink-input " + ids[i] + " " + GLib.shell_quote(sink));
            }
            this._show_sound_detail();
        });
    },

    _set_default_sink_from_airplay: function(sink) {
        Util.spawnCommandLine("pactl set-default-sink " + GLib.shell_quote(sink));
        Util.spawn_async(['sh', '-c', "pactl list short sink-inputs 2>/dev/null | cut -f1"], (out) => {
            let ids = out ? out.trim().split('\n') : [];
            for (let i = 0; i < ids.length; i++) {
                if (ids[i])
                    Util.spawnCommandLine("pactl move-sink-input " + ids[i] + " " + GLib.shell_quote(sink));
            }
            this._show_airplay_overlay();
            this._update_sliders();
        });
    },

    _show_airplay_overlay: function() {
        if (!this._airplay_bin) {
            let panel = new St.BoxLayout({ vertical: true, style_class: 'control-center-menu control-center-submenu-panel', reactive: true });
            this._airplay_panel = panel;
            panel.set_style(this._panel_material_style("10px", 24, 0.9) + " width: 294px; min-width: 294px; max-width: 294px;");
            panel.set_width(294);

            let header = new St.BoxLayout({ vertical: false, x_expand: true });
            header.set_style("margin-bottom: 10px; align-items: center;");
            let title = new St.Label({ text: "AirPlay", style_class: "control-center-label-bold", x_expand: true });
            title.set_style("font-size: 13px;");
            header.add_actor(title);
            let close = new St.Button({ style_class: 'control-center-media-button' });
            close.set_child(new St.Icon({ icon_name: "window-close-symbolic", icon_size: 12 }));
            close.connect('clicked', () => this._hide_airplay_overlay());
            this._connect_press_animation(close);
            header.add_actor(close);
            panel.add_actor(header);

            this._airplay_content = new St.BoxLayout({ vertical: true });
            panel.add_actor(this._airplay_content);

            this._airplay_bin = new St.Bin({ child: panel, x_align: Clutter.ActorAlign.START });
            this._airplay_bin.set_style("width: 314px; min-width: 314px; max-width: 314px;");
            this._overlay.add_actor(this._airplay_bin);
            this._airplay_bin.hide();
        }

        this._airplay_content.destroy_all_children();
        this._add_detail_row(this._airplay_content, "view-refresh-symbolic", "Loading outputs", "Reading audio devices...", false, null);
        this._position_airplay_overlay();
        this._airplay_bin.opacity = 0;
        this._airplay_bin.translation_y = 12;
        this._airplay_bin.show();
        this._airplay_bin.raise_top();
        this._airplay_bin.ease({
            opacity: 255,
            translation_y: 0,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD
        });

        if (!this._program_exists("pactl")) {
            this._airplay_content.destroy_all_children();
            this._add_detail_row(this._airplay_content, "dialog-error-symbolic", "AirPlay unavailable", "pactl was not found", false, null);
            return;
        }

        Util.spawn_async(['sh', '-c', "pactl get-default-sink 2>/dev/null; pactl list short sinks 2>/dev/null"], (out) => {
            if (this._destroyed || !this._airplay_bin || !this._airplay_bin.visible)
                return;

            this._airplay_content.destroy_all_children();
            let lines = out ? out.trim().split('\n') : [];
            let current = lines.length ? lines[0].trim() : "";
            let shown = 0;
            for (let i = 1; i < lines.length; i++) {
                let parts = lines[i].split('\t');
                if (parts.length < 2)
                    continue;

                let sink = parts[1];
                shown++;
                this._add_detail_row(this._airplay_content, sink === current ? "object-select-symbolic" : "audio-speakers-symbolic", this._friendly_device_name(sink), sink === current ? "Current output" : "Available", sink === current, () => {
                    this._set_default_sink_from_airplay(sink);
                });
            }

            if (!shown)
                this._add_detail_row(this._airplay_content, "audio-speakers-symbolic", "No outputs found", "Open sound settings", false, null);
        });
    },

    _position_airplay_overlay: function() {
        let x = 31;
        let y = 118;

        if (this.now_playing_airplay_button && this._overlay) {
            try {
                let [button_x, button_y] = this.now_playing_airplay_button.get_transformed_position();
                let [overlay_x, overlay_y] = this._overlay.get_transformed_position();
                x = Math.max(0, Math.min(62, button_x - overlay_x));
                y = Math.max(0, button_y - overlay_y - 6);
            } catch (e) {
            }
        }

        this._airplay_bin.set_position(x, y);
    },

    _hide_airplay_overlay: function() {
        if (!this._airplay_bin || !this._airplay_bin.visible)
            return;

        this._airplay_bin.ease({
            opacity: 0,
            translation_y: 10,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                this._airplay_bin.hide();
                this._airplay_bin.opacity = 255;
                this._airplay_bin.translation_y = 0;
                if (this._airplay_content)
                    this._airplay_content.destroy_all_children();
            }
        });
    },

    _show_now_playing_detail: function() {
        this._show_detail_panel("Now Playing", this.main_box, (box) => {
            let wrapper = new St.BoxLayout({ vertical: true });
            wrapper.set_style("align-items: center; padding: 4px 8px 2px 8px;");
            box.add_actor(wrapper);

            this.now_playing_detail_art_frame = new St.Bin();
            this.now_playing_detail_art_frame.set_style(this._media_art_frame_style(248, 28, "margin-top: 4px;"));
            let art = new St.Icon({ icon_name: "audio-x-generic-symbolic", icon_size: 96 });
            this.now_playing_detail_art = art;
            this.now_playing_detail_art_frame.set_child(art);
            wrapper.add_actor(this.now_playing_detail_art_frame);
            this._apply_media_art();

            let title = new St.Label({
                text: this._media_status === "Stopped" ? "Not Playing" : this._ellipsize(this._media_title, 34),
                style_class: "control-center-label-bold"
            });
            title.set_style("font-size: 16px; margin-top: 14px; text-align: left; width: 314px;");
            this.now_playing_detail_title = title;
            wrapper.add_actor(title);

            let artist = new St.Label({ text: this._ellipsize(this._media_artist, 38), style_class: "control-center-label-dim" });
            artist.set_style("font-size: 12px; margin-top: 4px; text-align: left; width: 314px;");
            artist.visible = this._media_status !== "Stopped";
            this.now_playing_detail_artist = artist;
            wrapper.add_actor(artist);

            let progress = new PopupMenu.PopupSliderMenuItem(0);
            progress.actor.x_expand = true;
            progress.actor.add_style_class_name('control-center-slider');
            progress.actor.add_style_class_name('control-center-media-progress');
            progress._slider.add_style_class_name('control-center-slider');
            progress._slider.add_style_class_name('control-center-media-progress');
            progress.actor.remove_style_class_name('popup-menu-item');
            progress.actor.style = "background-color: transparent; padding: 0; margin-top: 14px; width: 314px;";
            progress.connect('drag-begin', () => { this._seeking_media = true; });
            progress.connect('drag-end', () => {
                this._seek_media(progress.value);
                this._seeking_media = false;
            });
            progress.connect('value-changed', (slider, value) => {
                if (this._seeking_media) {
                    this._set_now_playing_time_labels(value, this._media_length || 0);
                    return;
                }
                this._seek_media(value);
            });
            this._connect_slider_motion(progress);
            this.now_playing_progress_slider = progress;
            wrapper.add_actor(progress.actor);

            let time_row = new St.BoxLayout({ vertical: false, x_expand: true });
            time_row.set_style("width: 314px; margin-top: 2px;");
            this.now_playing_elapsed_label = new St.Label({ text: "0:00", style_class: "control-center-label-dim", x_expand: true });
            this.now_playing_elapsed_label.set_style("font-size: 10px; text-align: left;");
            this.now_playing_remaining_label = new St.Label({ text: "-0:00", style_class: "control-center-label-dim" });
            this.now_playing_remaining_label.set_style("font-size: 10px; text-align: right;");
            time_row.add_actor(this.now_playing_elapsed_label);
            time_row.add_actor(this.now_playing_remaining_label);
            wrapper.add_actor(time_row);
            this._update_now_playing_progress(progress);

            let controls = new St.BoxLayout({ vertical: false, style_class: 'control-center-media-controls' });
            controls.set_style("margin-top: 10px; width: 314px; align-items: center; justify-content: center;");
            controls.add_actor(new St.Widget({ x_expand: true }));
            controls.add_actor(this._create_media_button("media-skip-backward-symbolic", () => this._playerctl("previous")));
            this.now_playing_detail_play_btn = this._create_media_button(this._media_status === "Playing" ? "media-playback-pause-symbolic" : "media-playback-start-symbolic", () => this._playerctl("play-pause"));
            controls.add_actor(this.now_playing_detail_play_btn);
            controls.add_actor(this._create_media_button("media-skip-forward-symbolic", () => this._playerctl("next")));
            controls.add_actor(new St.Widget({ x_expand: true }));
            wrapper.add_actor(controls);

            let volume_row = new St.BoxLayout({ vertical: false, x_expand: true });
            volume_row.set_style("margin-top: 12px; width: 272px; height: 30px; align-items: center;");
            let volume_icon = new St.Icon({ icon_name: "audio-volume-high-symbolic", icon_size: 18, opacity: 190 });
            volume_icon.set_style("margin: 5px 12px 0 0;");
            volume_row.add_actor(volume_icon);
            let volume = new PopupMenu.PopupSliderMenuItem(this.volume_slider ? this.volume_slider._value : 0.5);
            volume.actor.x_expand = true;
            volume.actor.add_style_class_name('control-center-slider');
            volume.actor.add_style_class_name('control-center-media-volume');
            volume._slider.add_style_class_name('control-center-slider');
            volume._slider.add_style_class_name('control-center-media-volume');
            volume.actor.remove_style_class_name('popup-menu-item');
            volume.actor.style = "background-color: transparent; padding: 0;";
            volume.connect('value-changed', (slider, value) => this._set_volume(value));
            this._connect_slider_motion(volume);
            volume_row.add_actor(volume.actor);
            wrapper.add_actor(volume_row);

            let airplay = new St.Button({ style_class: 'control-center-source-row' });
            airplay.set_style("margin-top: 12px; width: 314px; padding: 10px 12px; border-radius: 18px;");
            this.now_playing_airplay_button = airplay;
            let airplay_box = new St.BoxLayout({ vertical: false });
            let airplay_icon = new St.Icon({ icon_name: "audio-speakers-symbolic", icon_size: 18 });
            airplay_icon.set_style("margin-right: 10px;");
            airplay_box.add_actor(airplay_icon);
            airplay_box.add_actor(new St.Label({ text: "AirPlay", style_class: "control-center-label-bold", x_expand: true }));
            airplay.set_child(airplay_box);
            this._connect_press_animation(airplay);
            airplay.connect('clicked', () => this._show_airplay_overlay());
            wrapper.add_actor(airplay);
            this._start_now_playing_progress_poll();
        }, true);
    },

    _friendly_device_name: function(name) {
        return name.replace(/^alsa_output\./, "").replace(/^bluez_output\./, "").replace(/[_.-]/g, " ");
    },

    _format_time: function(seconds) {
        seconds = Math.max(0, Math.floor(seconds));
        let min = Math.floor(seconds / 60);
        let sec = seconds % 60;
        return min + ":" + (sec < 10 ? "0" : "") + sec;
    },

    _media_art_gicon: function() {
        if (!this._media_art_path)
            return null;

        try {
            return new Gio.FileIcon({ file: Gio.File.new_for_path(this._media_art_path) });
        } catch (e) {
            return null;
        }
    },

    _media_art_frame_style: function(size, radius, extra) {
        let p = this._panel_palette || this._read_panel_palette();
        let style = "background-color: " + p.control_bg + "; " +
            "border-radius: " + radius + "px; " +
            "width: " + size + "px; height: " + size + "px; " +
            "min-width: " + size + "px; min-height: " + size + "px; " +
            "max-width: " + size + "px; max-height: " + size + "px; " +
            "background-size: cover; background-position: center center;";

        if (this._media_art_path) {
            try {
                style += " background-image: url('" + Gio.File.new_for_path(this._media_art_path).get_uri() + "');";
            } catch (e) {
            }
        }

        return style + (extra || "");
    },

    _set_media_art_source: function(art_url) {
        if (!art_url) {
            this._media_art_path = null;
            this._apply_media_art();
            return;
        }

        if (art_url.indexOf("file://") === 0) {
            this._media_art_path = decodeURIComponent(art_url.replace("file://", ""));
            this._apply_media_art();
            return;
        }

        if (art_url.indexOf("http://") !== 0 && art_url.indexOf("https://") !== 0) {
            this._media_art_path = null;
            this._apply_media_art();
            return;
        }

        if (!this._program_exists("curl") && !this._program_exists("wget")) {
            this._media_art_path = null;
            this._apply_media_art();
            return;
        }

        if (this._media_art_loading_url === art_url)
            return;

        this._media_art_loading_url = art_url;
        let cache_dir = GLib.build_filenamev([GLib.get_user_cache_dir(), "control-center@deverdi"]);
        let filename = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, art_url, -1) + ".img";
        let path = GLib.build_filenamev([cache_dir, filename]);
        let fetch = this._program_exists("curl")
            ? "curl -L -s --max-time 8 -o " + GLib.shell_quote(path) + " " + GLib.shell_quote(art_url)
            : "wget -q -T 8 -O " + GLib.shell_quote(path) + " " + GLib.shell_quote(art_url);

        Util.spawn_async(['sh', '-c', "mkdir -p " + GLib.shell_quote(cache_dir) + " && " + fetch + " && test -s " + GLib.shell_quote(path)], () => {
            if (this._destroyed || this._media_art_url !== art_url)
                return;
            this._media_art_loading_url = null;
            this._media_art_path = path;
            this._apply_media_art();
        });
    },

    _apply_media_art: function() {
        let has_art = !!this._media_art_path;

        if (this.music_art_frame)
            this.music_art_frame.set_style(this._media_art_frame_style(42, 10, ""));
        if (this.music_art)
            this.music_art.visible = !has_art;

        if (this.now_playing_detail_art_frame)
            this.now_playing_detail_art_frame.set_style(this._media_art_frame_style(248, 28, "margin-top: 4px;"));
        if (this.now_playing_detail_art)
            this.now_playing_detail_art.visible = !has_art;
    },

    _update_now_playing_progress: function(slider) {
        if (!slider)
            return;
        if (this._seeking_media)
            return;

        if (this._program_exists("playerctl")) {
            Util.spawn_async(['sh', '-c', "printf '%s\\t%s' \"$(playerctl position 2>/dev/null)\" \"$(playerctl metadata mpris:length 2>/dev/null)\""], (out) => {
                if (this._destroyed || !this._detail_bin.visible)
                    return;
                let parts = out ? out.split('\t') : [];
                let pos = parseFloat(parts[0] || "0");
                let len = parseInt(parts[1] || "0") / 1000000;
                this._set_now_playing_progress_state(pos * 1000000, len * 1000000, true);
            });
            return;
        }

        if (!this._media_player_bus || !this._program_exists("gdbus")) {
            slider.setValue(0);
            return;
        }

        let cmd = [
            "pos=$(gdbus call --session --dest " + GLib.shell_quote(this._media_player_bus) + " --object-path /org/mpris/MediaPlayer2 --method org.freedesktop.DBus.Properties.Get org.mpris.MediaPlayer2.Player Position 2>/dev/null | sed -n 's/.*<int64 \\([0-9][0-9]*\\)>.*/\\1/p; s/.*<uint64 \\([0-9][0-9]*\\)>.*/\\1/p' | head -1)",
            "len=" + Math.floor(this._media_length || 0),
            "printf '%s\\t%s' \"${pos:-0}\" \"$len\""
        ].join("; ");

        Util.spawn_async(['sh', '-c', cmd], (out) => {
            if (this._destroyed || !this._detail_bin.visible)
                return;
            let parts = out ? out.split('\t') : [];
            let pos = parseInt(parts[0] || "0");
            let len = parseInt(parts[1] || "0");
            this._set_now_playing_progress_state(pos, len, true);
        });
    },

    _set_now_playing_progress_state: function(pos_us, len_us, update_slider) {
        let len = len_us || this._media_length || 0;
        let pos = Math.max(0, Math.min(len, pos_us || 0));
        this._now_playing_progress_len_us = len;

        if (update_slider && this.now_playing_progress_slider && !this._seeking_media)
            this.now_playing_progress_slider.setValue(len > 0 ? pos / len : 0);
        this._set_now_playing_time_labels(pos, len);
    },

    _start_now_playing_progress_poll: function() {
        if (this._now_playing_progress_poll_id)
            GLib.source_remove(this._now_playing_progress_poll_id);

        this._now_playing_progress_poll_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            if (this._destroyed || !this._detail_bin || !this._detail_bin.visible || !this.now_playing_progress_slider) {
                this._now_playing_progress_poll_id = 0;
                return false;
            }

            if (!this._seeking_media)
                this._update_now_playing_progress(this.now_playing_progress_slider);

            return true;
        });
    },

    _stop_now_playing_progress_poll: function() {
        if (this._now_playing_progress_poll_id) {
            GLib.source_remove(this._now_playing_progress_poll_id);
            this._now_playing_progress_poll_id = 0;
        }
        this.now_playing_progress_slider = null;
        this.now_playing_elapsed_label = null;
        this.now_playing_remaining_label = null;
        this.now_playing_detail_title = null;
        this.now_playing_detail_artist = null;
        this.now_playing_detail_play_btn = null;
        this.now_playing_detail_art_frame = null;
        this.now_playing_detail_art = null;
    },

    _set_now_playing_time_labels: function(value_or_pos_us, len_us) {
        let len = len_us || 0;
        let pos = value_or_pos_us <= 1 && len > 0 ? Math.round(value_or_pos_us * len) : value_or_pos_us;
        pos = Math.max(0, Math.min(len, pos || 0));

        if (this.now_playing_elapsed_label)
            this.now_playing_elapsed_label.set_text(this._format_time(pos / 1000000));
        if (this.now_playing_remaining_label)
            this.now_playing_remaining_label.set_text("-" + this._format_time(Math.max(0, len - pos) / 1000000));
    },

    _seek_media: function(value) {
        if (!this._media_length || this._media_length <= 0)
            return;

        let target_us = Math.max(0, Math.min(this._media_length, Math.round(value * this._media_length)));
        if (this.now_playing_progress_slider)
            this.now_playing_progress_slider.setValue(value);
        this._set_now_playing_progress_state(target_us, this._media_length, false);

        if (this._program_exists("playerctl")) {
            Util.spawnCommandLine("playerctl position " + Math.round(target_us / 1000000));
        } else if (this._media_player_bus && this._media_track_id && this._program_exists("gdbus")) {
            Util.spawnCommandLine(
                "gdbus call --session --dest " + GLib.shell_quote(this._media_player_bus) +
                " --object-path /org/mpris/MediaPlayer2 --method org.mpris.MediaPlayer2.Player.SetPosition " +
                GLib.shell_quote(this._media_track_id) + " " + target_us
            );
        } else {
            return;
        }

        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            if (this._destroyed)
                return false;
            this._update_media();
            if (this.now_playing_progress_slider)
                this._update_now_playing_progress(this.now_playing_progress_slider);
            return false;
        });
    },

    _create_slider_header: function(title) {
        let header = new St.BoxLayout({ vertical: false, x_expand: true });
        header.set_style("height: 16px; margin: 8px 12px 0 12px;");
        let label = new St.Label({ text: title, style_class: "control-center-label-bold", x_expand: true });
        let value = new St.Label({ text: "--", style_class: "control-center-label-dim" });
        value.set_style("font-size: 12px;");
        header.add_actor(label);
        header.add_actor(value);
        return { actor: header, value: value };
    },

    _add_slider: function(parent, icon_name, icon_callback, callback) {
        let box = new St.BoxLayout({ vertical: false, x_expand: true });
        box.set_style("margin: 4px 12px 0 12px; height: 30px;");
        let icon = new St.Icon({ icon_name: icon_name, icon_size: 18, opacity: 180 });
        icon.set_style("margin: 5px 10px 0 0;");
        if (icon_callback) {
            let icon_button = new St.Button({ style_class: 'control-center-body-btn' });
            icon_button.set_style("margin-right: 6px;");
            icon_button.set_child(icon);
            let icon_action = icon_callback(icon);
            if (icon_action)
                icon_button.connect('clicked', icon_action);
            box.add_actor(icon_button);
        } else {
            box.add_actor(icon);
        }
        
        let slider = new PopupMenu.PopupSliderMenuItem(0.5);
        slider.actor.x_expand = true;
        slider.actor.add_style_class_name('control-center-slider');
        slider._slider.add_style_class_name('control-center-slider');
        slider.actor.remove_style_class_name('popup-menu-item');
        slider.actor.style = "background-color: transparent; padding: 0;";
        this._connect_slider_motion(slider);
        if (callback) slider.connect('value-changed', callback);
        box.add_actor(slider.actor);
        parent.add_actor(box);
        return slider;
    },

    _connect_press_animation: function(actor) {
        if (!actor || actor._cc_press_animation_connected)
            return;

        actor._cc_press_animation_connected = true;
        actor.set_pivot_point(0.5, 0.5);
        actor.connect('button-press-event', () => {
            this._press_actor(actor);
            return false;
        });
        actor.connect('button-release-event', () => {
            this._release_actor(actor);
            return false;
        });
        actor.connect('leave-event', () => {
            this._release_actor(actor);
            return false;
        });
    },

    _press_actor: function(actor) {
        if (!actor || !actor.ease)
            return;

        actor.ease({
            scale_x: 0.94,
            scale_y: 0.94,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD
        });
    },

    _release_actor: function(actor) {
        if (!actor || !actor.ease)
            return;

        actor.ease({
            scale_x: 1.03,
            scale_y: 1.03,
            duration: 110,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 150,
                    mode: Clutter.AnimationMode.EASE_OUT_BOUNCE
                });
            }
        });
    },

    _connect_slider_motion: function(slider) {
        if (!slider || !slider.actor || slider._cc_motion_connected)
            return;

        slider._cc_motion_connected = true;
        slider.actor.connect('enter-event', () => {
            slider._slider.add_style_class_name('control-center-slider-hover');
            return false;
        });
        slider.actor.connect('leave-event', () => {
            slider._slider.remove_style_class_name('control-center-slider-hover');
            slider._slider.remove_style_class_name('control-center-slider-active');
            return false;
        });
        slider.actor.connect('button-press-event', () => {
            slider._slider.add_style_class_name('control-center-slider-active');
            return false;
        });
        slider.actor.connect('button-release-event', () => {
            slider._slider.remove_style_class_name('control-center-slider-active');
            return false;
        });
    },

    _rubber_band_actor: function(actor) {
        if (!actor || !actor.ease)
            return;

        actor.set_pivot_point(0.5, 0.5);
        actor.ease({
            scale_x: 1.16,
            scale_y: 0.88,
            duration: 90,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 170,
                    mode: Clutter.AnimationMode.EASE_OUT_BOUNCE
                });
            }
        });
    },

    _pulse_actor: function(actor) {
        if (!actor || !actor.ease)
            return;

        actor.set_pivot_point(0.5, 0.5);
        actor.ease({
            scale_x: 1.08,
            scale_y: 1.08,
            duration: 110,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 140,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD
                });
            }
        });
    },

    _update_status: function() {
        if (!this._program_exists("nmcli")) {
            this._set_item_active(this.wifi_item, false, "Unavailable");
        } else if (!this._connecting_ssid) {
            Util.spawn_async(['nmcli', '-t', '-f', 'WIFI', 'radio'], (out) => {
                let wifi_on = out && out.trim() === "enabled";
                if (!wifi_on) {
                    this._set_item_active(this.wifi_item, false, "Off");
                    return;
                }

                Util.spawn_async(['nmcli', '-t', '-f', 'ACTIVE,SSID', 'dev', 'wifi', 'list', '--rescan', 'no'], (wifi_out) => {
                    if (this._connecting_ssid)
                        return;

                    let ssid = this._active_wifi_ssid(wifi_out);
                    this._set_item_active(this.wifi_item, true, ssid ? ssid : "On");
                });
            });
        }

        if (!this._program_exists("bluetoothctl")) {
            this._set_item_active(this.bt_item, false, "Unavailable");
            return;
        }

        Util.spawn_async(['bluetoothctl', 'show'], (out) => {
            let bt_on = out && out.indexOf("Powered: yes") !== -1;
            if (!bt_on) {
                this._set_item_active(this.bt_item, false, "Off");
                return;
            }

            Util.spawn_async(['sh', '-c', "bluetoothctl devices Connected 2>/dev/null | sed 's/^Device [^ ]* //' | head -1"], (dev_out) => {
                let device = dev_out ? dev_out.trim() : "";
                this._set_item_active(this.bt_item, true, device ? device : "On");
            });
        });
    },

    _set_item_active: function(item, active, status) {
        if (!item)
            return;

        let changed = item._cc_active !== active;
        item._cc_active = active;
        if (active)
            item.icon.add_style_class_name('control-center-button-active');
        else
            item.icon.remove_style_class_name('control-center-button-active');
        if (changed)
            this._pulse_actor(item.icon);

        if (status === "Unavailable")
            item.actor.add_style_class_name('control-center-row-unavailable');
        else
            item.actor.remove_style_class_name('control-center-row-unavailable');

        item.status.set_text(status);
    },

    _sync_wifi_modal_toggle: function(active) {
        if (!this.wifi_modal_toggle || !this._wifi_toggle_thumb)
            return;

        if (active) {
            this.wifi_modal_toggle.set_style("width: 42px; height: 22px; border-radius: 11px; background-color: #007aff; border: 1px solid rgba(255,255,255,0.1); transition-duration: 200ms;");
            this._wifi_toggle_thumb.set_style("width: 16px; height: 16px; border-radius: 8px; background-color: white; margin: 2px 2px 2px 22px; transition-duration: 200ms;");
        } else {
            this.wifi_modal_toggle.set_style("width: 42px; height: 22px; border-radius: 11px; background-color: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.1); transition-duration: 200ms;");
            this._wifi_toggle_thumb.set_style("width: 16px; height: 16px; border-radius: 8px; background-color: white; margin: 2px; transition-duration: 200ms;");
        }
    },


    _update_sliders: function() {
        if (!this._setting_volume) {
            if (!this._program_exists("pactl")) {
                if (this.volume_value_label)
                    this.volume_value_label.set_text("Unavailable");
            } else {
                Util.spawn_async(['pactl', 'get-sink-volume', '@DEFAULT_SINK@'], (out) => {
                    let volume = this._parse_percent(out);
                    if (volume !== null && this.volume_slider) {
                        this.volume_slider.setValue(volume / 100);
                        Util.spawn_async(['pactl', 'get-sink-mute', '@DEFAULT_SINK@'], (mute_out) => {
                            let muted = mute_out && mute_out.indexOf("yes") !== -1;
                            this._set_volume_feedback(muted ? 0 : volume);
                        });
                    }
                });
            }
        }

        if (!this._setting_brightness) {
            if (!this._program_exists("gdbus")) {
                if (this.brightness_value_label)
                    this.brightness_value_label.set_text("Unavailable");
            } else {
                Util.spawn_async([
                    'gdbus', 'call', '--session',
                    '--dest', 'org.cinnamon.SettingsDaemon.Power',
                    '--object-path', '/org/cinnamon/SettingsDaemon/Power',
                    '--method', 'org.cinnamon.SettingsDaemon.Power.Screen.GetPercentage'
                ], (out) => {
                    let brightness = this._parse_percent(out);
                    if (brightness !== null && this.brightness_slider) {
                        this.brightness_slider.setValue(brightness / 100);
                        this._set_brightness_feedback(brightness);
                    }
                });
            }
        }
    },

    _parse_percent: function(out) {
        if (!out)
            return null;

        let match = out.match(/(\d+)%/);
        if (!match)
            match = out.match(/uint32\s+(\d+)/);
        if (!match)
            return null;

        return Math.max(0, Math.min(100, parseInt(match[1])));
    },

    _set_volume_feedback: function(volume) {
        if (volume === null) {
            if (this.volume_value_label)
                this.volume_value_label.set_text("Unavailable");
            if (this.volume_icon)
                this.volume_icon.set_icon_name("audio-volume-muted-symbolic");
            return;
        }

        if (this.volume_value_label)
            this.volume_value_label.set_text(volume + "%");

        if (!this.volume_icon)
            return;

        if (volume <= 0)
            this.volume_icon.set_icon_name("audio-volume-muted-symbolic");
        else if (volume < 35)
            this.volume_icon.set_icon_name("audio-volume-low-symbolic");
        else if (volume < 70)
            this.volume_icon.set_icon_name("audio-volume-medium-symbolic");
        else
            this.volume_icon.set_icon_name("audio-volume-high-symbolic");
    },

    _set_brightness_feedback: function(brightness) {
        if (brightness === null) {
            if (this.brightness_value_label)
                this.brightness_value_label.set_text("Unavailable");
            return;
        }

        if (this.brightness_value_label)
            this.brightness_value_label.set_text(brightness + "%");
    },

    _update_media: function() {
        if (!this._program_exists("playerctl")) {
            this._update_media_mpris();
            return;
        }

        Util.spawn_async(['sh', '-c', "playerctl status 2>/dev/null || true"], (status_out) => {
            let status = status_out ? status_out.trim() : "Stopped";
            if (!status)
                status = "Stopped";

            if (status === "Stopped") {
                this._update_media_mpris();
                return;
            }

            Util.spawn_async(['sh', '-c', "playerctl metadata --format '{{title}}\\t{{artist}}\\t{{playerName}}\\t{{mpris:artUrl}}\\t{{mpris:length}}\\t{{mpris:trackid}}' 2>/dev/null || true"], (meta_out) => {
                let parts = meta_out ? meta_out.trim().split('\t') : [];
                let title = parts[0] ? parts[0] : "Unknown Track";
                let artist = parts[1] ? parts[1] : "Unknown Artist";
                let player = parts[2] ? parts[2] : null;
                let art_url = parts[3] ? parts[3] : null;
                let length = parts[4] ? parseInt(parts[4]) : 0;
                let track_id = parts[5] ? parts[5] : null;
                this._set_media_state(status, title, artist, true, player, art_url, length, track_id);
            });
        });
    },

    _update_media_mpris: function() {
        if (!this._program_exists("gdbus")) {
            this._set_media_state("Stopped", "Not Playing", "Music", false, null);
            return;
        }

        let script = [
            "names=$(gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.ListNames 2>/dev/null | grep -o \"org.mpris.MediaPlayer2[^']*\")",
            "for player in $names; do",
            "  status=$(gdbus call --session --dest \"$player\" --object-path /org/mpris/MediaPlayer2 --method org.freedesktop.DBus.Properties.Get org.mpris.MediaPlayer2.Player PlaybackStatus 2>/dev/null | sed -n \"s/.*<'\\([^']*\\)'>.*/\\1/p\")",
            "  [ -z \"$status\" ] && continue",
            "  [ \"$status\" = \"Stopped\" ] && continue",
            "  meta=$(gdbus call --session --dest \"$player\" --object-path /org/mpris/MediaPlayer2 --method org.freedesktop.DBus.Properties.Get org.mpris.MediaPlayer2.Player Metadata 2>/dev/null)",
            "  title=$(printf '%s\\n' \"$meta\" | sed -n \"s/.*'xesam:title': <'\\([^']*\\)'.*/\\1/p; s/.*'xesam:title': <\\\"\\([^\\\"]*\\)\\\".*/\\1/p\" | head -1)",
            "  artist=$(printf '%s\\n' \"$meta\" | sed -n \"s/.*'xesam:artist': <\\['\\([^']*\\)'.*/\\1/p; s/.*'xesam:artist': <\\[\\\"\\([^\\\"]*\\)\\\".*/\\1/p\" | head -1)",
            "  art=$(printf '%s\\n' \"$meta\" | sed -n \"s/.*'mpris:artUrl': <'\\([^']*\\)'.*/\\1/p; s/.*'mpris:artUrl': <\\\"\\([^\\\"]*\\)\\\".*/\\1/p\" | head -1)",
            "  len=$(printf '%s\\n' \"$meta\" | sed -n \"s/.*'mpris:length': <uint64 \\([0-9]*\\)>.*/\\1/p; s/.*'mpris:length': <int64 \\([0-9]*\\)>.*/\\1/p\" | head -1)",
            "  track=$(printf '%s\\n' \"$meta\" | sed -n \"s/.*'mpris:trackid': <'\\([^']*\\)'.*/\\1/p; s/.*'mpris:trackid': <\\\"\\([^\\\"]*\\)\\\".*/\\1/p\" | head -1)",
            "  printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \"$status\" \"${title:-Unknown Track}\" \"${artist:-Unknown Artist}\" \"$player\" \"${art:-}\" \"${len:-0}\" \"${track:-}\"",
            "  exit 0",
            "done",
            "printf 'Stopped\\tNot Playing\\tMusic\\t\\t\\t0\\t\\n'"
        ].join("\n");

        Util.spawn_async(['sh', '-c', script], (out) => {
            let parts = out ? out.trim().split('\t') : [];
            let status = parts[0] ? parts[0] : "Stopped";
            let title = parts[1] ? parts[1] : "Not Playing";
            let artist = parts[2] ? parts[2] : "Music";
            let player = parts[3] ? parts[3] : null;
            let art_url = parts[4] ? parts[4] : null;
            let length = parts[5] ? parseInt(parts[5]) : 0;
            let track_id = parts[6] ? parts[6] : null;
            this._set_media_state(status, title, artist, status !== "Stopped", player, art_url, length, track_id);
        });
    },

    _set_media_state: function(status, title, artist, available, player_bus, art_url, length, track_id) {
        let track_changed = available && track_id && this._media_track_id && this._media_track_id !== track_id;
        this._media_status = status;
        this._media_title = title;
        this._media_artist = artist;
        this._media_player_bus = available ? player_bus : null;
        this._media_art_url = available ? art_url : null;
        this._media_length = available ? (length || 0) : 0;
        this._media_track_id = available ? track_id : null;
        if (!available || track_changed) {
            this._now_playing_progress_len_us = this._media_length;
        }
        this._set_media_art_source(this._media_art_url);

        if (this.music_title_label)
            this.music_title_label.set_text(this._ellipsize(title, 22));
        if (this.music_artist_label)
            this.music_artist_label.set_text(this._ellipsize(artist, 24));
        if (this.music_play_btn && this.music_play_btn._cc_icon)
            this.music_play_btn._cc_icon.set_icon_name(status === "Playing" ? "media-playback-pause-symbolic" : "media-playback-start-symbolic");
        if (this.now_playing_detail_play_btn && this.now_playing_detail_play_btn._cc_icon)
            this.now_playing_detail_play_btn._cc_icon.set_icon_name(status === "Playing" ? "media-playback-pause-symbolic" : "media-playback-start-symbolic");

        if (this.music_top_row)
            this.music_top_row.visible = available;
        if (this.music_title_label)
            this.music_title_label.visible = available;
        if (this.music_artist_label)
            this.music_artist_label.visible = available;
        if (this.music_empty_label)
            this.music_empty_label.visible = !available;
        if (this.music_controls)
            this.music_controls.visible = available;
        if (this.music_airplay_btn)
            this.music_airplay_btn.visible = available;
        if (this.now_playing_detail_title)
            this.now_playing_detail_title.set_text(available ? this._ellipsize(title, 34) : "Not Playing");
        if (this.now_playing_detail_artist) {
            this.now_playing_detail_artist.set_text(this._ellipsize(artist, 38));
            this.now_playing_detail_artist.visible = available;
        }
        if (this.now_playing_progress_slider)
            this._update_now_playing_progress(this.now_playing_progress_slider);

        if (this.music_title_label) {
            if (available) {
                this.music_title_label.set_text(this._ellipsize(title, 22));
                this.music_title_label.set_style("font-size: 12px; font-weight: 700; margin-top: 7px;");
            } else {
                this.music_title_label.set_text("Not Playing");
                this.music_title_label.set_style("font-size: 12px; font-weight: 700; margin-top: 7px;");
            }
        }

        let opacity = available ? 255 : 120;
        if (this.music_prev_btn)
            this.music_prev_btn.opacity = opacity;
        if (this.music_play_btn)
            this.music_play_btn.opacity = opacity;
        if (this.music_next_btn)
            this.music_next_btn.opacity = opacity;
    },

    _playerctl: function(action) {
        if (this._program_exists("playerctl")) {
            Util.spawnCommandLine("playerctl " + action);
        } else if (this._media_player_bus && this._program_exists("gdbus")) {
            let method = null;
            if (action === "play-pause")
                method = "PlayPause";
            else if (action === "previous")
                method = "Previous";
            else if (action === "next")
                method = "Next";

            if (!method)
                return;

            Util.spawnCommandLine(
                "gdbus call --session --dest " + GLib.shell_quote(this._media_player_bus) +
                " --object-path /org/mpris/MediaPlayer2 --method org.mpris.MediaPlayer2.Player." + method
            );
        } else {
            return;
        }

        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            if (this._destroyed)
                return false;
            this._update_media();
            if (this.now_playing_progress_slider)
                this._update_now_playing_progress(this.now_playing_progress_slider);
            return false;
        });
    },

    _update_modes: function() {
        let focus = this._get_focus_settings();
        if (focus) {
            let enabled = this._settings_get_boolean(focus.settings, focus.key, focus.enabled_value);
            this._set_tile_active(this.focus_box, enabled, enabled ? "On" : "Off");
        } else {
            this._set_tile_active(this.focus_box, false, "Settings");
        }

        let dark = this._is_dark_mode();
        this._set_tile_active(this.darkmode_box, dark, dark ? "On" : "Off");
    },

    _set_tile_active: function(tile, active, status) {
        if (!tile)
            return;

        let changed = tile._cc_active !== active;
        tile._cc_active = active;
        if (tile._cc_icon_bg) {
            if (active)
                tile._cc_icon_bg.add_style_class_name('control-center-button-active');
            else
                tile._cc_icon_bg.remove_style_class_name('control-center-button-active');
            if (changed)
                this._pulse_actor(tile._cc_icon_bg);
        }

        if (tile._cc_status)
            tile._cc_status.set_text(status ? status : "");
    },

    _get_focus_settings: function() {
        let candidates = [
            { schema: "org.cinnamon.desktop.notifications", key: "display-notifications", enabled_value: false },
            { schema: "org.gnome.desktop.notifications", key: "show-banners", enabled_value: false }
        ];

        for (let i = 0; i < candidates.length; i++) {
            let settings = this._get_settings(candidates[i].schema);
            if (settings && this._settings_has_key(settings, candidates[i].key))
                return { settings: settings, key: candidates[i].key, enabled_value: candidates[i].enabled_value };
        }

        return null;
    },

    _is_dark_mode: function() {
        let interface_settings = this._get_settings("org.gnome.desktop.interface");
        if (interface_settings) {
            if (this._settings_has_key(interface_settings, "color-scheme")) {
                let scheme = this._settings_get_string(interface_settings, "color-scheme", "default");
                if (scheme === "prefer-dark")
                    return true;
            }

            if (this._settings_has_key(interface_settings, "gtk-theme")) {
                let gtk_theme = this._settings_get_string(interface_settings, "gtk-theme", "");
                if (gtk_theme.toLowerCase().indexOf("dark") !== -1)
                    return true;
            }
        }

        let cinnamon_theme = this._get_settings("org.cinnamon.theme");
        if (cinnamon_theme && this._settings_has_key(cinnamon_theme, "name")) {
            let theme = this._settings_get_string(cinnamon_theme, "name", "");
            return theme.toLowerCase().indexOf("dark") !== -1;
        }

        return false;
    },

    _program_exists: function(name) {
        return !!GLib.find_program_in_path(name);
    },

    _get_settings: function(schema_id) {
        if (this._schema_cache[schema_id] !== undefined)
            return this._schema_cache[schema_id];

        try {
            let source = Gio.SettingsSchemaSource.get_default();
            if (!source || !source.lookup(schema_id, true)) {
                this._schema_cache[schema_id] = null;
                return null;
            }

            this._schema_cache[schema_id] = new Gio.Settings({ schema_id: schema_id });
            return this._schema_cache[schema_id];
        } catch (e) {
            this._schema_cache[schema_id] = null;
            return null;
        }
    },

    _settings_has_key: function(settings, key) {
        try {
            settings.get_value(key);
            return true;
        } catch (e) {
            return false;
        }
    },

    _settings_get_boolean: function(settings, key, enabled_value) {
        try {
            let value = settings.get_boolean(key);
            return value === enabled_value;
        } catch (e) {
            return false;
        }
    },

    _settings_set_boolean: function(settings, key, enabled) {
        try {
            settings.set_boolean(key, enabled);
        } catch (e) {
        }
    },

    _settings_get_string: function(settings, key, fallback) {
        try {
            return settings.get_string(key);
        } catch (e) {
            return fallback;
        }
    },

    _settings_set_string: function(settings, key, value) {
        try {
            settings.set_string(key, value);
        } catch (e) {
        }
    },

    _ellipsize: function(text, limit) {
        if (!text)
            return "";
        if (text.length <= limit)
            return text;
        return text.substr(0, limit - 3) + "...";
    },

    _open_settings: function(module) {
        if (!this._program_exists("cinnamon-settings"))
            return;

        Util.spawnCommandLine("cinnamon-settings " + module);
        this.menu.close();
    },

    _open_network_settings: function() {
        if (GLib.find_program_in_path("nm-connection-editor")) {
            Util.spawnCommandLine("nm-connection-editor");
            this.menu.close();
        } else if (GLib.find_program_in_path("x-terminal-emulator") && GLib.find_program_in_path("nmtui")) {
            Util.spawnCommandLine("x-terminal-emulator -e nmtui");
            this.menu.close();
        } else {
            this._set_wifi_error(this.wifi_item.status.get_text(), "Network settings unavailable");
        }
    },

    _toggle_wifi: function() {
        if (!this._program_exists("nmcli")) {
            this._set_item_active(this.wifi_item, false, "Unavailable");
            return;
        }

        let is_off = this.wifi_item.status.get_text() === "Off";
        let operation_id = this._begin_wifi_operation();
        this._connecting_ssid = null;
        this._wifi_password_prompt_ssid = null;
        this._wifi_expanded_ssid = null;
        this._clear_wifi_feedback();
        
        // Icon bounce animation
        this.wifi_item.icon.ease({
            scale_x: 0.7, scale_y: 0.7, opacity: 150,
            duration: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this.wifi_item.icon.ease({
                    scale_x: 1.0, scale_y: 1.0, opacity: 255,
                    duration: 150, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE
                });
            }
        });

        if (this.wifi_modal_toggle_icon) {
            this.wifi_modal_toggle_icon.ease({
                scale_x: 0.7, scale_y: 0.7, opacity: 150,
                duration: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    this.wifi_modal_toggle_icon.ease({
                        scale_x: 1.0, scale_y: 1.0, opacity: 255,
                        duration: 150, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE
                    });
                }
            });
        }

        Util.spawnCommandLine("nmcli radio wifi " + (is_off ? "on" : "off"));
        
        // Optimistic UI update
        this._set_item_active(this.wifi_item, is_off, is_off ? "Turning On" : "Turning Off");
        this._sync_wifi_modal_toggle(is_off);

        if (!is_off) {
            if (this._modal_bin.visible) this._hide_wifi_networks();
        }

        this._add_wifi_timeout(700, () => {
            if (!this._is_current_wifi_operation(operation_id))
                return false;

            this._update_status();
            if (is_off && !this._modal_bin.visible)
                this._show_wifi_networks();
            return false;
        });
    },

    _show_wifi_networks: function() {
        this._hide_detail_panel();
        
        // Hide main box to focus on the wifi modal
        this.main_box.hide();
        
        this._position_wifi_modal();
        this._modal_backdrop.show();
        this._modal_bin.opacity = 0;
        this._modal_bin.translation_x = 22;
        this._modal_bin.scale_x = 0.98;
        this._modal_bin.scale_y = 0.98;
        this._modal_bin.show();
        this._modal_bin.raise_top();
        this._modal_bin.ease({
            opacity: 255,
            translation_x: 0,
            scale_x: 1.0,
            scale_y: 1.0,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD
        });
        this._update_known_networks(() => {
            this._refresh_wifi_networks();
        });
    },

    _update_known_networks: function(callback) {
        if (!this._program_exists("nmcli")) {
            if (callback) callback();
            return;
        }
        
        // Fetch all wireless connection SSIDs. 
        // We look for '802-11-wireless.ssid' specifically to get the real network name.
        let cmd = ['sh', '-c', "nmcli -t -f UUID,TYPE connection show | grep 802-11-wireless | cut -d: -f1 | xargs -I {} nmcli -g 802-11-wireless.ssid connection show {}"];
        
        Util.spawn_async(cmd, (out) => {
            let names = [];
            if (out) {
                let lines = out.trim().split('\n');
                for (let i = 0; i < lines.length; i++) {
                    let ssid = lines[i].trim();
                    if (ssid) names.push(ssid);
                }
            }
            this._known_networks = names;
            if (callback) callback();
        });
    },


    _position_wifi_modal: function() {
        // Expand to full applet size
        this._modal_bin.set_position(0, 0);
        this._modal_bin.set_width(376);
        this._modal_bin.set_height(528);
        this._modal_bin.set_style("width: 376px; min-width: 376px; max-width: 376px; height: 528px; min-height: 528px; max-height: 528px;");
        
        this.wifi_modal.set_width(376);
        this.wifi_modal.set_height(528);
        this.wifi_modal.set_style(this._panel_material_style("14px", 30, 0.9) + " height: 528px;");

        if (this.network_scroll)
            this.network_scroll.set_style("height: 400px;"); // Adjusted for footer
    },

    _hide_wifi_networks: function() {
        if (!this._modal_bin.visible) {
            if (!this._detail_bin || !this._detail_bin.visible)
                this._modal_backdrop.hide();
            this.main_box.show();
            return;
        }

        this._wifi_expanded_ssid = null;
        if (!this._connecting_ssid) {
            this._wifi_password_prompt_ssid = null;
            this._clear_wifi_feedback();
        }
        this._modal_bin.ease({
            opacity: 0,
            translation_x: 18,
            scale_x: 0.98,
            scale_y: 0.98,
            duration: 150,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                this._modal_bin.hide();
                this._modal_bin.opacity = 255;
                this._modal_bin.translation_x = 0;
                this._modal_bin.scale_x = 1.0;
                this._modal_bin.scale_y = 1.0;
                this.network_box.destroy_all_children();
                if (!this._detail_bin || !this._detail_bin.visible)
                    this._modal_backdrop.hide();
                
                // Restore main box
                this.main_box.show();
                this.main_box.opacity = 0;
                this.main_box.ease({
                    opacity: 255,
                    duration: 150,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD
                });
            }
        });
    },


    _refresh_wifi_networks: function() {
        this.network_box.destroy_all_children();

        if (!this._program_exists("nmcli")) {
            this._sync_wifi_modal_toggle(false);
            this._add_detail_row(this.network_box, "dialog-error-symbolic", "Wi-Fi unavailable", "nmcli was not found", false, null);
            return;
        }

        if (this.wifi_item.status.get_text() === "Off") {
            this._sync_wifi_modal_toggle(false);
            this._add_section_header(this.network_box, "Status");
            this._add_detail_row(this.network_box, "network-wireless-symbolic", "Wi-Fi Off", "Turn on to scan nearby networks", false, () => this._toggle_wifi());
            return;
        }

        this._sync_wifi_modal_toggle(true);

        let current_ssid = this.wifi_item.status.get_text();
        let is_connected = current_ssid &&
            current_ssid !== "On" && current_ssid !== "Off" &&
            current_ssid !== "Turning On" && current_ssid !== "Turning Off" &&
            current_ssid !== "Connecting" && current_ssid !== "Not Connected";

        if (is_connected) {
            this._add_section_header(this.network_box, "Connected");

            let row = this._create_wifi_network_row({
                ssid: current_ssid,
                secured: true,
                signal: 100,
                active: true
            });
            this.network_box.add_actor(row);

            this._add_submenu_separator(this.network_box);

            this._add_section_header(this.network_box, "Other Networks");
        } else {
            this._add_section_header(this.network_box, "Wi-Fi Networks");
        }


        let scanning_box = new St.BoxLayout({ vertical: false, x_expand: true, style_class: "control-center-source-row" });
        scanning_box.set_style("align-items: center;");
        let spinner = new St.Icon({ icon_name: "view-refresh-symbolic", icon_size: 14 });
        spinner.set_style("margin-right: 8px; opacity: 0.8;");
        this._start_spinner(spinner);
        scanning_box.add_actor(spinner);
        let scanning_text = new St.BoxLayout({ vertical: true, x_expand: true });
        scanning_text.add_actor(new St.Label({ text: "Scanning", style_class: "control-center-row-title" }));
        scanning_text.add_actor(new St.Label({ text: "Looking for nearby networks...", style_class: "control-center-row-subtitle" }));
        scanning_box.add_actor(scanning_text);
        this.network_box.add_actor(scanning_box);

        this._scan_wifi(true, (out) => {
            if (this._destroyed || !this._modal_bin.visible)
                return;
            this._stop_spinner(spinner);
            this._render_wifi_networks(this._parse_wifi_networks(out));
        });
    },

    _update_wifi_networks: function() {
        this._scan_wifi(false, (out) => {
            if (this._destroyed || !this._modal_bin.visible)
                return;

            // Optimization: prevent flicker if results haven't changed
            if (out && out === this._last_wifi_scan)
                return;
            this._last_wifi_scan = out;

            this._render_wifi_networks(this._parse_wifi_networks(out));
        });
    },

    _scan_wifi: function(rescan, callback) {
        if (!this._program_exists("nmcli")) {
            callback("");
            return;
        }

        if (this._is_scanning) {
            // If already scanning, don't start another one but maybe call back later
            // For now just skip to prevent nmcli lock
            return;
        }

        this._is_scanning = true;
        let cmd = ['nmcli', '-t', '-f', 'SSID,SECURITY,SIGNAL,IN-USE', 'dev', 'wifi', 'list'];
        if (rescan)
            cmd.push('--rescan', 'yes');
            
        Util.spawn_async(cmd, (out) => {
            this._is_scanning = false;
            callback(out);
        });
    },


    _render_wifi_networks: function(networks) {
        if (this._destroyed || !this.network_box)
            return;

        this.network_box.destroy_all_children();
        this._sync_wifi_modal_toggle(true);

        if (!networks.length && !this._connecting_ssid && !this._wifi_password_prompt_ssid) {
            this._add_section_header(this.network_box, "Networks");
            this._add_detail_row(this.network_box, "network-wireless-symbolic", "No Networks Found", "Try again or open Wi-Fi settings", false, null);
            return;
        }

        let active_net = null;
        let other_nets = [];
        let connecting_net = null;


        for (let i = 0; i < networks.length; i++) {
            if (networks[i].ssid === this._connecting_ssid) {
                connecting_net = networks[i];
                connecting_net.connecting = true;
                connecting_net.secured = this._connecting_secured || connecting_net.secured;
            } else if (networks[i].active) {
                active_net = networks[i];
            } else {
                other_nets.push(networks[i]);
            }
        }

        // If connecting but not found in scan yet, create a placeholder
        if (this._connecting_ssid && !connecting_net) {
            connecting_net = {
                ssid: this._connecting_ssid,
                secured: this._connecting_secured,
                signal: 0,
                active: false,
                connecting: true
            };
        }

        if (this._wifi_password_prompt_ssid && !connecting_net) {
            let password_net = null;
            for (let i = 0; i < other_nets.length; i++) {
                if (other_nets[i].ssid === this._wifi_password_prompt_ssid) {
                    password_net = other_nets.splice(i, 1)[0];
                    break;
                }
            }

            if (!password_net && active_net && active_net.ssid === this._wifi_password_prompt_ssid) {
                password_net = active_net;
                active_net = null;
            }

            if (!password_net) {
                password_net = {
                    ssid: this._wifi_password_prompt_ssid,
                    secured: true,
                    signal: 0,
                    active: false
                };
            }

            password_net.show_password = true;
            password_net.error_message = this._wifi_error_ssid === password_net.ssid ? this._wifi_error_message : null;
            other_nets.unshift(password_net);
        }

        // Connected / Connecting section
        if (connecting_net) {
            connecting_net.show_password = this._wifi_password_prompt_ssid === connecting_net.ssid;
            connecting_net.show_actions = this._wifi_expanded_ssid === connecting_net.ssid;
            this._add_section_header(this.network_box, "Connecting");
            this.network_box.add_actor(this._create_wifi_network_row(connecting_net));
        } else if (active_net) {
            active_net.show_actions = this._wifi_expanded_ssid === active_net.ssid;
            this._add_section_header(this.network_box, "Connected");
            this.network_box.add_actor(this._create_wifi_network_row(active_net));
        }

        // Separator
        let has_others = other_nets.length > 0;
        if ((connecting_net || active_net) && has_others) {
            this._add_submenu_separator(this.network_box);
            this._add_section_header(this.network_box, "Other Networks");
        } else if (!connecting_net && !active_net) {
            this._add_section_header(this.network_box, "Wi-Fi Networks");
        }

        for (let i = 0; i < other_nets.length && i < 10; i++) {
            let net = other_nets[i];
            if (this._wifi_error_ssid === net.ssid)
                net.error_message = this._wifi_error_message;
            
            // Critical: Set expansion flags for all networks
            net.show_password = this._wifi_password_prompt_ssid === net.ssid;
            net.show_actions = this._wifi_expanded_ssid === net.ssid;
            
            this.network_box.add_actor(this._create_wifi_network_row(net));
        }
    },



    _create_wifi_network_row: function(network) {
        let row_box = new St.BoxLayout({ vertical: true, x_expand: true });
        row_box.x_align = Clutter.ActorAlign.FILL;
        row_box.set_style("margin-top: 2px;");
        
        if (network.show_password || network.show_actions)
            row_box.add_style_class_name('control-center-row-expanded');

        let row_class = network.active ? 'control-center-source-row control-center-source-row-active' : 'control-center-source-row';
        let button = new St.Button({ style_class: row_class, x_expand: true });
        button.x_align = Clutter.ActorAlign.FILL;

        let content = new St.BoxLayout({ vertical: false, x_expand: true });
        content.x_align = Clutter.ActorAlign.FILL;
        content.set_style("align-items: center;");

        let icon_name;
        if (network.connecting)
            icon_name = "view-refresh-symbolic";
        else
            icon_name = this._wifi_signal_icon(network.signal);

        let icon = new St.Icon({ icon_name: icon_name, icon_size: 16, style_class: "control-center-source-icon" });
        icon.set_style("margin-right: 8px;");
        content.add_actor(icon);

        if (network.connecting) {
            icon.pivot_point = new Clutter.Point({ x: 0.5, y: 0.5 });
            row_box._spin_angle = 0;
            row_box._spin_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => {
                if (!icon.get_stage()) {
                    let index = this._wifi_spinner_timeout_ids.indexOf(row_box._spin_id);
                    if (index !== -1)
                        this._wifi_spinner_timeout_ids.splice(index, 1);
                    return false;
                }
                row_box._spin_angle = (row_box._spin_angle + 10) % 360;
                icon.set_rotation_angle(Clutter.RotateAxis.Z_AXIS, row_box._spin_angle);
                return true;
            });
            this._wifi_spinner_timeout_ids.push(row_box._spin_id);
        }

        let texts = new St.BoxLayout({ vertical: true, x_expand: true });
        texts.x_align = Clutter.ActorAlign.START;
        
        let label = new St.Label({ text: network.ssid, style_class: "control-center-row-title" });
        label.x_align = Clutter.ActorAlign.START;
        texts.add_actor(label);
        
        let subtitle = new St.Label({ text: this._wifi_network_subtitle(network), style_class: "control-center-row-subtitle" });
        subtitle.x_align = Clutter.ActorAlign.START;
        texts.add_actor(subtitle);
        
        content.add_actor(texts);

        let right_icons = new St.BoxLayout({ vertical: false });
        right_icons.x_align = Clutter.ActorAlign.END;
        right_icons.set_style("margin-left: 8px;");

        if (network.active)
            right_icons.add_actor(new St.Label({ text: "*", style_class: "control-center-checkmark" }));

        if (network.secured) {
            let lock = new St.Icon({ icon_name: "changes-prevent-symbolic", icon_size: 12 });
            lock.set_style("opacity: 0.55; margin-left: 4px;");
            right_icons.add_actor(lock);
        }

        content.add_actor(right_icons);
        button.set_child(content);
        this._connect_press_animation(button);
        row_box.add_actor(button);







        button.connect('clicked', () => {
            if (network.connecting)
                return;

            // Toggle actions for ANY network clicked
            this._toggle_wifi_network_actions(network.ssid);
        });

        if (network.error_message) {
            let error = new St.Label({ text: network.error_message, style_class: "control-center-inline-error" });
            error.set_style("margin: 4px 10px 0 36px;");
            row_box.add_actor(error);
        }

        if (network.show_password)
            row_box.add_actor(this._create_wifi_password_box(network));

        if (network.show_actions || (network.active && this._wifi_expanded_ssid === network.ssid))
            row_box.add_actor(this._create_wifi_actions_box(network, icon, label));

        return row_box;
    },


    _wifi_network_subtitle: function(network) {
        if (network.connecting)
            return "Joining network...";
        if (network.active)
            return "Connected";
        if (network.show_password)
            return "Password required";

        return network.secured ? "Secured" : "Open";
    },


    _create_wifi_password_box: function(network) {
        let password_box = new St.BoxLayout({ vertical: false, x_expand: true });
        password_box.set_style("margin: 8px 0 4px 36px; spacing: 8px;");

        let entry = new St.Entry({
            hint_text: "Password",
            can_focus: true,
            style_class: "control-center-password-entry"
        });
        entry.set_style("width: 140px;");
        entry.clutter_text.set_password_char('\u25cf');
        password_box.add_actor(entry);

        let connect = new St.Button({ label: "Join", style_class: "control-center-pill-button control-center-pill-button-active" });
        this._connect_press_animation(connect);
        password_box.add_actor(connect);


        let join = () => {
            let password = entry.get_text();
            if (!password) {
                this._set_wifi_error(network.ssid, "Password required");
                return;
            }

            this._connect_wifi_network(network.ssid, password, true);
        };

        connect.connect('clicked', join);
        entry.clutter_text.connect('activate', join);

        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            if (entry.get_stage())
                global.stage.set_key_focus(entry.clutter_text);
            return false;
        });

        return password_box;
    },

    _create_wifi_actions_box: function(network, icon, label) {
        let actions = new St.BoxLayout({ vertical: false, x_expand: true });
        actions.set_style("margin: 8px 0 4px 36px; spacing: 8px;");

        let is_known = this._known_networks.indexOf(network.ssid) !== -1;

        if (!network.active) {
            let connect_btn = new St.Button({ label: "Connect", style_class: "control-center-pill-button control-center-pill-button-active" });
            this._connect_press_animation(connect_btn);
            connect_btn.connect('clicked', () => {
                if (network.secured && !is_known) {
                    this._wifi_password_prompt_ssid = network.ssid;
                    this._update_wifi_networks();
                } else {
                    this._connect_wifi_network(network.ssid, null, network.secured);
                }
            });
            actions.add_actor(connect_btn);
        } else {
            let disconnect = new St.Button({ label: "Disconnect", style_class: "control-center-pill-button" });
            this._connect_press_animation(disconnect);
            disconnect.connect('clicked', () => {
                this._disconnect_wifi(network.ssid, icon, label);
            });
            actions.add_actor(disconnect);
        }

        if (is_known) {
            let forget = new St.Button({ label: "Forget", style_class: "control-center-pill-button" });
            this._connect_press_animation(forget);
            forget.connect('clicked', () => {
                Util.spawn_async(['nmcli', 'connection', 'delete', network.ssid], () => {
                    this._wifi_expanded_ssid = null;
                    this._update_known_networks(() => {
                        this._update_wifi_networks();
                    });
                });
            });
            actions.add_actor(forget);
        }

        let settings = new St.Button({ label: "Settings", style_class: "control-center-pill-button" });
        this._connect_press_animation(settings);
        settings.connect('clicked', () => {
            this._open_network_settings();
        });
        actions.add_actor(settings);

        return actions;
    },



    _toggle_wifi_network_actions: function(ssid) {
        this._wifi_expanded_ssid = this._wifi_expanded_ssid === ssid ? null : ssid;
        this._wifi_password_prompt_ssid = null;
        this._wifi_error_ssid = null;
        this._wifi_error_message = null;
        this._update_wifi_networks();
    },

    _set_wifi_error: function(ssid, message) {
        this._connecting_ssid = null;
        this._wifi_success_ssid = null;
        this._wifi_error_ssid = ssid;
        this._wifi_error_message = message;
        this._wifi_password_prompt_ssid = ssid;
        this._update_wifi_networks();
    },

    _begin_wifi_operation: function() {
        this._wifi_operation_id++;
        return this._wifi_operation_id;
    },

    _is_current_wifi_operation: function(operation_id) {
        return operation_id === this._wifi_operation_id;
    },

    _add_wifi_timeout: function(delay, callback) {
        let id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            let index = this._wifi_timeout_ids.indexOf(id);
            if (index !== -1)
                this._wifi_timeout_ids.splice(index, 1);
            return callback();
        });

        this._wifi_timeout_ids.push(id);
        return id;
    },

    _clear_wifi_feedback: function() {
        this._wifi_error_ssid = null;
        this._wifi_error_message = null;
        this._wifi_success_ssid = null;
    },

    _disconnect_wifi: function(ssid, icon, label) {
        let operation_id = this._begin_wifi_operation();
        this._connecting_ssid = null;
        this._wifi_password_prompt_ssid = null;
        this._wifi_expanded_ssid = null;
        this._clear_wifi_feedback();
        this._set_item_active(this.wifi_item, false, "On");

        // Animate the row: spin icon, fade text
        if (icon) {
            icon.ease({
                opacity: 60,
                scale_x: 0.6, scale_y: 0.6,
                duration: 300,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
        if (label) {
            label.ease({
                opacity: 100,
                duration: 250,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }

        // Find the wifi device name and disconnect it directly
        Util.spawn_async(['sh', '-c', 'nmcli -t -f DEVICE,TYPE device status | grep :wifi$ | head -1 | cut -d: -f1'], (dev_out) => {
            if (!this._is_current_wifi_operation(operation_id))
                return;

            let device = dev_out ? dev_out.trim() : "";
            if (device) {
                Util.spawn_async(['nmcli', 'device', 'disconnect', device], () => {
                    this._add_wifi_timeout(1200, () => {
                        if (!this._is_current_wifi_operation(operation_id))
                            return false;

                        this._update_status();
                        this._update_wifi_networks();
                        return false;
                    });
                });
            } else {
                this._set_wifi_error(ssid, "Wi-Fi device not found");
            }
        });
    },

    _try_connect_wifi: function(ssid, row_box) {
        let operation_id = this._begin_wifi_operation();
        this._wifi_password_prompt_ssid = null;
        this._wifi_expanded_ssid = null;
        this._clear_wifi_feedback();
        this._set_item_active(this.wifi_item, true, "Connecting");
        this._connecting_ssid = ssid;
        this._connecting_secured = true;

        // Immediately show the connecting state
        this._scan_wifi(false, (current) => {
            if (this._destroyed || !this._is_current_wifi_operation(operation_id))
                return;
            this._render_wifi_networks(this._parse_wifi_networks(current));
        });

        Util.spawn_async(['sh', '-c', "nmcli device wifi connect " + GLib.shell_quote(ssid) + " 2>&1"], (out) => {
            if (!this._is_current_wifi_operation(operation_id))
                return;

            let success = out && (out.includes("successfully activated") || out.indexOf("başarıyla etkinleştirildi") !== -1);
            
            this._add_wifi_timeout(success ? 800 : 2500, () => {
                if (!this._is_current_wifi_operation(operation_id))
                    return false;

                this._scan_wifi(false, (scan_out) => {
                    if (!this._is_current_wifi_operation(operation_id))
                        return;

                    this._connecting_ssid = null;
                    let connected = this._active_wifi_ssid(scan_out);

                    if (success || connected === ssid) {
                        this._wifi_success_ssid = ssid;
                        this._update_status();
                        this._render_wifi_networks(this._parse_wifi_networks(scan_out));
                        this._wifi_success_timeout_id = this._add_wifi_timeout(1500, () => {
                            if (!this._is_current_wifi_operation(operation_id))
                                return false;
                            if (this._wifi_success_ssid === ssid)
                                this._wifi_success_ssid = null;
                            if (this._modal_bin.visible)
                                this._update_wifi_networks();
                            return false;
                        });
                    } else {
                        let error = "Connection failed";
                        if (out) {
                            if (out.includes("Secrets were required") || out.includes("parola")) error = "Password required";
                            else if (out.includes("not found") || out.includes("bulunamadı")) error = "Network not found";
                        }
                        this._set_wifi_error(ssid, error);
                    }
                });
                return false;
            });
        });
    },

    _connect_wifi_network: function(ssid, password, secured) {
        let operation_id = this._begin_wifi_operation();
        this._wifi_password_prompt_ssid = null;
        this._wifi_expanded_ssid = null;
        this._clear_wifi_feedback();
        this._set_item_active(this.wifi_item, true, "Connecting");
        this._connecting_ssid = ssid;
        this._connecting_secured = !!password;

        // Immediately show the connecting state
        this._scan_wifi(false, (current) => {
            if (this._destroyed || !this._is_current_wifi_operation(operation_id))
                return;
            this._render_wifi_networks(this._parse_wifi_networks(current));
        });

        let command = "nmcli device wifi connect " + GLib.shell_quote(ssid);
        if (password)
            command += " password " + GLib.shell_quote(password);

        Util.spawn_async(['sh', '-c', command + " 2>&1"], (out) => {
            if (!this._is_current_wifi_operation(operation_id))
                return;

            let success = out && (out.includes("successfully activated") || out.indexOf("başarıyla etkinleştirildi") !== -1);

            this._add_wifi_timeout(success ? 800 : 2500, () => {
                if (!this._is_current_wifi_operation(operation_id))
                    return false;

                this._scan_wifi(false, (scan_out) => {
                    if (!this._is_current_wifi_operation(operation_id))
                        return;

                    this._connecting_ssid = null;
                    let connected = this._active_wifi_ssid(scan_out);

                    if (success || connected === ssid) {
                        this._wifi_success_ssid = ssid;
                        this._update_status();
                        this._render_wifi_networks(this._parse_wifi_networks(scan_out));
                        this._wifi_success_timeout_id = this._add_wifi_timeout(1500, () => {
                            if (!this._is_current_wifi_operation(operation_id))
                                return false;
                            if (this._wifi_success_ssid === ssid)
                                this._wifi_success_ssid = null;
                            if (this._modal_bin.visible)
                                this._update_wifi_networks();
                            return false;
                        });
                    } else {
                        let error = "Connection failed";
                        if (out) {
                            if (out.includes("Secrets were required") || out.includes("parola")) error = "Password required";
                            else if (out.includes("not found") || out.includes("bulunamadı")) error = "Network not found";
                        }
                        this._set_wifi_error(ssid, error);
                    }
                });
                return false;
            });
        });
    },


    _parse_wifi_networks: function(out) {
        let networks = [];
        let seen = {};
        if (!out)
            return networks;

        let lines = out.split('\n');
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            if (!line)
                continue;

            let parts = this._split_nmcli_line(line);
            let ssid = this._unescape_nmcli(parts[0] || "");
            if (!ssid || seen[ssid])
                continue;

            seen[ssid] = true;
            networks.push({
                ssid: ssid,
                secured: !!(parts[1] && parts[1] !== "--"),
                signal: parseInt(parts[2] || "0"),
                active: parts[3] === "*"
            });
        }

        networks.sort((a, b) => {
            if (a.active)
                return -1;
            if (b.active)
                return 1;
            return b.signal - a.signal;
        });

        return networks;
    },

    _active_wifi_ssid: function(out) {
        if (!out)
            return null;

        let lines = out.split('\n');
        for (let i = 0; i < lines.length; i++) {
            let line = lines[i].trim();
            if (!line)
                continue;

            let parts = this._split_nmcli_line(line);
            if (parts[0] === "yes")
                return this._unescape_nmcli(parts[1] || "");
        }

        return null;
    },

    _split_nmcli_line: function(line) {
        let parts = [];
        let current = "";
        let escaped = false;

        for (let i = 0; i < line.length; i++) {
            let ch = line[i];
            if (escaped) {
                current += ch;
                escaped = false;
            } else if (ch === "\\") {
                escaped = true;
            } else if (ch === ":") {
                parts.push(current);
                current = "";
            } else {
                current += ch;
            }
        }

        parts.push(current);
        return parts;
    },

    _unescape_nmcli: function(value) {
        return value.replace(/\\:/g, ":").replace(/\\\\/g, "\\");
    },

    _wifi_signal_icon: function(signal) {
        if (signal >= 75)
            return "network-wireless-signal-excellent-symbolic";
        if (signal >= 50)
            return "network-wireless-signal-good-symbolic";
        if (signal >= 25)
            return "network-wireless-signal-ok-symbolic";
        return "network-wireless-signal-weak-symbolic";
    },

    _toggle_bt: function() {
        if (!this._program_exists("bluetoothctl")) {
            this._set_item_active(this.bt_item, false, "Unavailable");
            return;
        }

        let is_off = this.bt_item.status.get_text() === "Off";
        
        // Icon bounce animation
        this.bt_item.icon.ease({
            scale_x: 0.7, scale_y: 0.7, opacity: 150,
            duration: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this.bt_item.icon.ease({
                    scale_x: 1.0, scale_y: 1.0, opacity: 255,
                    duration: 150, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE
                });
            }
        });

        Util.spawnCommandLine("bluetoothctl " + (is_off ? "power on" : "power off"));
        if (this._bt_timeout_id)
            GLib.source_remove(this._bt_timeout_id);
        if (this._focus_timer_id)
            GLib.source_remove(this._focus_timer_id);

        this._bt_timeout_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            this._bt_timeout_id = 0;
            if (this._destroyed)
                return false;
            this._update_status();
            return false;
        });
    },

    _set_volume: function(value) {
        if (!this._program_exists("pactl")) {
            this._set_volume_feedback(null);
            return;
        }

        this._setting_volume = true;
        if (this._volume_timeout_id)
            GLib.source_remove(this._volume_timeout_id);

        this._volume_timeout_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            let percent = Math.round(value * 100);
            let boundary = percent <= 0 ? "min" : (percent >= 100 ? "max" : null);
            if (boundary && boundary !== this._last_volume_boundary)
                this._rubber_band_actor(this.volume_icon);
            this._last_volume_boundary = boundary;
            if (percent > 0)
                Util.spawnCommandLine("pactl set-sink-mute @DEFAULT_SINK@ 0");
            Util.spawnCommandLine("pactl set-sink-volume @DEFAULT_SINK@ " + percent + "%");
            this._set_volume_feedback(percent);
            this._volume_timeout_id = 0;
            this._setting_volume = false;
            return false;
        });
    },

    _set_brightness: function(value) {
        if (!this._program_exists("gdbus")) {
            this._set_brightness_feedback(null);
            return;
        }

        this._setting_brightness = true;
        if (this._brightness_timeout_id)
            GLib.source_remove(this._brightness_timeout_id);

        this._brightness_timeout_id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => {
            let percent = Math.max(1, Math.round(value * 100));
            let boundary = percent <= 1 ? "min" : (percent >= 100 ? "max" : null);
            if (boundary && boundary !== this._last_brightness_boundary)
                this._rubber_band_actor(this.brightness_icon);
            this._last_brightness_boundary = boundary;
            Util.spawnCommandLine("gdbus call --session --dest org.cinnamon.SettingsDaemon.Power --object-path /org/cinnamon/SettingsDaemon/Power --method org.cinnamon.SettingsDaemon.Power.Screen.SetPercentage " + percent);
            this._set_brightness_feedback(percent);
            this._brightness_timeout_id = 0;
            this._setting_brightness = false;
            return false;
        });
    },

    _toggle_mute: function() {
        if (!this._program_exists("pactl")) {
            this._set_volume_feedback(null);
            return;
        }

        Util.spawnCommandLine("pactl set-sink-mute @DEFAULT_SINK@ toggle");
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            if (this._destroyed)
                return false;
            this._update_sliders();
            return false;
        });
    },

    on_applet_clicked: function(event) {
        this.menu.toggle();
    },

    on_applet_removed_from_panel: function() {
        this._destroyed = true;
        this._destroy_blur_background();
        if (this._panel_style_changed_id && this.panel && this.panel.actor) {
            this.panel.actor.disconnect(this._panel_style_changed_id);
            this._panel_style_changed_id = 0;
        }
        if (this._update_loop_id)
            GLib.source_remove(this._update_loop_id);
        if (this._volume_timeout_id)
            GLib.source_remove(this._volume_timeout_id);
        if (this._brightness_timeout_id)
            GLib.source_remove(this._brightness_timeout_id);
        if (this._bt_timeout_id)
            GLib.source_remove(this._bt_timeout_id);
        if (this._wifi_long_press_id)
            GLib.source_remove(this._wifi_long_press_id);
        if (this._spinner_timeout)
            GLib.source_remove(this._spinner_timeout);
        if (this._now_playing_progress_poll_id)
            GLib.source_remove(this._now_playing_progress_poll_id);
        if (this._wifi_timeout_ids) {
            for (let i = 0; i < this._wifi_timeout_ids.length; i++)
                GLib.source_remove(this._wifi_timeout_ids[i]);
            this._wifi_timeout_ids = [];
        }
        if (this._wifi_spinner_timeout_ids) {
            for (let i = 0; i < this._wifi_spinner_timeout_ids.length; i++)
                GLib.source_remove(this._wifi_spinner_timeout_ids[i]);
            this._wifi_spinner_timeout_ids = [];
        }
    }
};

function main(metadata, orientation, panel_height, instance_id) {
    return new ControlCenterApplet(metadata, orientation, panel_height, instance_id);
}
