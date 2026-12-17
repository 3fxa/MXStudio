# 控制台第三方来源

## Motion Showreel

`public/motion/editor/` 中的编辑器来自仓库固定的 [ConardLi/garden-skills@9578a34](https://github.com/ConardLi/garden-skills/tree/9578a34edf3c359da23d8a632b72790834961d11/skills/motion-showreel/assets/editor)。MIT许可原文见 [vendor/motion-showreel/LICENSE](../vendor/motion-showreel/LICENSE)。

安装包按 `vendor/sources.lock.json` 收录预览界面、编辑器服务与读取镜头和音轨所需的依赖。本目录中的编辑器副本适配相对资源路径、同源接口、播放时间通信、静态预览及无声音轨状态。适配摘要见 `public/motion/editor/NOTICE.txt`。

## Noto Sans CJK

静态演示使用的 `public/motion/scene/xixi-sans.woff` 是 [Noto Sans CJK SC Regular](https://github.com/notofonts/noto-cjk) 的示例字形子集。许可见 [FONT-LICENSE.txt](public/motion/scene/FONT-LICENSE.txt)。

## 思源黑体

连续场景使用 Adobe 思源黑体简体中文版 2.005 的完整 WOFF2 字体。npm 按锁文件安装 `@fontpkg/source-han-sans-sc-vf@2.5.2`，工作台从本机依赖复制字体到场景快照，按 600 字重绘制字幕。许可见 [CAPTIONS-FONT-LICENSE.txt](scripts/motion-scene/CAPTIONS-FONT-LICENSE.txt)。

## npm依赖

Playwright 和用于打包 ZIP 的 [fflate](https://github.com/101arrowz/fflate) 按 `package-lock.json` 安装到控制台的 `node_modules/`。fflate 的 MIT 许可随 npm 包分发。

登录二维码使用 [node-qrcode](https://github.com/soldair/node-qrcode) 在本机生成，MIT 许可随 npm 包分发。B 站字幕接口的二进制字段参考 [字幕流程记录](https://github.com/ccBilly-aipm/bilibili-ai-subtitle/blob/main/docs/FLOW_CN.md)。

B 站 HTTP 请求使用 [Undici](https://github.com/nodejs/undici)，MIT 许可随 npm 包分发。

附件流式上传使用 [Busboy](https://github.com/mscdex/busboy) 和 [StreamSearch](https://github.com/mscdex/streamsearch)，MIT 许可随 npm 包分发。

候选正文在本机浏览器使用 [Marked 16.4.2](https://github.com/markedjs/marked/tree/v16.4.2) 解析 Markdown，由 [DOMPurify 3.4.18](https://github.com/cure53/DOMPurify/tree/3.4.18) 净化。浏览器发行模块与对应的 [MIT](public/third-party/marked/LICENSE.md) 和 [Apache-2.0](public/third-party/dompurify/LICENSE) 许可随工作台一起分发。

现有网页原型的自有代码、代码动画与本次项目适配按项目MIT许可维护；这不替代上述第三方许可。
