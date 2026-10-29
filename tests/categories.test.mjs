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
const ok = (cond, label) => { if (!cond) fails.push(label); };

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

// 7. 月底估算：额外字段、一次性大额提示、超前预警
ok(summary.monthlyIncome === 1500 && summary.maxExpense === 85, "汇总里带生活费与本月最大单笔");

const f1 = Budget.calcForecast(summary);
ok(f1.ok && f1.projected === 112.24, "预计 105 元 / 29 天 × 31 天 = 112.24，实得 " + f1.projected);
ok(!f1.largeExpense, "85 元不算大额，不做额外提示");

const bigRecords = records.concat([{ id: "pc", amount: 3000, category: "猫", date: "2026-10-10", note: "电脑" }]);
const bigSummary = Budget.calcSummary(settings, bigRecords, today);
const f2 = Budget.calcForecast(bigSummary);
ok(f2.largeExpense === 3000, "3000 元被识别为大额支出");
ok(f2.projectedWithoutLarge === 112.24, "剔除大额后按其余 105 元推算，实得 " + f2.projectedWithoutLarge);

const day5 = new Date("2026-10-05T10:00:00");
const leanSettings = {
  monthlyIncome: 1000, unpaidFixedExpenses: 0, reserve: 0, alertThreshold: 80,
  categories: [{ name: "餐饮", limit: 0 }],
};
const leanSummary = Budget.calcSummary(leanSettings, [{ id: "x", amount: 400, category: "餐饮", date: "2026-10-02", note: "" }], day5);
const leanRisks = Budget.calcRisk(leanSummary, [], 80);
const forecastRisk = leanRisks.filter((r) => r.text.indexOf("月底预计花") !== -1)[0];
ok(!!forecastRisk && /月底预计花 2480\.00 元，超出生活费 1480\.00 元/.test(forecastRisk.text),
  "按速度会超支时给出超前预警，实得：" + (forecastRisk || {}).text);

const overLean = Budget.calcSummary(leanSettings, [{ id: "y", amount: 1200, category: "餐饮", date: "2026-10-02", note: "" }], day5);
const overLeanRisks = Budget.calcRisk(overLean, [], 80);
ok(!overLeanRisks.some((r) => r.text.indexOf("月底预计花") !== -1), "已经超支时不再叠加超前预警");

// 8. 删除仍有记录的分类：计数正确
ok(Expenses.countByCategory(records, "餐饮") === 1, "分类记录计数");
ok(Expenses.countByCategory(records, "旅游") === 0, "无记录分类计数为 0");

if (fails.length) {
  console.log("FAIL:\n- " + fails.join("\n- "));
  process.exit(1);
}
console.log("ALL PASS (" + 27 + " assertions)");
