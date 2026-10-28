# 协作规则（两人团队）

## 分支

- `main` 始终保持可运行，随时能演示
- 所有改动走功能分支，合并后再删：`feat/a-home`、`feat/b-storage`、`fix/amount-validate`
- 分支名前缀：`feat/` 新功能，`fix/` 修缺陷，`docs/` 文档，`chore/` 杂项

## 提交

- 一次提交只做一件事，信息写清做了什么：
  - `feat: 首页四个数字卡片`
  - `fix: 金额输入 0 时未拦截`
  - `docs: 补接口约定表`
- 提交前必须：浏览器里点一遍、Console 无红色报错

## 合并

- 推分支后在 GitHub 开 Pull Request，标题写清模块，正文贴一张改动截图或一句自测说明
- 另一个人看一眼再合并（至少确认不冲突、不影响自己的模块）
- **不要两个人同时改同一个文件**；`index.html` 由 A 主改，`js/storage.js`、`js/expenses.js`、`js/budget.js` 由 B 主改

## 文件边界

| 文件 | 主改人 | 说明 |
| --- | --- | --- |
| `index.html` | A | 结构、视图容器、表单控件 |
| `css/style.css` | A | 全部样式 |
| `js/app.js` | A | 路由、渲染、事件绑定 |
| `js/storage.js` | B | 唯一直接读写 localStorage 的地方 |
| `js/expenses.js` | B | 记录校验与增删改查 |
| `js/budget.js` | B | 所有计算公式 |
| `docs/*` | B 主写 | A 提供测试记录与截图 |

## 接口变更

字段名、函数签名、返回值结构以 `docs/接口约定.md` 为准。要改就先在群里说一声，另一个人确认后再动，改完同步更新这份文档。
