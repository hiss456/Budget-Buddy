/* ============================================================
 * storage.js —— 本地存储层
 * 负责人：成员 B
 * 约定：全站只通过这里读写 localStorage，页面里不要直接调
 *      localStorage.getItem / setItem。
 * ============================================================ */
(function (global) {
  "use strict";

  var KEYS = {
    settings: "budgetBuddy.settings.v1",
    expenses: "budgetBuddy.expenses.v1",
    version: "budgetBuddy.schemaVersion",
    prefs: "budgetBuddy.prefs.v1",
    wishlist: "budgetBuddy.wishlist.v1"
  };

  var DEFAULT_PREFS = {
    theme: "light",
    fontSize: "normal",
    onboarded: false
  };

  // "其他" 与 "一次性" 为固定分类；一次性支出只在预测时不参与日均放大。
  var DEFAULT_CATEGORIES = [
    { name: "餐饮", limit: 550 },
    { name: "零食饮品", limit: 150 },
    { name: "交通出行", limit: 80 },
    { name: "日用百货", limit: 120 },
    { name: "服饰美妆", limit: 150 },
    { name: "学习办公", limit: 120 },
    { name: "娱乐社交", limit: 150 },
    { name: "通讯订阅", limit: 80 },
    { name: "医疗健康", limit: 50 },
    { name: "其他", limit: 50 },
    { name: "一次性", limit: 0 }
  ];

  var FALLBACK_CATEGORY = "其他";
  var ONE_TIME_CATEGORY = "一次性";
  // 推荐默认 11 类，上限 15 类以便用户继续扩展自定义分类。
  var MAX_CATEGORIES = 15;
  var MAX_NAME_LENGTH = 8;

  var DEFAULT_SETTINGS = {
    monthlyIncome: 1500,
    unpaidFixedExpenses: 200,
    reserve: 100,
    alertThreshold: 80,
    categories: DEFAULT_CATEGORIES
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function read(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (raw === null) return fallback;
      var value = JSON.parse(raw);
      return value === null || value === undefined ? fallback : value;
    } catch (err) {
      // 存储被清空、被写坏、隐私模式下不可用时，一律降级为空状态而不是抛错
      console.warn("[storage] 读取失败，已使用默认值:", key, err);
      return fallback;
    }
  }

  function write(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.warn("[storage] 写入失败:", key, err);
      return false;
    }
  }

  /**
   * 把存下来的分类整理成干净数组：
   * - 新格式 categories: [{ name, limit }]
   * - 旧格式 categoryLimits: { 餐饮: 700 }（第一版数据，自动迁移）
   * 名字去空白、去重、限长；数量上限 MAX_CATEGORIES；"其他" 与 "一次性" 始终保留。
   */
  function sanitizeCategories(list, legacyLimits) {
    var result = [];
    var seen = {};

    function push(name, limit) {
      var clean = String(name == null ? "" : name).trim().slice(0, MAX_NAME_LENGTH);
      if (!clean || seen[clean]) return;
      seen[clean] = true;
      result.push({ name: clean, limit: typeof limit === "number" && isFinite(limit) && limit >= 0 ? limit : 0 });
    }

    if (Array.isArray(list)) {
      list.forEach(function (item) {
        if (item && typeof item === "object") push(item.name, item.limit);
      });
    } else if (legacyLimits && typeof legacyLimits === "object") {
      Object.keys(legacyLimits).forEach(function (name) {
        push(name, legacyLimits[name]);
      });
    }

    if (result.length === 0) {
      return clone(DEFAULT_CATEGORIES);
    }
    [FALLBACK_CATEGORY, ONE_TIME_CATEGORY].forEach(function (required) {
      if (seen[required]) return;
      while (result.length >= MAX_CATEGORIES) {
        var lastCustom = -1;
        for (var i = result.length - 1; i >= 0; i--) {
          if (result[i].name !== FALLBACK_CATEGORY && result[i].name !== ONE_TIME_CATEGORY) {
            lastCustom = i;
            break;
          }
        }
        if (lastCustom < 0) break;
        result.splice(lastCustom, 1);
      }
      result.push({ name: required, limit: 0 });
      seen[required] = true;
    });
    return result.slice(0, MAX_CATEGORIES);
  }

  var Storage = {
    KEYS: KEYS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES,
    DEFAULT_PREFS: DEFAULT_PREFS,
    FALLBACK_CATEGORY: FALLBACK_CATEGORY,
    ONE_TIME_CATEGORY: ONE_TIME_CATEGORY,
    MAX_CATEGORIES: MAX_CATEGORIES,
    MAX_NAME_LENGTH: MAX_NAME_LENGTH,
    sanitizeCategories: sanitizeCategories,

    /** 读取界面偏好（深色模式、大字号、冷启动引导状态） */
    loadPrefs: function () {
      var saved = read(KEYS.prefs, null);
      var out = clone(DEFAULT_PREFS);
      if (!saved || typeof saved !== "object") return out;
      if (saved.theme === "dark" || saved.theme === "light") out.theme = saved.theme;
      if (saved.fontSize === "large" || saved.fontSize === "normal") out.fontSize = saved.fontSize;
      if (typeof saved.onboarded === "boolean") out.onboarded = saved.onboarded;
      return out;
    },

    /** 保存界面偏好 */
    savePrefs: function (prefs) {
      var clean = {
        theme: prefs && prefs.theme === "dark" ? "dark" : "light",
        fontSize: prefs && prefs.fontSize === "large" ? "large" : "normal",
        onboarded: !!(prefs && prefs.onboarded)
      };
      return write(KEYS.prefs, clean);
    },

    /** 是否首次冷启动（未完成引导且本地尚无已保存配置/记录） */
    isFirstVisit: function () {
      var prefs = Storage.loadPrefs();
      if (prefs.onboarded) return false;
      try {
        var hasSettings = global.localStorage.getItem(KEYS.settings) !== null;
        var hasExpenses = global.localStorage.getItem(KEYS.expenses) !== null;
        return !hasSettings && !hasExpenses;
      } catch (err) {
        return false;
      }
    },

    /** 读取预算配置；字段缺失时用默认值补齐，避免旧数据把页面搞崩 */
    loadSettings: function () {
      var saved = read(KEYS.settings, null);
      if (!saved || typeof saved !== "object") return clone(DEFAULT_SETTINGS);

      var cfg = clone(DEFAULT_SETTINGS);
      if (typeof saved.monthlyIncome === "number" && isFinite(saved.monthlyIncome) && saved.monthlyIncome >= 0) cfg.monthlyIncome = saved.monthlyIncome;
      if (typeof saved.unpaidFixedExpenses === "number" && isFinite(saved.unpaidFixedExpenses) && saved.unpaidFixedExpenses >= 0) cfg.unpaidFixedExpenses = saved.unpaidFixedExpenses;
      if (typeof saved.reserve === "number" && isFinite(saved.reserve) && saved.reserve >= 0) cfg.reserve = saved.reserve;
      if (typeof saved.alertThreshold === "number" && isFinite(saved.alertThreshold) && saved.alertThreshold >= 1 && saved.alertThreshold <= 100) cfg.alertThreshold = saved.alertThreshold;
      cfg.categories = sanitizeCategories(saved.categories, saved.categoryLimits);
      return cfg;
    },

    /** 保存预算配置，返回 true 表示写进 localStorage 成功 */
    saveSettings: function (cfg) {
      return write(KEYS.settings, cfg);
    },

    /** 读取消费记录数组；读不到或数据坏了都返回空数组 */
    loadExpenses: function () {
      var list = read(KEYS.expenses, []);
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        if (!item || typeof item.id !== "string" || !item.id ||
            typeof item.amount !== "number" || !isFinite(item.amount) ||
            item.amount <= 0 || item.amount > 100000 ||
            typeof item.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) return false;
        var date = new Date(item.date + "T00:00:00");
        return !isNaN(date.getTime()) && date.getFullYear() === Number(item.date.slice(0, 4)) &&
          date.getMonth() + 1 === Number(item.date.slice(5, 7)) && date.getDate() === Number(item.date.slice(8, 10));
      });
    },

    saveExpenses: function (list) {
      return write(KEYS.expenses, list);
    },

    /** 读取 24 小时冷静清单（买前冷静器） */
    loadWishlist: function () {
      var list = read(KEYS.wishlist, []);
      if (!Array.isArray(list)) return [];
      return list.filter(function (item) {
        return item && typeof item.id === "string" && item.id &&
          typeof item.amount === "number" && isFinite(item.amount) &&
          item.amount > 0 && item.amount <= 100000;
      });
    },

    /** 保存 24 小时冷静清单 */
    saveWishlist: function (list) {
      return write(KEYS.wishlist, Array.isArray(list) ? list : []);
    },

    /** 重置成一份可以直接演示的数据（录屏前用） */
    reset: function () {
      var today = new Date();
      var stamp = today.getFullYear() + "-" + pad(today.getMonth() + 1);
      function recentDate(daysAgo) {
        return stamp + "-" + pad(Math.max(1, today.getDate() - daysAgo));
      }
      var demo = [
        { id: "exp_demo_1", amount: 18, category: "餐饮", date: recentDate(3), note: "食堂" },
        { id: "exp_demo_2", amount: 6, category: "交通出行", date: recentDate(2), note: "地铁" },
        { id: "exp_demo_3", amount: 89, category: "日用百货", date: recentDate(1), note: "日用品" },
        { id: "exp_demo_4", amount: 22, category: "零食饮品", date: recentDate(0), note: "瑞幸奶茶" }
      ];
      var settingsSaved = write(KEYS.settings, clone(DEFAULT_SETTINGS));
      var expensesSaved = write(KEYS.expenses, demo);
      var versionSaved = write(KEYS.version, 1);
      return settingsSaved && expensesSaved && versionSaved;
    }
  };

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  global.Storage = Storage;
})(window);
