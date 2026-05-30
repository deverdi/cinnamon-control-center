<div align="center">

# Cinnamon Control Center

**A modern quick-settings panel for the Cinnamon desktop.**  
Wi-Fi, Bluetooth, audio, brightness, media player and more — one click away.

*Cinnamon paneli için modern bir kontrol merkezi applet'i.*  
*Wi-Fi, Bluetooth, ses, parlaklık, medya oynatıcı ve daha fazlasına hızlı erişim.*

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)
[![Cinnamon](https://img.shields.io/badge/Cinnamon-5.4%2B-green.svg)](https://github.com/linuxmint/cinnamon)
[![Status](https://img.shields.io/badge/status-active%20development-orange.svg)]()

> ⚠️ **Work in progress / Geliştirme aşamasında** — Not a stable release. Expect rough edges and bugs.  
> *Tam sürüm değildir. Eksikler ve hatalar içerebilir.*

</div>

---

## Screenshot / Ekran Görüntüsü

> Replace with your actual screenshot: `![Control Center](screenshots/preview.png)`

```
╭─────────────────────────────────────────────╮
│  ⊞  Cinnamon Control Center                 │
├──────────┬──────────┬──────────┬────────────┤
│  📶 Wi-Fi│ 🔵  BT  │ 🔕 Focus │ 🌙  Dark   │
│   ON  ▼  │  ON   ▼ │   off    │   off      │
├──────────┴──────────┴──────────┴────────────┤
│  🎵  Now Playing                            │
│  ◀◀   ▶   ▶▶        Artist — Song Title    │
├─────────────────────────────────────────────┤
│  🔊 Volume      ████████░░░░  68%    mute   │
│  ☀️  Brightness  ██████░░░░░░  54%          │
├──────────┬──────────┬──────────┬────────────┤
│  🔗 Share│  🖥 Display│ 📷 Shot │ 🔈 Output  │
╰──────────┴──────────┴──────────┴────────────╯
```

---

## Features / Özellikler

| Card | English | Türkçe |
|------|---------|--------|
| 📶 **Wi-Fi** | Toggle, network list, connect | Aç/kapat, ağ listesi, bağlan |
| 🔵 **Bluetooth** | Toggle, device management | Aç/kapat, cihaz yönetimi |
| 🎵 **Now Playing** | MPD/MPRIS controls — prev, play/pause, next, album art | Medya kontrolü, albüm kapağı |
| 🔈 **Sound Output** | AirPlay / speaker selection | AirPlay/hoparlör seçimi |
| 🔗 **Sharing** | File sharing status | Dosya paylaşım durumu |
| 🔕 **Focus** | Silence notifications (DND) | Bildirimleri sessize al |
| 🌙 **Dark Mode** | Toggle dark theme | Koyu tema aç/kapat |
| 📷 **Screenshot** | Capture screen | Ekran görüntüsü al |
| 🖥️ **Display** | Brightness slider + detail panel | Parlaklık slider'ı ve detay paneli |
| 🔊 **Sound** | Volume slider, mute, output device | Ses seviyesi, mute, çıkış aygıtı |

---

## Appearance / Görünüm Özelleştirme

- **Auto colour matching** — Automatically matches the panel's accent colour (manual override available)  
  *Panel rengiyle otomatik eşleşme (isteğe bağlı: manuel renk seçimi)*
- **Card border radius** — Choose from `1×1`, `1×2`, `2×2`, `1×4` layouts  
  *Kart border radius seçenekleri*
- **Background blur** — Based on [Blur My Shell](https://github.com/aunetx/blur-my-shell) by Aurélien Hamy; ported to Cinnamon by Kevin Langman  
  *Arka plan bulanıklığı — Blur My Shell tabanlı, Cinnamon uyarlaması: Kevin Langman*

---

## Requirements / Gereksinimler

| Tool | Purpose / Kullanım |
|------|--------------------|
| `playerctl` | Media control / Medya kontrolü |
| `brightnessctl` | Brightness / Parlaklık |
| `pamixer` | Volume / Ses kontrolü |
| `gnome-screenshot` or `cinnamon-screenshot` | Screenshots / Ekran görüntüsü |
| `nmcli` | Wi-Fi management / Wi-Fi yönetimi |
| `bluetoothctl` | Bluetooth |

```bash
sudo apt install playerctl brightnessctl pamixer gnome-screenshot network-manager
```

---

## Installation / Kurulum

```bash
cp -r control-center@deverdi ~/.local/share/cinnamon/applets/
```

**EN:** Restart Cinnamon (`Alt+F2` → `r`), then go to **Panel Settings → Applets → Cinnamon Control Center**.  
**TR:** Cinnamon'u yeniden başlatın (`Alt+F2` → `r`), ardından **Panel Ayarları → Uygulamacıklar → Cinnamon Control Center**.

---

## License / Lisans

This project is licensed under the [GNU General Public License v3.0](LICENSE).  
*Bu proje GNU General Public License v3.0 ile lisanslanmıştır.*

The Gaussian blur effect is derived from [Blur My Shell](https://github.com/aunetx/blur-my-shell) (© Aurélien Hamy, GPL v2+).  
*Gaussian blur efekti Blur My Shell projesinden alınmıştır (© Aurélien Hamy, GPL v2+).*

---

<div align="center">

© 2026 deverdi

</div>
