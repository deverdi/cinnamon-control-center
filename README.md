# Cinnamon Control Center

Cinnamon paneli için modern bir kontrol merkezi applet'i — Wi-Fi, Bluetooth, ses, parlaklık, medya oynatıcı ve daha fazlasına hızlı erişim sağlar.

> **Durum:** Aktif geliştirme aşamasında, tam sürüm değildir. Eksikler ve hatalar içerebilir.

## Özellikler

| Kart | Açıklama |
|------|----------|
| **Wi-Fi** | Aç/kapat, ağ listesi, bağlan |
| **Bluetooth** | Aç/kapat, cihaz yönetimi |
| **Now Playing** | MPD/mpris medya kontrolü — önceki, oynat/duraklat, sonraki, albüm kapağı |
| **Ses Çıkışı** | AirPlay/hoparlör seçimi |
| **Sharing** | Dosya paylaşım durumu |
| **Focus** | Bildirimleri sessize al (dnd) |
| **Dark Mode** | Koyu tema aç/kapat |
| **Screenshot** | Ekran görüntüsü al |
| **Display** | Parlaklık slider'ı ve detay paneli |
| **Sound** | Ses seviyesi slider'ı, mute, çıkış aygıtı seçimi |

## Görünüm Özelleştirme

- Panel rengiyle otomatik eşleşme (isteğe bağlı: manuel renk seçimi)
- Kart border radius ayarları (1x1, 1x2, 2x2, 1x4)
- Arka plan bulanıklığı — [Blur My Shell](https://github.com/aunetx/blur-my-shell) (Aurélien Hamy) tabanlı, Cinnamon uyarlaması: Kevin Langman

## Gereksinimler

- Cinnamon 5.4+
- `playerctl` (medya kontrolü için)
- `brightnessctl` (parlaklık için)
- `pamixer` (ses kontrolü için)
- `gnome-screenshot` veya `cinnamon-screenshot` (ekran görüntüsü için)
- `nmcli` (Wi-Fi yönetimi için)
- `bluetoothctl` (Bluetooth için)

```bash
sudo apt install playerctl brightnessctl pamixer gnome-screenshot network-manager
```

## Kurulum

```bash
cp -r control-center@deverdi ~/.local/share/cinnamon/applets/
```

Ardından Cinnamon'u yeniden başlatın (Alt+F2 → `r`). Panel Ayarları → Uygulamacıklar → Cinnamon Control Center.

## Lisans

Bu proje [GNU General Public License v3.0](LICENSE) ile lisanslanmıştır.

Gaussian blur efekti [Blur My Shell](https://github.com/aunetx/blur-my-shell) projesinden alınmıştır (© Aurélien Hamy, GPL v2+).

---

© 2026 deverdi
