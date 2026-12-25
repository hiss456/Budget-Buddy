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
    // 分类可以自定义：每次读完设置就把当前分类名同步给校验层
    global.Expenses.setCategories(categoryNames());
  }

  function categoryNames() {
    return (state.settings.categories || []).map(function (cat) { return cat.name; });
  }

  /** 记账页的分类下拉：永远按设置里的分类重建，不要写死在 HTML 里 */
  function fillCategorySelect(keep) {
    var select = $("f-category");
    var wanted = keep || select.value;
    select.innerHTML = "";
    categoryNames().forEach(function (name) {
      var option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });
    if (wanted && categoryNames().indexOf(wanted) !== -1) {
      select.value = wanted;
    }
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
          : money(cat.spent) + " / 未设置预算") + "</span></div>" +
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
          : money(cat.spent) + " / 未设置预算") + "</span></div>" +
        '<div class="bar"><i class="' + cat.status + '" style="width:' + percent + '%"></i></div>';
      list.appendChild(li);
    });

    var forecast = global.Budget.calcForecast(summary);
    $("forecast-text").textContent = forecast.ok
      ? money(forecast.projected) + "（还会花掉 " + money(forecast.rest) + "）"
      : forecast.reason;
    var note = $("forecast-note");
    if (forecast.ok && forecast.largeExpense) {
      note.hidden = false;
      note.textContent = "本月有一笔 " + money(forecast.largeExpense) +
        " 元的大额支出，估算会被它拉高；不含这一笔约 " +
        money(forecast.projectedWithoutLarge) + " 元。";
    } else {
      note.hidden = true;
      note.textContent = "";
    }

    var forecastRisks = global.Budget.calcRisk(summary, categories, state.settings.alertThreshold)
      .filter(function (risk) { return risk.type === "forecast"; });
    var box = $("analysis-risk");
    box.innerHTML = "";
    box.hidden = forecastRisks.length === 0;
    forecastRisks.forEach(function (risk) {
      var p = document.createElement("p");
      p.className = risk.level;
      p.textContent = risk.text;
      box.appendChild(p);
    });
  }

  /* ---------------- 渲染：设置页 ---------------- */
  function categoryRow(name, limit, saved) {
    var row = document.createElement("div");
    row.className = "limit-row";
    if (saved) row.setAttribute("data-old", name);
    var fixed = name === global.Storage.FALLBACK_CATEGORY || name === global.Storage.ONE_TIME_CATEGORY;
    row.innerHTML =
      '<input class="cat-name" type="text" maxlength="' + global.Storage.MAX_NAME_LENGTH +
      '" value="' + escapeHtml(name) + '" aria-label="分类名称" placeholder="分类名"' +
      (fixed ? ' readonly title="固定分类不能改名"' : "") + '>' +
      '<input class="cat-limit" type="number" step="1" min="0" value="' + limit +
      '" aria-label="这个分类的预算" placeholder="预算">' +
      '<button type="button" class="row-del" aria-label="删除分类 ' + escapeHtml(name) + '"' +
      (fixed ? ' disabled title="固定分类不能删除"' : "") +
      ">删除</button>";
    return row;
  }

  function renderSettings() {
    var s = state.settings;
    $("s-income").value = s.monthlyIncome;
    $("s-fixed").value = s.unpaidFixedExpenses;
    $("s-reserve").value = s.reserve;
    $("s-threshold").value = s.alertThreshold;

    var list = $("limit-list");
    list.innerHTML = "";
    (s.categories || []).forEach(function (cat) {
      list.appendChild(categoryRow(cat.name, cat.limit, true));
    });
    $("settings-msg").textContent = "";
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
    // 旧数据里的分类可能已经被改名或删掉：临时补一个选项，避免把分类悄悄换成别的
    if (!Array.prototype.some.call($("f-category").options, function (o) { return o.value === record.category; })) {
      var extra = document.createElement("option");
      extra.value = record.category;
      extra.textContent = record.category + "（不在当前分类里）";
      $("f-category").appendChild(extra);
      // 只在这一笔的编辑过程中放行这个旧分类，避免校验直接把它判成非法
      global.Expenses.setCategories(categoryNames().concat([record.category]));
    }
    $("f-category").value = record.category;
    $("f-date").value = record.date;
    $("f-note").value = record.note || "";
    $("f-submit").textContent = "更新";
    $("f-cancel").hidden = false;
    $("form-msg").textContent = "";
    global.scrollTo(0, 0);
  }

  /* ---------------- 分类增删改 ---------------- */
  function onAddCategory() {
    var list = $("limit-list");
    if (list.children.length >= global.Storage.MAX_CATEGORIES) {
      $("settings-msg").textContent = "最多 " + global.Storage.MAX_CATEGORIES + " 个分类，先删掉不用的";
      return;
    }
    var row = categoryRow("", 0, false);
    list.appendChild(row);
    row.querySelector(".cat-name").focus();
  }

  function onLimitListClick(event) {
    var btn = event.target.closest("button.row-del");
    if (!btn || btn.disabled) return;
    var row = btn.closest(".limit-row");
    var name = row.getAttribute("data-old") || row.querySelector(".cat-name").value.trim();
    var msg = $("settings-msg");
    msg.classList.remove("ok");

    if (name === global.Storage.FALLBACK_CATEGORY || name === global.Storage.ONE_TIME_CATEGORY) {
      msg.textContent = "“" + name + "”是固定分类，不能删除";
      return;
    }
    // 有历史记录的已存分类不允许直接删，否则那些记录会变成“无分类”
    var used = name && row.getAttribute("data-old")
      ? global.Expenses.countByCategory(state.expenses, name)
      : 0;
    if (used > 0) {
      msg.textContent = "“" + name + "”下还有 " + used + " 笔记录：把它们改到别的分类，或者直接改这个名字（改名会同步历史记录）";
      return;
    }
    row.parentNode.removeChild(row);
    msg.textContent = "已移除“" + name + "”，点“保存设置”后生效";
    msg.classList.add("ok");
  }

  /* ---------------- 表单：设置 ---------------- */
  function onSettingsSubmit(event) {
    event.preventDefault();
    var msg = $("settings-msg");
    msg.classList.remove("ok");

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

    // 读回分类行：名称、预算、以及“旧名字”用于同步历史记录
    var rows = Array.prototype.slice.call(document.querySelectorAll("#limit-list .limit-row"));
    if (rows.length > global.Storage.MAX_CATEGORIES) {
      msg.textContent = "最多 " + global.Storage.MAX_CATEGORIES + " 个分类";
      return;
    }

    var categories = [];
    var renames = [];
    var seen = {};
    var problem = "";

    rows.forEach(function (row) {
      if (problem) return;
      var nameInput = row.querySelector(".cat-name");
      var limitInput = row.querySelector(".cat-limit");
      var name = nameInput.value.trim();
      var limit = Number(limitInput.value === "" ? 0 : limitInput.value);
      var old = row.getAttribute("data-old");

      if ((old === global.Storage.FALLBACK_CATEGORY || old === global.Storage.ONE_TIME_CATEGORY) && name !== old) {
        problem = "固定分类“" + old + "”不能改名";
        return;
      }
      if (!name) {
        problem = "分类名称不能为空（不用的分类直接删掉）";
        return;
      }
      if (name.length > global.Storage.MAX_NAME_LENGTH) {
        problem = "分类名称最多 " + global.Storage.MAX_NAME_LENGTH + " 个字";
        return;
      }
      if (seen[name]) {
        problem = "分类名称不能重复：“" + name + "”出现了两次";
        return;
      }
      if (!isFinite(limit) || limit < 0) {
        problem = "分类预算必须是不小于 0 的数字（不确定就填 0）";
        return;
      }
      seen[name] = true;
      categories.push({ name: name, limit: limit });
      if (old && old !== name) renames.push({ from: old, to: name });
    });

    if (problem) {
      msg.textContent = problem;
      return;
    }
    if (!seen[global.Storage.FALLBACK_CATEGORY] || !seen[global.Storage.ONE_TIME_CATEGORY]) {
      msg.textContent = "必须保留“其他”和“一次性”两个固定分类";
      return;
    }
    if (categories.length === 0) {
      msg.textContent = "至少保留一个分类";
      return;
    }

    // 两个分类互换名字时，先后改名会把记录改乱，直接拦住
    var swapped = renames.some(function (a) {
      return renames.some(function (b) { return b.from === a.to && b.to === a.from; });
    });
    if (swapped) {
      msg.textContent = "两个分类互换了名字：请先把其中一个改成临时名字并保存，再改另一个";
      return;
    }

    // 改名要连带把历史记录里的旧分类名改掉，否则那些记录会失去分类
    if (renames.length) {
      var next = state.expenses;
      renames.forEach(function (map) {
        next = global.Expenses.renameCategory(next, map.from, map.to);
      });
      if (!global.Storage.saveExpenses(next)) {
        msg.textContent = "写入本地存储失败，请检查浏览器是否禁用了存储";
        return;
      }
      state.expenses = next;
    }

    state.settings = {
      monthlyIncome: numbers.monthlyIncome,
      unpaidFixedExpenses: numbers.unpaidFixedExpenses,
      reserve: numbers.reserve,
      alertThreshold: numbers.alertThreshold,
      categories: categories
    };

    if (!global.Storage.saveSettings(state.settings)) {
      msg.textContent = "写入本地存储失败，请检查浏览器是否禁用了存储";
      return;
    }

    global.Expenses.setCategories(categoryNames());
    fillCategorySelect();
    renderSettings();
    renderHome();
    renderAnalysis();
    renderRecord();
    msg.textContent = renames.length
      ? "已保存，并把 " + renames.length + " 个分类的历史记录一起改名"
      : "已保存";
    msg.classList.add("ok");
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
    fillCategorySelect();
    resetExpenseForm();

    $("expense-form").addEventListener("submit", onSubmitExpense);
    $("f-cancel").addEventListener("click", resetExpenseForm);
    $("record-list").addEventListener("click", onRecordListClick);
    $("settings-form").addEventListener("submit", onSettingsSubmit);
    $("add-category").addEventListener("click", onAddCategory);
    $("limit-list").addEventListener("click", onLimitListClick);
    $("s-reset").addEventListener("click", function () {
      if (!global.confirm("用演示数据覆盖当前的预算和记录？")) return;
      global.Storage.reset();
      reload();
      fillCategorySelect();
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
