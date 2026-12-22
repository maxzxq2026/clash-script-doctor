# 推广文案（待强哥审，仓库已公开，未发布）

## X 版
Clash Verge 扩展脚本最坑的不是不会写，是写完才发现：组名少个空格，内核直接 proxy not found；rules 整体一赋值，订阅几百条规则被吞。

做了个零依赖小工具 clash-script-doctor：离线 dry-run 你的 main(config)，提前查组名拼错（还会提示你是不是想写「🤖 AI栏」）、吞规则、删节点悬空引用、MATCH 位置、DNS 被整段替换。Node 18+，不联网。

仓库：https://github.com/maxzxq2026/clash-script-doctor

## 小红书版
标题：Clash扩展脚本写完总报错？我做了个离线体检工具

正文：用 Clash Verge Rev 扩展脚本的人都踩过：策略组名带 emoji 和空格，规则里少打一个空格，内核就拒绝加载；或者 rules 写成新数组，订阅规则全被吞了还不知道。

clash-script-doctor 做的事很小：本地离线跑一遍你的扩展脚本，查组名/节点引用对不对、规则有没有被吞、MATCH 在不在最后、DNS 有没有被整段换掉。零依赖，不联网，不改你的文件。也有 SKILL.md，可以让 AI 助手直接调用。

说明白：它不是内核模拟器，查的是常见坑，不能保证配置一定能加载。仓库链接见评论区：https://github.com/maxzxq2026/clash-script-doctor。
