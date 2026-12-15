# 温故 W 图标

- **修改图标**　用 Apple Icon Composer 打开 [AppIcon.icon](../../apps/ios/Wengu/AppIcon.icon)。在 `02 W` 调整字面，在 `01 W edge` 调整下沿和投影。改轮廓时同步修改两层 SVG，保留 9 px 的垂直错位。
- **用于 iOS**　Xcode 的 Wengu 目标直接编译这个文件，保存后重新构建即可。无需把 PNG 导入 Assets.xcassets。
- **用于桌面端**　将 iOS 浅色外观导出为 [Default.png](Exports/Default.png)（1024 × 1024，保留透明圆角）。首次使用时先运行 `corepack pnpm --filter @wengu/desktop exec playwright install chromium`。在仓库根目录运行 `corepack pnpm --filter @wengu/desktop icons`，随源文件一并提交 `apps/desktop/resources/` 下生成的 macOS、Windows 和 Linux 图标。脚本会为 macOS 添加留白和投影。可参考[桌面图标尺寸对比](Desktop.png)。
- **用于展示**　[Exports](Exports/) 中的 Default 和 Dark 是浅色、深色预览，Tinted 和 Clear 分别是着色、透明外观。只需要无底色的 W 时用 [Transparent.png](Exports/Transparent.png)。
- **更新预览**　修改源文件后在 Icon Composer 中按 iOS、1024 × 1024 重新导出各外观，并对照 [主屏幕尺寸示例](Comparison.png) 检查小尺寸下的轮廓。无底色字标需单独导出。
