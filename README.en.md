# BMW Navigation HUD

[简体中文](README.md)

A CarPlay navigation tool for BMW iDrive 7 vehicles with a factory head-up display. It arranges upcoming turns, distances, arrival estimates, and available lane guidance, service areas, and junction maps on a customizable HUD layout.

**Supports Amap lane guidance in full-screen navigation and on the CarPlay Dashboard, and service-area cards in full-screen navigation. Use the phone settings to adjust the capture regions for lanes, service areas, and the junction map.**

[GitHub Releases](https://github.com/Uiisland/bmw-navigation-hud/releases/tag/catalog)

## Photos

In-car photos to come.

## Features

| Feature | How it works |
| --- | --- |
| Turn and trip guidance | Displays turn directions, road names, distances, remaining time, and estimated arrival time from the CarPlay data available on the head unit. Missing fields are left blank. |
| Lane guidance | Uses CarPlay lane data when available. Once valid lane data arrives, image recognition stays off for the rest of the route. Amap image recognition supports both full-screen navigation and the CarPlay Dashboard. |
| Service areas | Detects service-area cards in Amap’s full-screen navigation and shows them when recognized. |
| Junction map | Uses the CarPlay instrument-cluster map feed. It can appear within 150 m of a turn and stay visible for about 50 m after the turn when distance updates are available. |
| Automatic display | Starts and stops with CarPlay navigation. You can also start it manually from the app menu. |
| Pause in Sport mode | On by default. Pauses the custom HUD in Sport driving modes and resumes if navigation is still active when you leave Sport mode. The toggle is in the head-unit app menu. |
| Phone calibration | Scan a QR code to preview and adjust the capture regions and HUD sizes for lane guidance, service areas, and the junction map. |

## Install and update

Designed for **BMW iDrive 7 (MGU) with the factory windshield HUD**. Requires MGU Store and [`cluster-render` 0.4.1 or later](https://github.com/robertnisipeanu/idrive-apps/tree/main/native/cluster-render). Capture regions can be adjusted on your phone to fit different center displays. The junction map requires access to the CarPlay instrument-cluster map feed. Feature availability depends on the head-unit firmware and navigation app.

1. In MGU Store, open **Settings → Add source**, enter `Uiisland/bmw-navigation-hud`, and choose **Releases**.
2. Refresh the source and install or update **BMW 导航 HUD** (BMW Navigation HUD) from **Uiisland**. The store installs the app and background service according to their dependencies.
3. Start navigation in CarPlay. If automatic display is enabled, the HUD starts with the route. To start it manually, choose **启动实时导航 HUD** in the head-unit app, then return to CarPlay.

### Install the modified Maps on Cluster app

**Install and configure the modified Maps on Cluster app before using the HUD junction map.** BMW Navigation HUD takes the junction image from its CarPlay instrument-cluster map feed. Turn text, distance, and arrival time still come from the head unit’s navigation data. [Modified Maps on Cluster release](https://github.com/Uiisland/idrive-apps-cn/releases/tag/catalog)

1. In MGU Store, add `Uiisland/idrive-apps-cn` as a **Releases** source and install **仪表盘地图** (Maps on Cluster) from **Uiisland**. The store also installs its map display service.
2. If the official version blocks installation, uninstall the official map display service first. If the store says the old Maps on Cluster app depends on it, uninstall that app first. Keep the existing deploy tool and cluster renderer installed.
3. Open Maps on Cluster and set **显示位置** (Show on) to **仪表盘** (Cluster). Under **CarPlay**, if the status says **未应用补丁** (Not patched), choose **应用补丁** (Patch) and restart when prompted.
4. In the same menu, enable **隐藏仪表导航卡片（含车道引导）** (Hide instrument navigation card, including lane guidance) and restart when prompted. On supported CarPlay firmware, this keeps the card out of the captured junction image.
5. Reconnect CarPlay and start navigation. Confirm that the instrument cluster shows a live map. Then open the BMW Navigation HUD phone settings page, select **第二路路口地图** (Secondary junction map), and check that the preview shows a live image before adjusting the crop.

## Calibrate while parked

1. Choose **校准 HUD 显示范围**. Adjust the position, width, and height of the white outline on the windshield and leave room for factory items such as the speed readout. Changes are saved immediately.
2. Choose **手机扫码设置选区** and scan the QR code. Keep your phone connected to the head-unit hotspot and return to Amap navigation or the CarPlay Dashboard. Use the phone preview to adjust capture regions and HUD sizes.
3. Without an active route, choose **回放模拟导航布局** (Replay demo layout). For about 30 seconds, the HUD shows text, a turn arrow, sample lanes, and a junction map using your saved HUD positions and sizes. The display clears when the replay ends.

Lane and service-area recognition needs the corresponding content to be visible on the center display. Structured guidance can continue updating on other CarPlay pages when the head unit still provides it. If a capture is missing, check that the navigation app is guiding and that the content is visible in the phone preview.

## Build locally

Python 3 and Pillow are required. From the repository root, run the following commands.

```sh
python -m pip install Pillow
python build.py
```

The `dist/` directory contains the app package, background tool package, and `catalog.json`. The app is linked on the head unit against its existing BMW OAP SDK. GitHub releases use the `catalog` tag. The catalog records the download URL, file size, and SHA-256 for each package. [MGU Store publishing guide](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)

## Licensing and commercial use

**Personal non-commercial use is free. Commercial use requires separate written permission.** This policy applies to the project-owned material that can be licensed independently. Charging for installation or support, selling copies, and bundling the software with paid products require separate permission. Third-party code and fonts remain under their own licenses. [License terms](LICENSE.md) · [Contact the maintainer](https://github.com/Uiisland)

## Credits

- Head-unit installation and HUD rendering use [MGU Store](https://github.com/robertnisipeanu/mgu-store) and [cluster-render from idrive-apps](https://github.com/robertnisipeanu/idrive-apps/tree/main/native/cluster-render).
- The HUD uses glyphs from [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc). The font license is included with the software. [Font license](tool/files/OFL-NotoSansSC.txt)

Source available. Personal non-commercial use is free. Commercial use requires separate permission. Build with Python 3 and Pillow 13.0.0 using `python build.py`. Packages are written to `dist/`.
