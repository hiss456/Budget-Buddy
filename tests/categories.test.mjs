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

// 1. 默认分类来自 DEFAULT_CATEGORIES（推荐 11 类）
let s = Storage.loadSettings();
ok(Array.isArray(s.categories) && s.categories.length === 11, "默认 11 个分类");
ok(s.categories[0].name === "餐饮" && s.categories[0].limit === 550, "默认餐饮 550");
ok(s.categories[1].name === "零食饮品" && s.categories[1].limit === 150, "默认零食饮品 150");

// 2. 旧格式迁移：categoryLimits -> categories
ctx.localStorage.setItem(Storage.KEYS.settings, JSON.stringify({
  monthlyIncome: 2000, categoryLimits: { 餐饮: 500, 交通: 0 },
}));
s = Storage.loadSettings();
ok(s.monthlyIncome === 2000, "迁移保留生活费");
ok(s.categories.length === 4, "迁移补齐 餐饮/交通/其他/一次性，实得 " + s.categories.map(c => c.name));
ok(s.categories[2].name === "其他", "迁移后补上兜底分类");
ok(s.categories[0].limit === 500, "迁移保留预算");

// 3. sanitizeCategories 去重、去空、限长
const dirty = Storage.sanitizeCategories([
  { name: " 宠物 ", limit: 50 }, { name: "宠物", limit: 20 }, { name: "", limit: 9 },
  { name: "一二三四五六七八九十", limit: 1 }, { name: "其他", limit: 0 },
]);
ok(dirty.length === 4, "去重去空并补齐固定分类后 4 个，实得 " + dirty.length);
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
const leanForecastRisk = leanRisks.filter((r) => r.type === "forecast")[0];
ok(!!leanForecastRisk && /月底总支出约 2480\.00 元/.test(leanForecastRisk.text) && /超过月度生活费 1000\.00 元/.test(leanForecastRisk.text),
  "按速度会超支时给出超前预警，实得：" + (leanForecastRisk || {}).text);

const overLean = Budget.calcSummary(leanSettings, [{ id: "y", amount: 1200, category: "餐饮", date: "2026-10-02", note: "" }], day5);
const overLeanRisks = Budget.calcRisk(overLean, [], 80);
ok(!overLeanRisks.some((r) => r.type === "forecast"), "已经超支时不再叠加超前预警");

// 8. 删除仍有记录的分类：计数正确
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
  { id: "bus", amount: 6, category: "交通出行", date: "2026-10-28" },
  { id: "shop", amount: 89, category: "日用百货", date: "2026-10-29" },
];
const threeSummary = Budget.calcSummary(Storage.DEFAULT_SETTINGS, three, today);
const threeCats = Budget.calcCategory(Storage.DEFAULT_SETTINGS, three, today);
ok(threeSummary.totalSpent === 113 && threeSummary.remaining === 1387 && threeSummary.disposable === 1087,
  "三笔记录手算：支出113、剩余1387、可支配1087");
ok(threeCats[0].spent === 18 && threeCats[2].spent === 6 && threeCats[3].spent === 89,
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

// 10. 存储边界：旧版十类迁移后不丢分类；超限（15类）时保留固定分类
const oldFull = Storage.sanitizeCategories(Array.from({ length: 9 }, (_, i) => ({ name: "自定义" + i, limit: 10 })).concat([{ name: "其他", limit: 20 }]));
ok(oldFull.length === 11 && oldFull.some(c => c.name === "自定义8") && oldFull.some(c => c.name === "一次性"),
  "旧版十类迁移后不丢分类");
const full = Storage.sanitizeCategories(Array.from({ length: 16 }, (_, i) => ({ name: "自定义" + i, limit: 10 })));
ok(full.length === 15 && full.some(c => c.name === "其他") && full.some(c => c.name === "一次性"),
  "超限时保留两个固定分类且不超过上限 15");
ctx.localStorage.setItem(Storage.KEYS.settings, JSON.stringify({
  monthlyIncome: -50, unpaidFixedExpenses: null, reserve: -1, alertThreshold: 101,
  categories: [{ name: "购物", limit: -5 }],
}));
const repaired = Storage.loadSettings();
ok(repaired.monthlyIncome === 1500 && repaired.unpaidFixedExpenses === 200 &&
   repaired.reserve === 100 && repaired.alertThreshold === 80, "损坏的设置数字回退默认值");
ok(repaired.categories[0].limit === 0 && repaired.categories[1].name === "其他" && repaired.categories[2].name === "一次性", "损坏的分类预算被清洗且固定分类存在");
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

// 12. 一次性支出仍计入所有实际账目及分类图表，但只在预测里加一次
const forecastDay = new Date("2026-11-06T12:00:00");
const forecastSettings = {
  monthlyIncome: 1500, unpaidFixedExpenses: 200, reserve: 100, alertThreshold: 80,
  categories: Storage.DEFAULT_CATEGORIES,
};
const forecastRecords = [
  { id: "daily", amount: 300, category: "餐饮", date: "2026-11-04" },
  { id: "once", amount: 500, category: "一次性", date: "2026-11-05" },
  { id: "old-once", amount: 900, category: "一次性", date: "2026-10-30" },
];
const onceSummary = Budget.calcSummary(forecastSettings, forecastRecords, forecastDay);
const onceCats = Budget.calcCategory(forecastSettings, forecastRecords, forecastDay);
const onceForecast = Budget.calcForecast(onceSummary);
ok(onceSummary.totalSpent === 800 && onceSummary.remaining === 700 && onceSummary.disposable === 400,
  "一次性计入本月支出、预算剩余和可支配金额");
ok(onceSummary.regularSpent === 300 && onceSummary.oneTimeSpent === 500 && onceSummary.regularCount === 1,
  "月底估算仅提取本月的日常支出与一次性支出");
ok(onceCats.length === 11 && onceCats[10].name === "一次性" && onceCats[10].spent === 500 && onceCats[10].rate === null,
  "一次性仍出现在分类统计且无预算时不除零");
ok(onceForecast.ok && onceForecast.projected === 2000 && onceForecast.rest === 1200,
  "月底估算 = 300/6*30 + 500 = 2000，后续约花1200");
const forecastRisk = Budget.calcRisk(onceSummary, onceCats, forecastSettings.alertThreshold)
  .filter(item => item.type === "forecast");
ok(forecastRisk.length === 1 && /2000\.00/.test(forecastRisk[0].text) && /1500\.00/.test(forecastRisk[0].text),
  "预计超出生活费时给出有依据的提醒");
const exactSettings = { ...forecastSettings, monthlyIncome: 2000 };
const exactSummary = Budget.calcSummary(exactSettings, forecastRecords, forecastDay);
ok(!Budget.calcRisk(exactSummary, Budget.calcCategory(exactSettings, forecastRecords, forecastDay), 80)
  .some(item => item.type === "forecast"), "估算恰好等于生活费时不提醒");
const earlySummary = Budget.calcSummary(forecastSettings, forecastRecords, new Date("2026-11-02T12:00:00"));
ok(!Budget.calcForecast(earlySummary).ok && !Budget.calcRisk(earlySummary, onceCats, 80).some(item => item.type === "forecast"),
  "月初数据不足时不出现预测超额提醒");
const onlyOnce = Budget.calcSummary(forecastSettings, forecastRecords.filter(item => item.category === "一次性"), forecastDay);
ok(!Budget.calcForecast(onlyOnce).ok && Budget.calcCategory(forecastSettings, forecastRecords.filter(item => item.category === "一次性"), forecastDay)[10].spent === 500,
  "只有一次性记录时不误称已有日常平均，但分类统计照常展示");
Expenses.setCategories(Storage.loadSettings().categories.map(c => c.name));
const withOnce = Expenses.add([], { amount: 99, category: "一次性", date: "2026-11-05" }, forecastDay);
ok(withOnce.length === 1 && withOnce[0].category === "一次性", "一次性可从记账类别中选择");
const changedOnce = Expenses.update(withOnce, withOnce[0].id, { amount: 109, category: "一次性", date: "2026-11-05" }, forecastDay);
ok(Budget.calcSummary(forecastSettings, changedOnce, forecastDay).oneTimeSpent === 109,
  "编辑一次性金额后参与总支出且不加入日均");

// 13. 新增功能自测：偏好存储、冷启动判断、日均可用、逐日序列、环比对比、记账前影响预览
ctx.localStorage.clear();
ok(Storage.isFirstVisit() === true, "空存储时判定为首次冷启动");
ok(Storage.loadPrefs().theme === "light" && Storage.loadPrefs().fontSize === "normal" && Storage.loadPrefs().onboarded === false,
  "偏好默认值为浅色、标准字号、未引导");
ok(Storage.savePrefs({ theme: "dark", fontSize: "large", onboarded: true }) === true, "偏好保存成功");
const loadedPrefs = Storage.loadPrefs();
ok(loadedPrefs.theme === "dark" && loadedPrefs.fontSize === "large" && loadedPrefs.onboarded === true, "偏好读取正确");
ok(Storage.isFirstVisit() === false, "完成引导后不再判定为首次冷启动");

// 日均可用额度：10月29日，本月31天，含今天剩余3天，可支配 1087 -> 362.33/天
const dailyAllow = Budget.calcDailyAllowance(threeSummary, true);
ok(dailyAllow.daysLeft === 3 && dailyAllow.dailySafe === 362.33 && dailyAllow.isNegative === false,
  "当前月日均可用 = 1087 / 3 = 362.33，实得 " + dailyAllow.dailySafe);
const pastAllow = Budget.calcDailyAllowance(threeSummary, false);
ok(pastAllow.isCurrentMonth === false && pastAllow.dailySafe === 3.65,
  "历史月返回该月日均支出 113 / 31 = 3.65，实得 " + pastAllow.dailySafe);

// 逐日序列
const dailySeries = Budget.calcDailySeries(forecastRecords, 2026, 11);
ok(dailySeries.length === 30 && dailySeries[3].regular === 300 && dailySeries[4].oneTime === 500 && dailySeries[4].total === 500,
  "逐日序列正确区分日常支出与一次性支出");

// 环比对比：2026-11-06（前6天支出800）vs 2026-10（前6天支出200）-> +600 (+300%)
const momRecords = forecastRecords.concat([
  { id: "oct-early", amount: 200, category: "餐饮", date: "2026-10-03" },
]);
const momSame = Budget.calcMoM(forecastSettings, momRecords, 2026, 11, forecastDay);
ok(momSame.mode === "same-period" && momSame.hasPrev && momSame.curComparable === 800 &&
   momSame.prevComparable === 200 && momSame.diff === 600 && momSame.rate === 300,
  "当前月按上月同期对比：800 vs 200 (+300%)，实得 " + JSON.stringify(momSame));
const momPast = Budget.calcMoM(forecastSettings, momRecords, 2026, 10, forecastDay);
ok(momPast.mode === "full-month" && momPast.hasPrev === false && momPast.curTotal === 1100,
  "历史月对比上月全月，无上月数据时 hasPrev 为 false");

// 记账前即时影响预览
const simOk = Budget.simulateExpense(
  settings,
  records,
  { amount: 20, category: "餐饮", date: "2026-10-29" },
  null,
  today
);
ok(simOk.ok && simOk.catBeforeRate === 85 && simOk.catAfterRate === 105 && simOk.willTriggerOver === true &&
   simOk.afterDisposable === 1500 - 125 - 200 - 100,
  "记账前预览正确预测餐饮从85%升至105%并触发超支");
const simEdit = Budget.simulateExpense(
  settings,
  records,
  { amount: 50, category: "餐饮", date: "2026-10-05" },
  "a",
  today
);
ok(simEdit.ok && simEdit.catAfterRate === 50 && simEdit.willTriggerWarn === false && simEdit.willTriggerOver === false,
  "编辑记录时的预览替换原记录金额而不是重复叠加");

// 14. 亮点 1：自然语言一句话极速记账解析（适配 11 类细分分类 + 兼容旧分类）
const quickCats = Storage.DEFAULT_CATEGORIES.map(c => c.name);
const q1 = Expenses.parseQuickInput("昨天外卖 28.5", quickCats, today);
ok(q1.ok && q1.amount === 28.5 && q1.category === "餐饮" && q1.date === "2026-10-28" && q1.dateLabel === "昨天" && q1.note === "外卖",
  "解析“昨天外卖 28.5”：" + JSON.stringify(q1));
const q2 = Expenses.parseQuickInput("打车去高铁站 45元", quickCats, today);
ok(q2.ok && q2.amount === 45 && q2.category === "交通出行" && q2.date === "2026-10-29",
  "解析“打车去高铁站 45元”：" + JSON.stringify(q2));
const q3 = Expenses.parseQuickInput("买耳机 299 一次性", quickCats, today);
ok(q3.ok && q3.amount === 299 && q3.category === "一次性",
  "解析“买耳机 299 一次性”优先识别精确分类名：" + JSON.stringify(q3));
const q4 = Expenses.parseQuickInput("今天午饭花了十五块", quickCats, today);
ok(q4.ok && q4.amount === 15 && q4.category === "餐饮" && q4.date === "2026-10-29",
  "解析中文口语数字“十五块”：" + JSON.stringify(q4));
const q5 = Expenses.parseQuickInput("10月20号买教材 68", quickCats, today);
ok(q5.ok && q5.amount === 68 && q5.category === "学习办公" && q5.date === "2026-10-20",
  "解析“10月20号”且不把日期数字误当金额：" + JSON.stringify(q5));
ok(Expenses.parseQuickInput("昨天瑞幸 18", quickCats, today).category === "零食饮品", "瑞幸归入零食饮品");
ok(Expenses.parseQuickInput("看电影 45", quickCats, today).category === "娱乐社交", "看电影归入娱乐社交");
ok(Expenses.parseQuickInput("充话费 50", quickCats, today).category === "通讯订阅", "充话费归入通讯订阅");
ok(Expenses.parseQuickInput("买感冒药 28", quickCats, today).category === "医疗健康", "买感冒药归入医疗健康");
ok(Expenses.parseQuickInput("买纸巾 19.9", quickCats, today).category === "日用百货", "买纸巾归入日用百货");
ok(Expenses.parseQuickInput("给AI付费 140", quickCats, today).category === "学习办公", "给AI付费归入学习办公");
ok(Expenses.parseQuickInput("AI充值 50", quickCats, today).category === "学习办公", "AI充值优先归入学习办公而非娱乐社交");
ok(Expenses.parseQuickInput("ChatGPT 会员 140", quickCats, today).category === "学习办公", "ChatGPT 会员归入学习办公");
ok(Expenses.parseQuickInput("DeepSeek API 20", quickCats, today).category === "学习办公", "DeepSeek API 归入学习办公");
const qSubAi = Expenses.parseQuickInput("订阅AI花100元", quickCats, today);
ok(qSubAi.ok && qSubAi.amount === 100 && qSubAi.category === "学习办公" && qSubAi.note === "订阅AI",
  "“订阅AI花100元”正确剥离动词“花”，备注为“订阅AI”，实得：" + JSON.stringify(qSubAi));
const qFlower = Expenses.parseQuickInput("买鲜花 50元", quickCats, today);
ok(qFlower.ok && qFlower.amount === 50 && qFlower.note === "买鲜花",
  "“买鲜花 50元”保留名词“鲜花”不误删，实得：" + JSON.stringify(qFlower));
const qEmpty = Expenses.parseQuickInput("只写了备注没写钱", quickCats, today);
ok(!qEmpty.ok && qEmpty.amount === null, "无金额时返回 ok: false");

// 15. 亮点 2：买前冷静器 & 24 小时冷静清单存储
const cd = Budget.calcCoolDownImpact(Storage.DEFAULT_SETTINGS, three, 360, today);
ok(cd.ok && cd.beforeDisposable === 1087 && cd.afterDisposable === 727 && cd.milkTeas === 20 && cd.canteenMeals === 24 && cd.willOverDisposable === false,
  "买前冷静器换算 360元 = 20杯奶茶 / 24顿食堂餐：" + JSON.stringify(cd));
const cdOver = Budget.calcCoolDownImpact(Storage.DEFAULT_SETTINGS, three, 1200, today);
ok(cdOver.ok && cdOver.willOverDisposable === true && cdOver.riskLevel === "over" && cdOver.dailyAfter === 0,
  "超出可支配额度时标记 riskLevel=over 且日均可用归零");
ok(Storage.saveWishlist([{ id: "w1", name: "运动鞋", amount: 350, category: "购物", status: "cooling" }]) === true, "保存冷静清单成功");
ok(Storage.loadWishlist().length === 1 && Storage.loadWishlist()[0].name === "运动鞋", "读取冷静清单正确");

if (fails.length) {
  console.log("FAIL:\n- " + fails.join("\n- "));
  process.exit(1);
}
console.log("ALL PASS (" + assertions + " assertions)");
