# 控制台输入输出设计

控制台规划按九步展示任务、口播、视频和修改意见，代码放 [console](../console/README.md)。

## 资料入口

| 内容 | 位置 |
| --- | --- |
| 任务、选题、计划、确认与发布结果 | GitLink Issue |
| 口播 | `narration/<视频ID>.md` |
| 视频 | `episodes/<视频ID>-v1.mp4` 或视频索引中的共享链接 |
| 素材与复用经验 | `resources/` |
| 制作工程 | 工具工作目录，入口记录在Issue |

## 对接所需信息

一次制作需要视频编号、任务链接、输入稿件与版本、所选工具、风格与画幅、工作目录和输出位置。执行结果返回视频与可编辑工程入口、实际检查和错误信息；修改意见附对应视频版本及时间点。

[Motion请求](examples/video-job/motion-request.json)与[SGLang请求](examples/video-job/sglang-request.json)保留为样片输入格式参考。正式视频的 `narration_path` 指向独立口播稿；`brief_path` 可指向工作目录内的制作说明。请求中的文件路径按仓库相对路径解释，外部工程的位置由执行时明确指定。

## 确认与交付

当前确认依据保存在Issue，控制台接入后引用同一记录。视频验收后更新 [视频索引](../episodes/README.md)，值得复用的内容放resources。完整步骤见 [制作流程](workflow.md)。

## 当前限制与注意事项

当前只有设计和JSON格式示例，没有API、CLI或自动生成器。输入输出按真实工具适配，不强制建立runs、project、outputs等项目目录。实现时核对路径、参数与输入版本；发布操作遵循具体授权，凭据不写入请求。参考页面的模拟制作不代表已接通。
