# 曦曦角色表情

12 张透明 WebP 来自 MXStudio PR 37 的 `adccd52`，保留原版图像和同版仓库的 [MIT 许可](../../LICENSE)。[素材来源](https://gitlink.org.cn/p75298136/MXStudio/pulls/37)

在 `scene.py` 内使用 `Image.open(MXSTUDIO_ASSETS / "xixi" / "explaining.webp")` 加载并转为 RGBA。在当前镜头的主题对象、字幕和画幅边界确定后选择摆放位置。配合叙述按需切换表情，避免角色遮挡主体。参见[缓存动画样例](../../examples/cache-hit/scene.py)。
