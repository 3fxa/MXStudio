# 控制台第三方来源

## Hermes Agent

顶栏使用 [Nous Research 的 Hermes Agent 站点图标](https://github.com/NousResearch/hermes-agent/blob/a428f5344f777ccafe389c79d5b09384abef1437/website/static/img/apple-touch-icon.png)。图像原件与 [MIT 许可](public/third-party/hermes-agent/LICENSE) 随工作台分发。

## Codex

顶栏的 Codex 图标来自 OpenAI macOS 应用内的 `icon-codex-light.png`，用于标记所连接的执行器。图标归 OpenAI 所有。[OpenAI 品牌指南](https://openai.com/brand/)

## Motion Showreel

`public/motion/editor/` 中的编辑器来自仓库固定的 [ConardLi/garden-skills@9578a34](https://github.com/ConardLi/garden-skills/tree/9578a34edf3c359da23d8a632b72790834961d11/skills/motion-showreel/assets/editor)。MIT许可原文见 [vendor/licenses/garden-skills-LICENSE](../vendor/licenses/garden-skills-LICENSE)。

`vendor/` 原件不变；本目录中的副本适配相对资源路径、同源接口、关键帧与播放时间通信、静态预览及无声音轨状态。后台直接使用vendor中的 `scripts/editor.mjs`。适配摘要见 `public/motion/editor/NOTICE.txt`。

## Noto Sans CJK

场景使用的 `public/motion/scene/xixi-sans.woff` 是 [Noto Sans CJK SC Regular](https://github.com/notofonts/noto-cjk) 字体的子集，用于离线中文预览。OFL许可随附于 [FONT-LICENSE.txt](public/motion/scene/FONT-LICENSE.txt)。字体子集仅包含示例场景需要的字形；正式稿件制作需按实际用字准备字体。

## npm依赖

ACP stdio 客户端使用官方 [Agent Client Protocol TypeScript SDK](https://github.com/agentclientprotocol/typescript-sdk)，版本固定于锁文件，Apache-2.0 许可随 npm 包分发。

Playwright、Tone.js 和用于打包 ZIP 的 [fflate](https://github.com/101arrowz/fflate) 按 `package-lock.json` 安装到控制台的 `node_modules/`。fflate 的 MIT 许可随 npm 包分发。

登录二维码使用 [node-qrcode](https://github.com/soldair/node-qrcode) 在本机生成，MIT 许可随 npm 包分发。B 站字幕接口的二进制字段参考 [字幕流程记录](https://github.com/ccBilly-aipm/bilibili-ai-subtitle/blob/main/docs/FLOW_CN.md)。

候选正文在本机浏览器使用 [Marked 16.4.2](https://github.com/markedjs/marked/tree/v16.4.2) 解析 Markdown，由 [DOMPurify 3.4.18](https://github.com/cure53/DOMPurify/tree/3.4.18) 净化。浏览器发行模块与对应的 [MIT](public/third-party/marked/LICENSE.md) 和 [Apache-2.0](public/third-party/dompurify/LICENSE) 许可随工作台一起分发。

现有网页原型的自有代码、代码动画与本次项目适配按项目MIT许可维护；这不替代上述第三方许可。
