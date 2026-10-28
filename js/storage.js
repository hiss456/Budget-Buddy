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
    version: "budgetBuddy.schemaVersion"
  };

  var DEFAULT_SETTINGS = {
    monthlyIncome: 1500,
    unpaidFixedExpenses: 200,
    reserve: 100,
    alertThreshold: 80,
    categoryLimits: {
      "餐饮": 700,
      "交通": 100,
      "购物": 300,
      "学习": 200,
      "其他": 200
    }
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

  var Storage = {
    KEYS: KEYS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    /** 读取预算配置；字段缺失时用默认值补齐，避免旧数据把页面搞崩 */
    loadSettings: function () {
      var saved = read(KEYS.settings, null);
      if (!saved || typeof saved !== "object") return clone(DEFAULT_SETTINGS);

      var cfg = clone(DEFAULT_SETTINGS);
      if (typeof saved.monthlyIncome === "number") cfg.monthlyIncome = saved.monthlyIncome;
      if (typeof saved.unpaidFixedExpenses === "number") cfg.unpaidFixedExpenses = saved.unpaidFixedExpenses;
      if (typeof saved.reserve === "number") cfg.reserve = saved.reserve;
      if (typeof saved.alertThreshold === "number") cfg.alertThreshold = saved.alertThreshold;
      if (saved.categoryLimits && typeof saved.categoryLimits === "object") {
        Object.keys(cfg.categoryLimits).forEach(function (name) {
          var limit = saved.categoryLimits[name];
          if (typeof limit === "number") cfg.categoryLimits[name] = limit;
        });
      }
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
        return item && typeof item.amount === "number" && typeof item.date === "string";
      });
    },

    saveExpenses: function (list) {
      return write(KEYS.expenses, list);
    },

    /** 重置成一份可以直接演示的数据（录屏前用） */
    reset: function () {
      var today = new Date();
      var stamp = today.getFullYear() + "-" + pad(today.getMonth() + 1);
      var demo = [
        { id: "exp_demo_1", amount: 18, category: "餐饮", date: stamp + "-03", note: "食堂" },
        { id: "exp_demo_2", amount: 6, category: "交通", date: stamp + "-05", note: "地铁" },
        { id: "exp_demo_3", amount: 89, category: "购物", date: stamp + "-08", note: "日用品" },
        { id: "exp_demo_4", amount: 35, category: "餐饮", date: stamp + "-11", note: "外卖" }
      ];
      write(KEYS.settings, clone(DEFAULT_SETTINGS));
      write(KEYS.expenses, demo);
      write(KEYS.version, 1);
      return true;
    }
  };

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  global.Storage = Storage;
})(window);
