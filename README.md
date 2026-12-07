# BMW 导航 HUD

[English](README.en.md)

给带原车抬头显示的 BMW iDrive 7 用的 CarPlay 导航工具。将下一步转向、距离、预计到达时间，以及可用的车道引导、服务区和临近路口地图排到自定义 HUD 画布上。

支持高德地图。可识别高德全屏导航和 CarPlay 分屏首页的车道条，以及全屏导航中的服务区卡片。车道条、服务区和路口地图的选区可用手机手动调整。

**车道和服务区的画面识别需要中控显示相应内容。切到 CarPlay 音乐等页面后，车机仍提供的结构化导航信息可继续更新。看不到画面时，可先检查地图 App 是否正在导航，以及对应选区在手机预览中是否可见。**

[GitHub 发行版](https://github.com/Uiisland/bmw-navigation-hud/releases/tag/catalog)

## 实拍

<img width="4032" height="3024" alt="微信图片_20261205153730_89_148" src="https://github.com/user-attachments/assets/eacbb310-9b09-4b36-85e0-d106c34b3d87" />
<img width="4032" height="3024" alt="微信图片_20261205153731_90_148" src="https://github.com/user-attachments/assets/e9ef8cfb-c557-49f0-9c35-3233f9d07646" />



<!-- 照片准备好后，可在此放入挡风玻璃 HUD 实拍、CarPlay 与 HUD 同屏对照、手机选区页面。 -->

## 功能

| 功能 | 显示方式 |
| --- | --- |
| 转向和行程 | 根据车机可用的 CarPlay 导航字段绘制转向、路名、距离、剩余时间和预计到达时间。缺失项留空。 |
| 车道引导 | 优先使用 CarPlay 提供的车道数据。本次导航收到有效车道数据后，停用画面识别，直到导航结束。高德画面识别支持全屏导航和 CarPlay 分屏首页。 |
| 服务区 | 从高德全屏导航画面中识别服务区卡片，只有识别成功时才显示。 |
| 路口地图 | 从 CarPlay 仪表地图视频取画面，符合条件时在转向前 150 米内显示。有连续距离数据时，转向后可保留约 50 米。 |
| 自动投屏 | 跟随 CarPlay 导航的开始与结束，也可从菜单手动启动。 |
| Sport 模式暂停 | 默认开启。开启时进入 Sport 系列驾驶模式会暂停自定义 HUD，退出后若导航仍有效则自动恢复。开关可在车机菜单中调整。 |
| 手机校准 | 扫码查看选区，手动调整车道条、服务区和路口地图的取帧范围及 HUD 显示大小。 |

## 安装与更新

适用于 **BMW iDrive 7（MGU）和原车挡风玻璃 HUD**。需要已安装 MGU Store，后台依赖 [`cluster-render` 0.4.1 或更新版](https://github.com/robertnisipeanu/idrive-apps/tree/main/native/cluster-render)。不同中控屏比例可在手机设置里手动校准选区。路口地图还需要可读取的 CarPlay 仪表地图画面，具体功能取决于车机固件和地图 App。

1. 在 MGU Store 打开「设置 → 添加来源」，输入 `Uiisland/bmw-navigation-hud`，选择 **Releases／发行版**。
2. 刷新来源，在 **Uiisland** 来源下安装或更新「BMW 导航 HUD」。应用与后台服务由商店按依赖关系安装。
3. 打开 CarPlay 开始导航。开启「随 CarPlay 导航自动投屏」时会自动启动，也可以在车机应用中选择「启动实时导航 HUD」，再返回 CarPlay。

### 安装修改版仪表盘地图

**使用 HUD 路口地图前，先安装并设置修改版「仪表盘地图」。** BMW 导航 HUD 从它提供的 CarPlay 仪表地图画面取图。转向文字、距离和预计到达时间仍从车机的导航数据读取。[修改版仪表盘地图发行版](https://github.com/Uiisland/idrive-apps-cn/releases/tag/catalog)

1. 在 MGU Store 添加 `Uiisland/idrive-apps-cn`，选择 **Releases／发行版**，安装 **Uiisland** 来源的「仪表盘地图」。商店会一起安装「地图仪表盘显示」服务。
2. 如果商店因已安装官方版而阻止安装，先卸载官方「地图仪表盘显示」服务。若旧版仪表盘地图应用依赖该服务，按商店提示先卸载旧应用。保留已有的部署工具和仪表盘渲染器。
3. 打开「仪表盘地图」，将「显示位置」设为「仪表盘」。进入「CarPlay」，如果显示「未应用补丁」，选择「应用补丁」并按提示重启。
4. 在同一菜单打开「隐藏仪表导航卡片（含车道引导）」，按提示重启。此开关针对支持它的 CarPlay 固件，用于避免路口地图把仪表画面里的提示卡片一起截进去。
5. 重新连接 CarPlay 并开始导航，先确认方向盘后的仪表能显示实时地图。然后打开 BMW 导航 HUD 的手机扫码设置页，选择「第二路路口地图」，确认预览有画面后再调整选区。

## 停车时校准

1. 在应用里选择「校准 HUD 显示范围」。用挡风玻璃上的白框调整位置、宽度和高度，为原厂车速等信息留出空间。调整即时保存。
2. 选择「手机扫码设置选区」，扫码打开设置页。保持手机能访问车机热点，再回到高德导航或 CarPlay 分屏首页，按手机预览调整选区。在手机上也可以单独调整各块内容投到 HUD 后的大小。
3. 没有路线时，选择「回放模拟导航布局」。约 30 秒内会显示文字、转向箭头、模拟车道条和路口地图，使用已保存的 HUD 大小和位置，方便停车时检查。回放结束后自动清屏。

车道和服务区的画面识别需要中控显示相应内容。切到 CarPlay 音乐等页面后，车机仍提供的结构化导航信息可继续更新。看不到画面时，可先检查地图 App 是否正在导航，以及对应选区在手机预览中是否可见。

## 本地构建

需要 Python 3 和 Pillow。在仓库根目录运行：

```sh
python -m pip install Pillow
python build.py
```

`dist/` 会生成应用包、后台工具包和 `catalog.json`。应用在车机上链接已有的 BMW OAP SDK。GitHub 发行版在 `catalog` 标签下发布，目录记录安装包的下载地址、大小和 SHA-256。[MGU Store 发布规范](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md)

## 使用许可与商用授权

**个人非商业使用免费，商用须另行取得书面授权。** 这项规则适用于项目可独立授权的自有部分。收费安装、付费技术服务、销售安装包或把软件捆绑到收费产品中，都属于需要另行授权的情形。第三方代码和字体继续适用各自许可。[许可全文](LICENSE.md) · [联系维护者](https://github.com/Uiisland)

## 致谢

- 车机安装和 HUD 输出依赖 [MGU Store](https://github.com/robertnisipeanu/mgu-store) 与 [idrive-apps 的 cluster-render](https://github.com/robertnisipeanu/idrive-apps/tree/main/native/cluster-render)。
- HUD 字形源自 [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc)，字体许可随安装包提供。[字体许可](tool/files/OFL-NotoSansSC.txt)

源码可查看。个人非商业使用免费，商用须单独授权。使用 Python 3 和 Pillow 13.0.0，执行 `python build.py`，输出位于 `dist/`。
