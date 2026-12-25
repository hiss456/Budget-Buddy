/* ============================================================
 * expenses.js —— 消费记录模块（纯函数，不碰 DOM）
 * 负责人：成员 B
 * 所有函数都不修改传入的数组，而是返回新数组。
 * ============================================================ */
(function (global) {
  "use strict";

  var CATEGORIES = ["餐饮", "交通", "购物", "学习", "其他", "一次性"];
  var MAX_AMOUNT = 100000;
  var MAX_NAME_LENGTH = 8;
  var MAX_NOTE_LENGTH = 30;

  // 允许使用的分类名由 app.js 在每次读取设置后同步进来（分类可自定义）
  var allowedCategories = CATEGORIES.slice();

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /** 把任意输入整理成合法记录；不合法就抛出带中文原因的 Error */
  function normalize(input, today) {
    if (input.amount === null || input.amount === undefined || String(input.amount).trim() === "") {
      throw new Error("请输入金额");
    }
    var amount = Number(input.amount);
    if (!isFinite(amount)) throw new Error("金额必须是数字");
    if (amount <= 0) throw new Error("金额必须大于 0");
    if (amount > MAX_AMOUNT) throw new Error("金额超出合理范围（上限 " + MAX_AMOUNT + "）");
    // 浮点误差：18.99 * 100 = 1898.9999999999998，必须用容差判断
    if (Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) throw new Error("金额最多两位小数");

    var category = String(input.category == null ? "" : input.category).trim().slice(0, MAX_NAME_LENGTH);
    if (!category) throw new Error("请选择一个分类");
    if (allowedCategories.length && allowedCategories.indexOf(category) === -1) {
      throw new Error("请选择一个已有分类（" + allowedCategories.join(" / ") + "）");
    }

    var date = String(input.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("日期格式应为 YYYY-MM-DD");
    var d = new Date(date + "T00:00:00");
    if (isNaN(d.getTime())) throw new Error("日期不合法");
    // 回读年月日，拦住 2026-02-31 这类会被 Date 自动滚到下个月的日期
    if (d.getFullYear() !== Number(date.slice(0, 4)) ||
        d.getMonth() + 1 !== Number(date.slice(5, 7)) ||
        d.getDate() !== Number(date.slice(8, 10))) {
      throw new Error("这一天不存在，请检查日期");
    }
    var current = today || new Date();
    var currentDay = new Date(current.getFullYear(), current.getMonth(), current.getDate());
    if (d.getTime() > currentDay.getTime()) {
      throw new Error("日期不能是未来");
    }

    return {
      amount: Math.round(amount * 100) / 100,
      category: category,
      date: date,
            note: String(input.note || "").trim().slice(0, MAX_NOTE_LENGTH)
    };
  }

  var nextId = 0;
  function newId(list) {
    var id;
    do {
      id = "exp_" + Date.now() + "_" + (++nextId);
    } while (list.some(function (item) { return item.id === id; }));
    return id;
  }

  var Expenses = {
    CATEGORIES: CATEGORIES,
    MAX_AMOUNT: MAX_AMOUNT,

    /** 同步当前可用的分类名（分类可自定义，设置变动后必须调用） */
    setCategories: function (names) {
      var clean = (names || []).map(function (name) {
        return String(name == null ? "" : name).trim();
      }).filter(function (name) {
        return name.length > 0;
      });
      allowedCategories = clean;
    },

    /** 取当前可用的分类名（副本，防止外部改到内部状态） */
    categories: function () {
      return allowedCategories.slice();
    },

    /** 某分类下是否还有记录（任意月份都算），用于拦截“删除仍有记录的分类” */
    countByCategory: function (list, name) {
      return list.filter(function (item) { return item.category === name; }).length;
    },

    /** 分类改名：把历史记录里的旧名字一起改掉，返回新数组 */
    renameCategory: function (list, from, to) {
      return list.map(function (item) {
        if (item.category !== from) return item;
        return {
          id: item.id,
          amount: item.amount,
          category: to,
          date: item.date,
          note: item.note
        };
      });
    },

    /** 新增一条记录，返回新数组 */
    add: function (list, input, today) {
      var record = normalize(input, today);
      record.id = newId(list);
      return [record].concat(list);
    },

    /** 按 id 更新，返回新数组；id 不存在则抛错 */
    update: function (list, id, input, today) {
      var found = false;
      var next = list.map(function (item) {
        if (item.id !== id) return item;
        found = true;
        var record = normalize(input, today);
        record.id = id;
        return record;
      });
      if (!found) throw new Error("要修改的记录不存在");
      return next;
    },

    /** 按 id 删除，返回新数组 */
    remove: function (list, id) {
      return list.filter(function (item) {
        return item.id !== id;
      });
    },

    /** 只取某年某月的记录（month 从 1 开始） */
    filterByMonth: function (list, year, month) {
      var prefix = year + "-" + pad(month);
      return list.filter(function (item) {
        return item.date.slice(0, 7) === prefix;
      });
    },

    /** 某年某月按分类汇总：{ 餐饮: 123.5, ... }；没预算的旧分类也会出现在结果里 */
    summarize: function (list, year, month) {
      var result = {};
      allowedCategories.forEach(function (name) { result[name] = 0; });
      Expenses.filterByMonth(list, year, month).forEach(function (item) {
        if (result[item.category] === undefined) result[item.category] = 0;
        result[item.category] += item.amount;
      });
      return result;
    },

    /** 合计金额 */
    total: function (list) {
      return list.reduce(function (sum, item) { return sum + item.amount; }, 0);
    },

    /** 按日期倒序排列（首页和分析页展示用） */
    sortByDateDesc: function (list) {
      return list.slice().sort(function (a, b) {
        if (a.date === b.date) return String(b.id).localeCompare(String(a.id));
        return a.date < b.date ? 1 : -1;
      });
    }
  };

  global.Expenses = Expenses;
})(window);
