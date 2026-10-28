/* ============================================================
 * app.js —— 路由、视图渲染、事件绑定
 * 负责人：成员 A
 * 约定：只调用 Storage / Expenses / Budget 的公开函数，
 *      不在这里重写计算公式，也不直接碰 localStorage。
 * ============================================================ */
(function (global) {
  "use strict";

  var state = {
    settings: null,
    expenses: [],
    editingId: null
  };

  var VIEWS = ["home", "record", "analysis", "settings"];

  function $(id) {
    return document.getElementById(id);
  }

  function money(n) {
    var fixed = Math.abs(n).toFixed(2);
    var parts = fixed.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (n < 0 ? "-¥" : "¥") + parts.join(".");
  }

  function todayISO() {
    var d = new Date();
    var m = d.getMonth() + 1;
    return d.getFullYear() + "-" + (m < 10 ? "0" + m : m) + "-" + (d.getDate() < 10 ? "0" + d.getDate() : d.getDate());
  }

  var toastTimer = null;
  function toast(message, ok) {
    var el = $("toast");
    el.textContent = message;
    el.classList.toggle("ok", !!ok);
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 1800);
  }

  function reload() {
    state.settings = global.Storage.loadSettings();
    state.expenses = global.Storage.loadExpenses();
  }

  /* ---------------- 渲染：首页 ---------------- */
  function renderHome() {
    var summary = global.Budget.calcSummary(state.settings, state.expenses);
    var categories = global.Budget.calcCategory(state.settings, state.expenses);
    var risks = global.Budget.calcRisk(summary, categories, state.settings.alertThreshold);

    $("home-month").textContent = summary.monthLabel + " · 共 " + summary.count + " 笔";
    $("stat-income").textContent = money(state.settings.monthlyIncome);
    $("stat-spent").textContent = money(summary.totalSpent);
    $("stat-remaining").textContent = money(summary.remaining);
    $("stat-disposable").textContent = money(summary.disposable);

    var list = $("category-list");
    list.innerHTML = "";
    categories.forEach(function (cat) {
      var percent = cat.rate === null ? 0 : Math.min(cat.rate, 100);
      var li = document.createElement("li");
      li.className = "progress-item";
      li.innerHTML =
        '<div class="progress-head"><span>' + cat.name + '</span>' +
        '<span class="amount">' + (cat.limit > 0
          ? money(cat.spent) + " / " + money(cat.limit) + "（" + cat.rate + "%）"
          : "未设置预算") + "</span></div>" +
        '<div class="bar"><i class="' + cat.status + '" style="width:' + percent + '%"></i></div>';
      list.appendChild(li);
    });

    var box = $("risk-box");
    box.innerHTML = "";
    box.hidden = risks.length === 0;
    risks.forEach(function (risk) {
      var p = document.createElement("p");
      p.className = risk.level;
      p.textContent = risk.text;
      box.appendChild(p);
    });
  }

  /* ---------------- 渲染：记账页 ---------------- */
  function renderRecord() {
    var today = new Date();
    var list = global.Expenses.sortByDateDesc(
      global.Expenses.filterByMonth(state.expenses, today.getFullYear(), today.getMonth() + 1)
    );
    var ul = $("record-list");
    ul.innerHTML = "";
    $("record-empty").hidden = list.length > 0;

    list.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "record-item";
      li.innerHTML =
        '<div class="main"><div class="name">' + item.category +
        (item.note ? " · " + escapeHtml(item.note) : "") + "</div>" +
        '<div class="meta">' + item.date + "</div></div>" +
        '<div class="money">' + money(item.amount) + "</div>" +
        '<button type="button" data-act="edit" data-id="' + item.id + '">编辑</button>' +
        '<button type="button" class="danger" data-act="del" data-id="' + item.id + '">删除</button>';
      ul.appendChild(li);
    });
  }

  /* ---------------- 渲染：分析页 ---------------- */
  function renderAnalysis() {
    var summary = global.Budget.calcSummary(state.settings, state.expenses);
    var categories = global.Budget.calcCategory(state.settings, state.expenses);
    var list = $("analysis-list");
    list.innerHTML = "";

    categories.forEach(function (cat) {
      var percent = cat.rate === null ? 0 : Math.min(cat.rate, 100);
      var li = document.createElement("li");
      li.className = "progress-item";
      li.innerHTML =
        '<div class="progress-head"><span>' + cat.name + "</span>" +
        '<span class="amount">' + (cat.limit > 0
          ? money(cat.spent) + " / " + money(cat.limit) + "（" + cat.rate + "%）"
          : "未设置预算") + "</span></div>" +
        '<div class="bar"><i class="' + cat.status + '" style="width:' + percent + '%"></i></div>';
      list.appendChild(li);
    });

    var forecast = global.Budget.calcForecast(summary);
    $("forecast-text").textContent = forecast.ok
      ? money(forecast.projected) + "（还会花掉 " + money(forecast.rest) + "）"
      : forecast.reason;
  }

  /* ---------------- 渲染：设置页 ---------------- */
  function renderSettings() {
    var s = state.settings;
    $("s-income").value = s.monthlyIncome;
    $("s-fixed").value = s.unpaidFixedExpenses;
    $("s-reserve").value = s.reserve;
    $("s-threshold").value = s.alertThreshold;
    Object.keys(s.categoryLimits).forEach(function (name) {
      var input = document.getElementById("s-limit-" + name);
      if (input) input.value = s.categoryLimits[name];
    });
  }

  var RENDER = {
    home: renderHome,
    record: renderRecord,
    analysis: renderAnalysis,
    settings: renderSettings
  };

  /* ---------------- 路由 ---------------- */
  function currentView() {
    var raw = String(global.location.hash || "").replace(/^#\/?/, "");
    return VIEWS.indexOf(raw) === -1 ? "home" : raw;
  }

  function show(view) {
    VIEWS.forEach(function (name) {
      document.querySelector('[data-view="' + name + '"]').classList.toggle("active", name === view);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tabbar a"), function (a) {
      a.classList.toggle("active", a.getAttribute("data-tab") === view);
    });
    RENDER[view]();
    global.scrollTo(0, 0);
  }

  function route() {
    show(currentView());
  }

  /* ---------------- 表单：记账 ---------------- */
  function resetExpenseForm() {
    state.editingId = null;
    $("expense-form").reset();
    $("f-date").value = todayISO();
    $("f-submit").textContent = "保存";
    $("f-cancel").hidden = true;
    $("form-msg").textContent = "";
    $("form-msg").classList.remove("ok");
  }

  function onSubmitExpense(event) {
    event.preventDefault();
    var msg = $("form-msg");
    var input = {
      amount: $("f-amount").value.trim(),
      category: $("f-category").value,
      date: $("f-date").value,
      note: $("f-note").value
    };

    try {
      state.expenses = state.editingId
        ? global.Expenses.update(state.expenses, state.editingId, input)
        : global.Expenses.add(state.expenses, input);

      if (!global.Storage.saveExpenses(state.expenses)) {
        throw new Error("写入本地存储失败，请检查浏览器是否禁用了存储");
      }
      var wasEditing = !!state.editingId;
      resetExpenseForm();
      renderRecord();
      renderHome();
      toast(wasEditing ? "已更新这一笔" : "已记下 " + money(Number(input.amount)), true);
    } catch (err) {
      msg.textContent = err.message;
      msg.classList.remove("ok");
    }
  }

  function onRecordListClick(event) {
    var btn = event.target.closest("button[data-act]");
    if (!btn) return;
    var id = btn.getAttribute("data-id");
    var record = state.expenses.filter(function (item) { return item.id === id; })[0];
    if (!record) return;

    if (btn.getAttribute("data-act") === "del") {
      if (!global.confirm("删除这笔记录？此操作不能撤销。")) return;
      state.expenses = global.Expenses.remove(state.expenses, id);
      global.Storage.saveExpenses(state.expenses);
      renderRecord();
      renderHome();
      toast("已删除", true);
      return;
    }

    state.editingId = id;
    $("f-amount").value = record.amount;
    $("f-category").value = record.category;
    $("f-date").value = record.date;
    $("f-note").value = record.note || "";
    $("f-submit").textContent = "更新";
    $("f-cancel").hidden = false;
    $("form-msg").textContent = "";
    global.scrollTo(0, 0);
  }

  /* ---------------- 表单：设置 ---------------- */
  function onSettingsSubmit(event) {
    event.preventDefault();
    var msg = $("settings-msg");
    var numbers = {
      monthlyIncome: Number($("s-income").value),
      unpaidFixedExpenses: Number($("s-fixed").value),
      reserve: Number($("s-reserve").value),
      alertThreshold: Number($("s-threshold").value)
    };

    var bad = Object.keys(numbers).filter(function (k) {
      return !isFinite(numbers[k]) || numbers[k] < 0;
    });
    if (bad.length) {
      msg.textContent = "生活费、固定支出、应急预留都必须是不小于 0 的数字";
      return;
    }
    numbers.alertThreshold = Math.min(100, Math.max(1, Math.round(numbers.alertThreshold)));

    var categoryLimits = {};
    var invalidCategory = false;
    global.Expenses.CATEGORIES.forEach(function (name) {
      var input = document.getElementById("s-limit-" + name);
      var value = Number(input ? input.value : 0);
      if (!isFinite(value) || value < 0) invalidCategory = true;
      categoryLimits[name] = isFinite(value) && value >= 0 ? value : 0;
    });
    if (invalidCategory) {
      msg.textContent = "分类预算必须是不小于 0 的数字（不确定就填 0）";
      return;
    }

    state.settings = {
      monthlyIncome: numbers.monthlyIncome,
      unpaidFixedExpenses: numbers.unpaidFixedExpenses,
      reserve: numbers.reserve,
      alertThreshold: numbers.alertThreshold,
      categoryLimits: categoryLimits
    };

    if (!global.Storage.saveSettings(state.settings)) {
      msg.textContent = "写入本地存储失败，请检查浏览器是否禁用了存储";
      return;
    }
    msg.textContent = "已保存";
    msg.classList.add("ok");
    renderHome();
    renderAnalysis();
    toast("设置已保存", true);
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    reload();
    resetExpenseForm();

    $("expense-form").addEventListener("submit", onSubmitExpense);
    $("f-cancel").addEventListener("click", resetExpenseForm);
    $("record-list").addEventListener("click", onRecordListClick);
    $("settings-form").addEventListener("submit", onSettingsSubmit);
    $("s-reset").addEventListener("click", function () {
      if (!global.confirm("用演示数据覆盖当前的预算和记录？")) return;
      global.Storage.reset();
      reload();
      resetExpenseForm();
      route();
      toast("已恢复演示数据", true);
    });

    global.addEventListener("hashchange", route);
    if (!global.location.hash) global.location.hash = "#/home";
    route();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
