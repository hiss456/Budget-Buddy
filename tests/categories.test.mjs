// 分类功能自测：把 storage / expenses / budget 三个纯逻辑模块放进 node 的 vm 里跑。
// 用法（在仓库根目录执行）：node tests/categories.test.mjs
// 结果全通过时退出码为 0；有失败会打印失败项并返回非 0。
import fs from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ctx = { console };
ctx.window = ctx;
ctx.localStorage = (() => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
})();
vm.createContext(ctx);

for (const f of ["js/storage.js", "js/expenses.js", "js/budget.js"]) {
  const abs = fileURLToPath(new URL("../" + f, import.meta.url));
  vm.runInContext(fs.readFileSync(abs, "utf8"), ctx, { filename: f });
}

const { Storage, Expenses, Budget } = ctx;
const fails = [];
let assertions = 0;
const ok = (cond, label) => { assertions++; if (!cond) fails.push(label); };

// 1. 默认分类来自 DEFAULT_CATEGORIES
let s = Storage.loadSettings();
ok(Array.isArray(s.categories) && s.categories.length === 5, "默认 5 个分类");
ok(s.categories[0].name === "餐饮" && s.categories[0].limit === 700, "默认餐饮 700");

// 2. 旧格式迁移：categoryLimits -> categories
ctx.localStorage.setItem(Storage.KEYS.settings, JSON.stringify({
  monthlyIncome: 2000, categoryLimits: { 餐饮: 500, 交通: 0 },
}));
s = Storage.loadSettings();
ok(s.monthlyIncome === 2000, "迁移保留生活费");
ok(s.categories.length === 3, "迁移出 餐饮/交通/其他 共 3 个，实得 " + s.categories.map(c => c.name));
ok(s.categories[2].name === "其他", "迁移后补上兜底分类");
ok(s.categories[0].limit === 500, "迁移保留预算");

// 3. sanitizeCategories 去重、去空、限长
const dirty = Storage.sanitizeCategories([
  { name: " 宠物 ", limit: 50 }, { name: "宠物", limit: 20 }, { name: "", limit: 9 },
  { name: "一二三四五六七八九十", limit: 1 }, { name: "其他", limit: 0 },
]);
ok(dirty.length === 3, "去重去空后 3 个，实得 " + dirty.length);
ok(dirty[0].name === "宠物" && dirty[0].limit === 50, "保留第一个同名项");
ok(dirty[1].name === "一二三四五六七八", "名字截断到 8 字");

// 4. 自定义分类能被记账使用
Expenses.setCategories(["餐饮", "宠物", "其他"]);
const today = new Date("2026-10-29T10:00:00");
let list = Expenses.add([], { amount: 18.99, category: "宠物", date: "2026-10-28", note: "猫粮" }, today);
ok(list.length === 1, "新增成功");
ok(list[0].amount === 18.99, "18.99 不被浮点误判");
let threw = 0;
try { Expenses.add([], { amount: 10, category: "旅游", date: "2026-10-28" }, today); } catch (e) { threw++; }
ok(threw === 1, "未知分类被拒");

threw = 0;
try { Expenses.add([], { amount: 10, category: "餐饮", date: "2026-02-31" }, today); } catch (e) { threw++; }
ok(threw === 1, "2026-02-31 被拒");

// 5. 改名同步历史记录
let renamed = Expenses.renameCategory(list, "宠物", "猫");
ok(renamed[0].category === "猫", "改名生效");
ok(list[0].category === "宠物", "原数组不被修改（纯函数）");

// 6. 分类统计与风险文案
const settings = {
  monthlyIncome: 1500, unpaidFixedExpenses: 200, reserve: 100, alertThreshold: 80,
  categories: [{ name: "餐饮", limit: 100 }, { name: "猫", limit: 0 }, { name: "其他", limit: 0 }],
};
const records = [
  { id: "a", amount: 85, category: "餐饮", date: "2026-10-05", note: "" },
  { id: "b", amount: 20, category: "猫", date: "2026-10-06", note: "" },
];
const cats = Budget.calcCategory(settings, records, today);
ok(cats.length === 3, "三个分类都出现在统计里");
ok(cats[0].rate === 85 && cats[0].status === "warn", "餐饮 85% 触发提醒");
ok(cats[1].rate === null, "没预算的分类 rate 为 null");

const summary = Budget.calcSummary(settings, records, today);
const risks = Budget.calcRisk(summary, cats, settings.alertThreshold);
ok(risks.length === 1 && /餐饮预算已使用 85%/.test(risks[0].text), "只有分类提醒，没有超支");
ok(summary.remaining === 1500 - 105, "预算剩余 = 生活费 - 支出");

// 超支时的文案：生活费必须还原成 1500，而不是 totalSpent - remaining = 3210
const overRecords = records.concat([{ id: "c", amount: 1500, category: "其他", date: "2026-10-07", note: "" }]);
const overSummary = Budget.calcSummary(settings, overRecords, today);
const overCats = Budget.calcCategory(settings, overRecords, today);
const overRisks = Budget.calcRisk(overSummary, overCats, settings.alertThreshold);
const overRisk = overRisks.filter((r) => r.level === "over" && r.text.indexOf("已超支") !== -1)[0];
ok(overSummary.remaining < 0, "超支场景成立");
ok(overRisk && /生活费 1500\.00/.test(overRisk.text), "超支文案里的生活费是 1500.00，实得：" + (overRisk || {}).text);

// 7. 删除仍有记录的分类：计数正确
ok(Expenses.countByCategory(records, "餐饮") === 1, "分类记录计数");
ok(Expenses.countByCategory(records, "旅游") === 0, "无记录分类计数为 0");

// 8. P0 闭环：新增、编辑、删除、持久化、三笔样例的手算核对
Expenses.setCategories(["餐饮", "交通", "购物", "其他"]);
const first = Expenses.add([], { amount: 25.5, category: "餐饮", date: "2026-10-28" }, today);
const edited = Expenses.update(first, first[0].id, { amount: 30, category: "餐饮", date: "2026-10-28" }, today);
ok(edited.length === 1 && edited[0].amount === 30 && edited[0].id === first[0].id, "编辑只更新原记录");
ok(first[0].amount === 25.5, "编辑不修改原数组");
ok(Expenses.remove(edited, first[0].id).length === 0, "删除后记录列表为空");
ok(Storage.saveExpenses(edited) && Storage.loadExpenses()[0].amount === 30, "持久化后重新读取仍为编辑后的金额");
const three = [
  { id: "meal", amount: 18, category: "餐饮", date: "2026-10-27" },
  { id: "bus", amount: 6, category: "交通", date: "2026-10-28" },
  { id: "shop", amount: 89, category: "购物", date: "2026-10-29" },
];
const threeSummary = Budget.calcSummary(Storage.DEFAULT_SETTINGS, three, today);
const threeCats = Budget.calcCategory(Storage.DEFAULT_SETTINGS, three, today);
ok(threeSummary.totalSpent === 113 && threeSummary.remaining === 1387 && threeSummary.disposable === 1087,
  "三笔记录手算：支出113、剩余1387、可支配1087");
ok(threeCats[0].spent === 18 && threeCats[1].spent === 6 && threeCats[2].spent === 89,
  "三笔不同分类的金额分别归属正确");
ok(Budget.calcForecast(threeSummary).projected === 120.79, "按10月29日估算月底支出120.79");

// 9. P0 金额、日期和 ID 的边界
for (const amount of ["", "  ", "abc", 0, -1, 100001]) {
  let error = "";
  try { Expenses.add([], { amount, category: "餐饮", date: "2026-10-28" }, today); }
  catch (err) { error = err.message; }
  ok(Boolean(error), "不合法金额被拦截：" + JSON.stringify(amount));
}
let futureError = "";
try { Expenses.add([], { amount: 1, category: "餐饮", date: "2026-10-30" }, today); }
catch (err) { futureError = err.message; }
ok(futureError === "日期不能是未来", "隔日日期不能在当天上午混入记录");
let unique = [];
for (let i = 0; i < 80; i++) {
  unique = Expenses.add(unique, { amount: 1, category: "餐饮", date: "2026-10-28" }, today);
}
ok(new Set(unique.map(item => item.id)).size === unique.length, "同一时段连续记账 ID 不重复");

// 10. 存储边界：即使分类达到上限，仍保留“其他”兜底分类
const full = Storage.sanitizeCategories(Array.from({ length: 10 }, (_, i) => ({ name: "自定义" + i, limit: 10 })));
ok(full.length === 10 && full[9].name === "其他", "十个自定义分类时保留兜底分类");
ctx.localStorage.setItem(Storage.KEYS.settings, JSON.stringify({
  monthlyIncome: -50, unpaidFixedExpenses: null, reserve: -1, alertThreshold: 101,
  categories: [{ name: "购物", limit: -5 }],
}));
const repaired = Storage.loadSettings();
ok(repaired.monthlyIncome === 1500 && repaired.unpaidFixedExpenses === 200 &&
   repaired.reserve === 100 && repaired.alertThreshold === 80, "损坏的设置数字回退默认值");
ok(repaired.categories[0].limit === 0 && repaired.categories[1].name === "其他", "损坏的分类预算被清洗");
ctx.localStorage.setItem(Storage.KEYS.expenses, JSON.stringify([
  { id: "valid", amount: 25.5, category: "餐饮", date: "2026-10-28" },
  { id: "invalid-date", amount: 10, category: "餐饮", date: "2026-02-31" },
  { id: "invalid-amount", amount: -4, category: "餐饮", date: "2026-10-28" },
  { amount: 10, category: "餐饮", date: "2026-10-28" },
]));
ok(Storage.loadExpenses().length === 1, "损坏的本地记录不参与统计");
ok(Storage.reset() === true, "重置演示数据报告写入成功");
const demo = Storage.loadExpenses();
const now = new Date();
const todayKey = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
ok(demo.length === 4 && demo.every(item => item.date.slice(0, 7) === todayKey.slice(0, 7) && item.date <= todayKey),
  "演示记录均在本月且不晚于今天");

// 11. 预测和跨月汇总
const invalidForecast = Budget.calcForecast({ count: 1, totalSpent: 25, daysElapsed: 32, daysInMonth: 30 });
ok(!invalidForecast.ok && /异常/.test(invalidForecast.reason), "异常天数不生成预测");
const noForecast = Budget.calcForecast({ count: 0, totalSpent: 0, daysElapsed: 6, daysInMonth: 30 });
ok(!noForecast.ok, "无消费时不生成预测");
const previousMonth = Budget.calcSummary(settings, [{ id: "prior", amount: 99, category: "餐饮", date: "2026-09-30" }], today);
ok(previousMonth.totalSpent === 0 && previousMonth.disposable === 1200, "跨月记录不进入本月金额");

if (fails.length) {
  console.log("FAIL:\n- " + fails.join("\n- "));
  process.exit(1);
}
console.log("ALL PASS (" + assertions + " assertions)");
