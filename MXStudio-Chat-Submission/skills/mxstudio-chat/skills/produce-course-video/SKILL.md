---
name: produce-course-video
description: 使用确认口播、分镜与音轨制作逐帧动画和中文字幕，在当前容器生成可下载 MP4。
---

# 动画、字幕与成片

用实际确认的口播、画幅和素材编写 `drafts/film.json` 与 `drafts/scene.py`。[清单样例](../../examples/cache-hit/film.json)和[逐帧画面样例](../../examples/cache-hit/scene.py)仅展示接口，课程成片请按本题重新设计。

- 清单含 `width`、`height`、`fps`、`scene` 和 `shots`。长宽用偶数。用户未指定时，竖屏可采用 720×960、24fps。
- 每镜写 `name`、`seconds` 和 `captions`。用整数帧规划镜头，再以帧数除以帧率得到时长。字幕条形如 `[0, 1.5, "收到请求"]`，每条起止秒数相对本镜，按顺序排列并避免重叠。使用音轨时，`audio` 填相对清单的路径，例如 `voice-v1/narration.wav`。
- `scene.py` 公开 `render(t, width, height, font)`。全片时间 `t` 以秒计，返回对应尺寸的 Pillow RGB 帧。`font(size, bold=False)` 提供中文字体。让同一秒的画面不受调用顺序影响。画面底部约 17% 留给字幕。
- 动画用主体的移动、关系变化或对照解释机制。留足时间观察变化。表达与画面共用清楚的标注和适用条件。需要角色时可参照样例用 `MXSTUDIO_ASSETS / 'xixi' / 'explaining.webp'` 加载透明角色图，安排在主体和字幕之外。

## 容器内渲染

在任务根目录先检查依赖，再试渲染到 `drafts/`。以下 `$PYTHON` 使用实际的 Python 解释器，例如 `python3`。已有服务器提供的 FFmpeg、ffprobe 或中文字体路径时，可分别用 `MXSTUDIO_FFMPEG`、`MXSTUDIO_FFPROBE`、`MXSTUDIO_FONT` 指定。缺少 Pillow 且当前 run 允许联网时，可在任务目录创建虚拟环境并在里面安装 Pillow。共享系统工具缺失时向平台管理员说明缺项。

```sh
"$PYTHON" "$SKILL/scripts/check_runtime.py"
"$PYTHON" "$SKILL/scripts/render.py" drafts/film.json drafts/render-v1.mp4
"${MXSTUDIO_FFMPEG:-ffmpeg}" -v error -xerror -i drafts/render-v1.mp4 -f null -
```

按[审片与交付](../review-and-deliver/SKILL.md)检查通过后用下列命令发布同一文件。若已有同名版本，选择新版本名。草稿文件经硬链接发布后与交付版共享内容，后续修订请用新的稿件和输出文件。

```sh
mkdir -p output
ln -T drafts/render-v1.mp4 output/video-v1.mp4
```

样片可用单独清单生成 `output/sample-v1.mp4`。返修时保留原版，将受影响文件和有关素材保存在新版本目录内，改完复查对应镜头及受影响的音画时间，再发布新编号 MP4。
