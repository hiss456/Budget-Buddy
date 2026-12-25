/* ============================================================
 * app.js —— 路由、视图渲染、交互反馈、SVG 可视化与引导
 * 约定：只调用 Storage / Expenses / Budget 的公开函数，
 *      不在这里重写计算公式，也不直接碰 localStorage。
 * ============================================================ */
(function (global) {
  "use strict";

  var nowInit = new Date();
  var state = {
    settings: null,
    expenses: [],
    prefs: null,
    wishlist: [],
    editingId: null,
    viewYear: nowInit.getFullYear(),
    viewMonth: nowInit.getMonth() + 1,
    filterCategory: "",
    filterQuery: "",
    selectedDonut: null,
    quickCatOverride: null
  };

  var VIEWS = ["home", "record", "analysis", "settings"];
  var DONUT_COLORS = [
    "#2E5F96", "#1F7A4D", "#D97706", "#7C3AED", "#DC2626",
    "#0891B2", "#DB2777", "#4F46E5", "#65A30D", "#EA580C", "#6B7280"
  ];

  function $(id) {
    return document.getElementById(id);
  }

  function money(n) {
    var fixed = Math.abs(n).toFixed(2);
    var parts = fixed.split(".");
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (n < 0 ? "-¥" : "¥") + parts.join(".");
  }

  function pad(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function yesterdayISO() {
    var d = new Date();
    d.setDate(d.getDate() - 1);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /* ---------------- 月份上下文 ---------------- */
  function isViewingCurrentMonth() {
    var now = new Date();
    return state.viewYear === now.getFullYear() && state.viewMonth === (now.getMonth() + 1);
  }

  function viewedRefDate() {
    if (isViewingCurrentMonth()) return new Date();
    return new Date(state.viewYear, state.viewMonth, 0);
  }

  function updateMonthNavs() {
    var label = state.viewYear + "年" + state.viewMonth + "月";
    var isCurrent = isViewingCurrentMonth();
    Array.prototype.forEach.call(document.querySelectorAll("[data-month-label]"), function (el) {
      el.textContent = label;
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-month-nav="next"]'), function (btn) {
      btn.disabled = isCurrent;
    });
    Array.prototype.forEach.call(document.querySelectorAll("[data-month-today]"), function (btn) {
      btn.hidden = isCurrent;
    });
  }

  function shiftMonth(delta) {
    var now = new Date();
    var curKey = now.getFullYear() * 12 + now.getMonth();
    var targetKey = state.viewYear * 12 + (state.viewMonth - 1) + delta;
    if (targetKey > curKey) targetKey = curKey;
    state.viewYear = Math.floor(targetKey / 12);
    state.viewMonth = (targetKey % 12) + 1;
    state.selectedDonut = null;
    updateMonthNavs();
    RENDER[currentView()]();
  }

  function jumpToCurrentMonth() {
    var now = new Date();
    state.viewYear = now.getFullYear();
    state.viewMonth = now.getMonth() + 1;
    state.selectedDonut = null;
    updateMonthNavs();
    RENDER[currentView()]();
  }

  /* ---------------- Toast 与撤销（Undo） ---------------- */
  var toastTimer = null;
  var activeUndo = null;

  function toast(message, ok, onUndo) {
    var el = $("toast");
    var textEl = $("toast-text");
    var undoBtn = $("toast-undo");
    textEl.textContent = message;
    el.classList.toggle("ok", !!ok);
    activeUndo = typeof onUndo === "function" ? onUndo : null;
    undoBtn.hidden = !activeUndo;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove("show");
      activeUndo = null;
    }, activeUndo ? 5000 : 1800);
  }

  function onToastUndoClick() {
    if (!activeUndo) return;
    var fn = activeUndo;
    activeUndo = null;
    clearTimeout(toastTimer);
    $("toast").classList.remove("show");
    fn();
  }

  /* ---------------- 偏好：深色模式 & 大字号 ---------------- */
  function applyPrefs() {
    var root = document.documentElement;
    root.setAttribute("data-theme", state.prefs.theme);
    root.setAttribute("data-font", state.prefs.fontSize);
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", state.prefs.theme === "dark" ? "#0D1117" : "#1F4E79");
    }
    if ($("pref-dark")) $("pref-dark").checked = state.prefs.theme === "dark";
    if ($("pref-large-font")) $("pref-large-font").checked = state.prefs.fontSize === "large";
  }

  function reload() {
    state.settings = global.Storage.loadSettings();
    state.expenses = global.Storage.loadExpenses();
    state.prefs = global.Storage.loadPrefs();
    state.wishlist = global.Storage.loadWishlist();
    global.Expenses.setCategories(categoryNames());
    applyPrefs();
  }

  function categoryNames() {
    return (state.settings.categories || []).map(function (cat) { return cat.name; });
  }

  function fillCategorySelect(keep) {
    var names = categoryNames();
    var select = $("f-category");
    var wanted = keep || select.value;
    select.innerHTML = "";
    names.forEach(function (name) {
      var option = document.createElement("option");
      option.value = name;
      option.textContent = name;
      select.appendChild(option);
    });
    if (wanted && names.indexOf(wanted) !== -1) {
      select.value = wanted;
    }

    var cdSelect = $("cd-category");
    if (cdSelect) {
      var preferred = names.indexOf("服饰美妆") !== -1 ? "服饰美妆"
        : (names.indexOf("娱乐社交") !== -1 ? "娱乐社交"
          : (names.indexOf("购物") !== -1 ? "购物" : names[0]));
      var cdWanted = (cdSelect.value && names.indexOf(cdSelect.value) !== -1) ? cdSelect.value : preferred;
      cdSelect.innerHTML = "";
      names.forEach(function (name) {
        var opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        cdSelect.appendChild(opt);
      });
      if (cdWanted && names.indexOf(cdWanted) !== -1) {
        cdSelect.value = cdWanted;
      }
    }
  }

  /* ---------------- 渲染：首页 ---------------- */
  function renderHome() {
    updateMonthNavs();
    var refDate = viewedRefDate();
    var isCurrent = isViewingCurrentMonth();
    var summary = global.Budget.calcSummary(state.settings, state.expenses, refDate);
    var categories = global.Budget.calcCategory(state.settings, state.expenses, refDate);
    var risks = global.Budget.calcRisk(summary, categories, state.settings.alertThreshold);
    var daily = global.Budget.calcDailyAllowance(summary, isCurrent);

    $("home-month").textContent = summary.monthLabel + " · 共 " + summary.count + " 笔";
    $("stat-income").textContent = money(state.settings.monthlyIncome);
    $("stat-spent").textContent = money(summary.totalSpent);
    $("stat-remaining").textContent = money(summary.remaining);
    $("stat-disposable").textContent = money(summary.disposable);

    // 每日还能花多少核心卡片
    var dailyCard = $("daily-card");
    if (isCurrent) {
      $("daily-label").textContent = "今日起日均可用";
      $("stat-daily").textContent = money(daily.dailySafe) + " / 天";
      $("daily-hint").textContent = daily.isNegative
        ? "可支配金额已为负，建议暂缓非必要消费"
        : "剩余 " + daily.daysLeft + " 天（含今天）· 按可支配金额均摊";
      dailyCard.classList.toggle("danger", daily.isNegative);
    } else {
      $("daily-label").textContent = "该月日均支出";
      $("stat-daily").textContent = money(daily.dailySafe) + " / 天";
      $("daily-hint").textContent = "历史月份 · 共 " + summary.daysInMonth + " 天，累计支出 " + money(summary.totalSpent);
      dailyCard.classList.remove("danger");
    }

    var list = $("category-list");
    list.innerHTML = "";
    categories.forEach(function (cat) {
      var percent = cat.rate === null ? 0 : Math.min(cat.rate, 100);
      var li = document.createElement("li");
      li.className = "progress-item";
      li.innerHTML =
        '<div class="progress-head"><span>' + escapeHtml(cat.name) + '</span>' +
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

    renderQuickParsed();
    renderCoolDown();
    renderWishlist();
  }

  /* ---------------- 亮点 1：一句话 + 语音极速记账 ---------------- */
  function getQuickParsed() {
    var text = $("quick-input") ? $("quick-input").value : "";
    var parsed = global.Expenses.parseQuickInput(text, categoryNames());
    if (state.quickCatOverride && categoryNames().indexOf(state.quickCatOverride) !== -1) {
      parsed.category = state.quickCatOverride;
    }
    return parsed;
  }

  function renderQuickParsed() {
    var box = $("quick-parsed");
    if (!box) return;
    var text = $("quick-input").value.trim();
    if (!text) {
      box.hidden = true;
      return;
    }
    var p = getQuickParsed();
    if (!p.ok) {
      box.className = "quick-parsed";
      box.innerHTML = '<div class="parsed-hint">未识别到金额，请加上数字（例如：午饭 18 或 昨天打车 32）</div>';
      box.hidden = false;
      return;
    }

    var sim = global.Budget.simulateExpense(state.settings, state.expenses, {
      amount: p.amount,
      category: p.category,
      date: p.date
    });
    var level = sim.ok ? (sim.willTriggerOver ? "over" : (sim.willTriggerWarn ? "warn" : "")) : "";
    var hint = sim.ok
      ? "记下后可支配 " + money(sim.afterDisposable) +
        (sim.catLimit > 0 ? " · " + escapeHtml(p.category) + "将达 " + sim.catAfterRate + "%" : "")
      : "";

    box.className = "quick-parsed" + (level ? " " + level : "");
    box.innerHTML =
      '<div class="parsed-tags">' +
        '<span class="parsed-tag">金额 <strong>' + money(p.amount) + '</strong></span>' +
        '<button type="button" class="parsed-tag clickable" id="quick-cat-cycle" title="点击切换分类">分类 ' +
          escapeHtml(p.category) + ' ↻</button>' +
        '<span class="parsed-tag">日期 ' + escapeHtml(p.dateLabel) + '</span>' +
        (p.note ? '<span class="parsed-tag">备注 ' + escapeHtml(p.note) + '</span>' : '') +
      '</div>' +
      (hint ? '<div class="parsed-hint">' + hint + '</div>' : '');
    box.hidden = false;
  }

  function onQuickSubmit(event) {
    event.preventDefault();
    var p = getQuickParsed();
    if (!p.ok) {
      toast("请输入包含金额的一句话，如“午饭 18”", false);
      $("quick-input").focus();
      return;
    }
    try {
      var prevExpenses = state.expenses.slice();
      state.expenses = global.Expenses.add(state.expenses, {
        amount: p.amount,
        category: p.category,
        date: p.date,
        note: p.note
      });
      if (!global.Storage.saveExpenses(state.expenses)) {
        throw new Error("写入本地存储失败");
      }
      $("quick-input").value = "";
      state.quickCatOverride = null;
      renderHome();
      renderRecord();
      toast("已速记 " + p.category + " " + money(p.amount), true, function () {
        state.expenses = prevExpenses;
        global.Storage.saveExpenses(state.expenses);
        renderHome();
        renderRecord();
        toast("已撤销刚才的速记", true);
      });
    } catch (err) {
      toast(err.message, false);
    }
  }

  var activeRecognition = null;
  function toggleVoiceInput() {
    var SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition;
    var btn = $("quick-voice");
    var statusEl = $("quick-voice-status");
    if (!SpeechRec) {
      toast("当前浏览器不支持语音识别，建议使用 Chrome / Edge 或直接打字", false);
      return;
    }
    if (activeRecognition) {
      try { activeRecognition.stop(); } catch (e) {}
      return;
    }
    var rec = new SpeechRec();
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    activeRecognition = rec;
    btn.classList.add("listening");
    statusEl.textContent = "正在聆听…请说出消费内容";

    rec.onresult = function (e) {
      var transcript = "";
      for (var i = 0; i < e.results.length; i++) {
        transcript += e.results[i][0].transcript;
      }
      $("quick-input").value = transcript.trim();
      state.quickCatOverride = null;
      renderQuickParsed();
    };
    rec.onerror = function (e) {
      var msg = e.error === "not-allowed" ? "未授予麦克风权限" : "语音识别中断，请重试或直接打字";
      toast(msg, false);
    };
    rec.onend = function () {
      activeRecognition = null;
      btn.classList.remove("listening");
      statusEl.textContent = "支持口语输入与语音识别";
    };
    try {
      rec.start();
    } catch (err) {
      activeRecognition = null;
      btn.classList.remove("listening");
      toast("无法启动麦克风，请检查浏览器权限", false);
    }
  }

  /* ---------------- 亮点 2：买前冷静器 & 24 小时冷静清单 ---------------- */
  function renderCoolDown() {
    var box = $("cd-result");
    if (!box) return;
    var amount = Number($("cd-amount").value);
    var res = global.Budget.calcCoolDownImpact(state.settings, state.expenses, amount);
    if (!res.ok) {
      box.className = "cd-result";
      box.innerHTML = '<div class="cd-main-line">输入或拖动一个大于 0 的金额，立即预览生活代价</div>';
      return;
    }
    var verdict = res.willOverDisposable
      ? "⚠️ 买完后可支配余额将变负（" + money(res.afterDisposable) + "），强烈建议冷静 24 小时！"
      : "日均可用：" + money(res.dailyBefore) + " → " + money(res.dailyAfter) + "/天" +
        (res.dailyDrop > 0 ? "（未来 " + res.daysLeft + " 天每天少花 " + money(res.dailyDrop) + "）" : "");

    box.className = "cd-result" + (res.riskLevel !== "ok" ? " " + res.riskLevel : "");
    box.innerHTML =
      '<div class="cd-main-line">' + verdict + '</div>' +
      '<div class="cd-equivalents">' +
        '<span class="cd-eq-pill">🧋 ≈ ' + res.milkTeas + ' 杯奶茶</span>' +
        '<span class="cd-eq-pill">🍚 ≈ ' + res.canteenMeals + ' 顿食堂餐</span>' +
        '<span class="cd-eq-pill">⏳ ≈ ' + res.daysEquivalent + ' 天生活费</span>' +
      '</div>';
  }

  function formatCoolRemaining(coolUntil) {
    var diff = coolUntil - Date.now();
    if (diff <= 0) return "已满 24 小时，现在可以理性决定了";
    var hours = Math.floor(diff / 3600000);
    var mins = Math.max(1, Math.floor((diff % 3600000) / 60000));
    return "冷静中 · 剩 " + hours + " 小时 " + mins + " 分";
  }

  function renderWishlist() {
    var savedBadge = $("cooldown-saved-badge");
    var wrap = $("wish-wrap");
    var ul = $("wish-list");
    if (!wrap || !ul) return;

    var savedTotal = 0;
    var cooling = [];
    state.wishlist.forEach(function (item) {
      if (item.status === "saved") savedTotal += item.amount;
      else if (item.status === "cooling") cooling.push(item);
    });
    savedTotal = Math.round(savedTotal * 100) / 100;

    if (savedBadge) {
      savedBadge.hidden = savedTotal <= 0;
      savedBadge.textContent = "🎉 已省下 " + money(savedTotal);
    }

    wrap.hidden = cooling.length === 0;
    ul.innerHTML = "";
    cooling.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "wish-item";
      li.innerHTML =
        '<div class="wish-info">' +
          '<div class="wish-name">' + escapeHtml(item.name) + ' · ' + money(item.amount) + '</div>' +
          '<div class="wish-meta">' + escapeHtml(item.category) + ' · ' + formatCoolRemaining(item.coolUntil) + '</div>' +
        '</div>' +
        '<div class="wish-actions">' +
          '<button type="button" class="wish-btn save" data-wish-act="save" data-id="' + item.id + '">忍住不买</button>' +
          '<button type="button" class="wish-btn buy" data-wish-act="buy" data-id="' + item.id + '">还是买了</button>' +
        '</div>';
      ul.appendChild(li);
    });
  }

  function onAddWish() {
    var amount = Number($("cd-amount").value);
    if (!isFinite(amount) || amount <= 0 || amount > 100000) {
      toast("请输入有效的模拟金额", false);
      return;
    }
    var name = $("cd-name").value.trim() || "心仪商品";
    var category = $("cd-category").value || categoryNames()[0] || "购物";
    var nowMs = Date.now();
    var item = {
      id: "wish_" + nowMs + "_" + Math.floor(Math.random() * 1000),
      name: name,
      amount: Math.round(amount * 100) / 100,
      category: category,
      createdAt: nowMs,
      coolUntil: nowMs + 24 * 3600 * 1000,
      status: "cooling"
    };
    state.wishlist = [item].concat(state.wishlist);
    global.Storage.saveWishlist(state.wishlist);
    $("cd-name").value = "";
    renderWishlist();
    toast("已放入 24 小时冷静清单，明天再决定吧", true);
  }

  function onWishListClick(event) {
    var btn = event.target.closest("button[data-wish-act]");
    if (!btn) return;
    var act = btn.getAttribute("data-wish-act");
    var id = btn.getAttribute("data-id");
    var target = state.wishlist.filter(function (w) { return w.id === id; })[0];
    if (!target) return;

    var prevWishlist = JSON.parse(JSON.stringify(state.wishlist));
    var prevExpenses = state.expenses.slice();

    if (act === "save") {
      state.wishlist = state.wishlist.map(function (w) {
        return w.id === id ? Object.assign({}, w, { status: "saved" }) : w;
      });
      global.Storage.saveWishlist(state.wishlist);
      renderWishlist();
      toast("太棒了！忍住没买「" + target.name + "」，省下 " + money(target.amount), true, function () {
        state.wishlist = prevWishlist;
        global.Storage.saveWishlist(state.wishlist);
        renderWishlist();
        toast("已放回冷静清单", true);
      });
      return;
    }

    if (act === "buy") {
      state.wishlist = state.wishlist.map(function (w) {
        return w.id === id ? Object.assign({}, w, { status: "bought" }) : w;
      });
      try {
        var cat = categoryNames().indexOf(target.category) !== -1 ? target.category : (categoryNames()[0] || "其他");
        state.expenses = global.Expenses.add(state.expenses, {
          amount: target.amount,
          category: cat,
          date: todayISO(),
          note: target.name
        });
        global.Storage.saveWishlist(state.wishlist);
        global.Storage.saveExpenses(state.expenses);
        renderHome();
        renderRecord();
        toast("已记入本月支出：" + target.name + " " + money(target.amount), true, function () {
          state.wishlist = prevWishlist;
          state.expenses = prevExpenses;
          global.Storage.saveWishlist(state.wishlist);
          global.Storage.saveExpenses(state.expenses);
          renderHome();
          renderRecord();
          toast("已撤销购买记录", true);
        });
      } catch (err) {
        toast(err.message, false);
      }
    }
  }

  /* ---------------- 记账前即时影响预览 ---------------- */
  function renderImpactPreview() {
    var box = $("impact-preview");
    var amountRaw = $("f-amount").value.trim();
    if (!amountRaw) {
      box.hidden = true;
      return;
    }
    var sim = global.Budget.simulateExpense(
      state.settings,
      state.expenses,
      {
        amount: amountRaw,
        category: $("f-category").value,
        date: $("f-date").value
      },
      state.editingId
    );
    if (!sim.ok) {
      box.hidden = true;
      return;
    }

    var level = sim.willTriggerOver ? "over" : (sim.willTriggerWarn ? "warn" : "");
    var badgeText = sim.willTriggerOver ? "将超预算" : (sim.willTriggerWarn ? "将触发提醒" : "预算安全");
    var catLine = sim.catLimit > 0
      ? escapeHtml(sim.category) + "预算：" + sim.catBeforeRate + "% → <strong>" + sim.catAfterRate + "%</strong>（" +
        money(sim.catAfterSpent) + " / " + money(sim.catLimit) + "）"
      : escapeHtml(sim.category) + "累计：" + money(sim.catBeforeSpent) + " → <strong>" + money(sim.catAfterSpent) + "</strong>（未设预算）";

    var dispLine = "可支配余额：" + money(sim.beforeDisposable) + " → <strong>" + money(sim.afterDisposable) + "</strong>" +
      (sim.isCurrentMonth
        ? " · 日均可用 " + money(sim.dailyAfter.dailySafe) + "/天"
        : "（" + sim.monthLabel + "）");

    box.className = "impact-preview" + (level ? " " + level : "");
    box.innerHTML =
      '<div class="impact-head"><span class="impact-title">记账前影响预览</span>' +
      '<span class="impact-badge">' + badgeText + '</span></div>' +
      '<ul class="impact-lines"><li>' + catLine + '</li><li>' + dispLine + '</li></ul>';
    box.hidden = false;
  }

  /* ---------------- 渲染：记账页（按天分组 + 筛选搜索） ---------------- */
  function renderFilterChips() {
    var container = $("record-filter-chips");
    var names = [""].concat(categoryNames());
    if (state.filterCategory && names.indexOf(state.filterCategory) === -1) {
      state.filterCategory = "";
    }
    container.innerHTML = "";
    names.forEach(function (name) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (state.filterCategory === name ? " active" : "");
      btn.setAttribute("data-filter-cat", name);
      btn.textContent = name || "全部";
      container.appendChild(btn);
    });
  }

  function friendlyDateLabel(iso) {
    if (iso === todayISO()) return "今天 · " + iso;
    if (iso === yesterdayISO()) return "昨天 · " + iso;
    return iso;
  }

  function renderRecord() {
    updateMonthNavs();
    renderFilterChips();
    $("record-section-title").textContent = (isViewingCurrentMonth() ? "本月" : state.viewMonth + "月") + "记录";

    var monthList = global.Expenses.sortByDateDesc(
      global.Expenses.filterByMonth(state.expenses, state.viewYear, state.viewMonth)
    );
    var query = state.filterQuery.trim().toLowerCase();
    var filtered = monthList.filter(function (item) {
      if (state.filterCategory && item.category !== state.filterCategory) return false;
      if (query) {
        var hay = (item.note + " " + item.category + " " + item.date + " " + item.amount).toLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });

    var container = $("record-list");
    container.innerHTML = "";
    var hasFilter = !!(state.filterCategory || query);
    $("record-filter-status").textContent = monthList.length
      ? (hasFilter ? "筛出 " + filtered.length + " / " + monthList.length + " 笔" : "共 " + monthList.length + " 笔")
      : "";
    $("record-empty").hidden = monthList.length > 0;
    $("record-filter-empty").hidden = !(monthList.length > 0 && filtered.length === 0);

    // 按日期分组
    var groups = [];
    var map = {};
    filtered.forEach(function (item) {
      if (!map[item.date]) {
        map[item.date] = { date: item.date, items: [], subtotal: 0 };
        groups.push(map[item.date]);
      }
      map[item.date].items.push(item);
      map[item.date].subtotal = Math.round((map[item.date].subtotal + item.amount) * 100) / 100;
    });

    groups.forEach(function (g) {
      var section = document.createElement("div");
      section.className = "day-group";
      var head = document.createElement("div");
      head.className = "day-group-head";
      head.innerHTML =
        '<span>' + escapeHtml(friendlyDateLabel(g.date)) + '（' + g.items.length + ' 笔）</span>' +
        '<strong>小计 ' + money(g.subtotal) + '</strong>';
      section.appendChild(head);

      var ul = document.createElement("ul");
      ul.className = "record-list";
      g.items.forEach(function (item) {
        var li = document.createElement("li");
        li.className = "record-item";
        li.innerHTML =
          '<div class="main"><div class="name">' + escapeHtml(item.category) +
          (item.note ? " · " + escapeHtml(item.note) : "") + "</div>" +
          '<div class="meta">' + item.date + "</div></div>" +
          '<div class="money">' + money(item.amount) + "</div>" +
          '<button type="button" data-act="edit" data-id="' + item.id + '">编辑</button>' +
          '<button type="button" class="danger" data-act="del" data-id="' + item.id + '">删除</button>';
        ul.appendChild(li);
      });
      section.appendChild(ul);
      container.appendChild(section);
    });

    renderImpactPreview();
  }

  /* ---------------- 渲染：分析页（环比 + 轻量 SVG 图表） ---------------- */
  function renderMoM() {
    var mom = global.Budget.calcMoM(state.settings, state.expenses, state.viewYear, state.viewMonth);
    $("mom-title").textContent = mom.mode === "same-period"
      ? "较上月同期（前 " + mom.cutoffDay + " 天）"
      : "较上月全月（" + mom.prevLabel + "）";

    var badge = $("mom-badge");
    badge.className = "mom-badge";
    if (!mom.hasPrev) {
      badge.textContent = "无历史基准";
      $("mom-value").textContent = money(mom.curComparable);
      $("mom-detail").textContent = mom.prevLabel + " 同期暂无支出记录，继续记账后将自动生成环比对比";
      return;
    }

    var sign = mom.diff > 0 ? "+" : "";
    var arrow = mom.diff > 0 ? "▲ " : (mom.diff < 0 ? "▼ " : "— ");
    badge.textContent = arrow + sign + mom.rate + "%";
    badge.classList.add(mom.diff > 0 ? "up" : (mom.diff < 0 ? "down" : "flat"));
    $("mom-value").textContent = (mom.diff > 0 ? "多花 " : (mom.diff < 0 ? "少花 " : "持平 ")) +
      money(Math.abs(mom.diff));
    $("mom-detail").textContent = "本期 " + money(mom.curComparable) + " · " +
      mom.prevLabel + (mom.mode === "same-period" ? "同期 " : "全月 ") + money(mom.prevComparable);
  }

  function renderDailyChart() {
    var series = global.Budget.calcDailySeries(state.expenses, state.viewYear, state.viewMonth);
    var disposableBase = Math.max(
      0,
      state.settings.monthlyIncome - state.settings.unpaidFixedExpenses - state.settings.reserve
    );
    var dailyRef = Math.round((disposableBase / series.length) * 100) / 100;
    var maxVal = Math.max(dailyRef * 1.25, 20);
    series.forEach(function (d) {
      if (d.total > maxVal) maxVal = d.total;
    });

    var W = 340, H = 148, padL = 8, padR = 8, padT = 16, padB = 22;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;
    var slotW = plotW / series.length;
    var barW = Math.max(4, slotW * 0.66);

    function yPos(val) {
      return padT + plotH - (val / maxVal) * plotH;
    }

    var parts = [
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="每日支出柱状图">',
      '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (W - padR) + '" y2="' + (padT + plotH) +
        '" stroke="var(--gray-200)" stroke-width="1"/>'
    ];

    // 日均安全参考线
    if (dailyRef > 0) {
      var refY = yPos(dailyRef).toFixed(1);
      parts.push(
        '<line x1="' + padL + '" y1="' + refY + '" x2="' + (W - padR) + '" y2="' + refY +
        '" stroke="var(--warn)" stroke-width="1.2" stroke-dasharray="4 3"/>' +
        '<text x="' + (W - padR) + '" y="' + Math.max(11, Number(refY) - 4) +
        '" text-anchor="end" font-size="9" fill="var(--warn)">日均参考 ' + money(dailyRef) + '</text>'
      );
    }

    // 每日柱条
    series.forEach(function (d, idx) {
      var x = padL + idx * slotW + (slotW - barW) / 2;
      var base = padT + plotH;
      if (d.regular > 0) {
        var rh = (d.regular / maxVal) * plotH;
        parts.push(
          '<rect x="' + x.toFixed(1) + '" y="' + (base - rh).toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + Math.max(1.5, rh).toFixed(1) +
          '" rx="2" fill="var(--blue-600)"/>'
        );
      }
      if (d.oneTime > 0) {
        var oh = (d.oneTime / maxVal) * plotH;
        var regH = (d.regular / maxVal) * plotH;
        parts.push(
          '<rect x="' + x.toFixed(1) + '" y="' + (base - regH - oh).toFixed(1) +
          '" width="' + barW.toFixed(1) + '" height="' + Math.max(1.5, oh).toFixed(1) +
          '" rx="2" fill="var(--onetime)"/>'
        );
      }
      // 透明点击热区
      parts.push(
        '<rect data-bar-idx="' + idx + '" x="' + (padL + idx * slotW).toFixed(1) + '" y="' + padT +
        '" width="' + slotW.toFixed(1) + '" height="' + plotH + '" fill="transparent" style="cursor:pointer"/>'
      );

      // X 轴关键刻度
      if (d.day === 1 || d.day % 5 === 0 || d.day === series.length) {
        parts.push(
          '<text x="' + (padL + idx * slotW + slotW / 2).toFixed(1) + '" y="' + (H - 6) +
          '" text-anchor="middle" font-size="9" fill="var(--gray-600)">' + d.day + '</text>'
        );
      }
    });

    parts.push("</svg>");
    var wrap = $("daily-chart-svg");
    wrap.innerHTML = parts.join("");

    // 默认提示最近有消费的一天
    var readout = $("daily-chart-readout");
    var latest = null;
    for (var i = series.length - 1; i >= 0; i--) {
      if (series[i].total > 0) { latest = series[i]; break; }
    }
    readout.textContent = latest
      ? latest.date + "：" + money(latest.total) + "（" + latest.count + " 笔，点任意日期柱条可切换）"
      : "该月暂无支出记录";

    wrap.onclick = function (e) {
      var rect = e.target.closest("rect[data-bar-idx]");
      if (!rect) return;
      var slot = series[Number(rect.getAttribute("data-bar-idx"))];
      if (!slot) return;
      if (slot.count === 0) {
        readout.textContent = slot.date + "：无支出";
      } else {
        readout.textContent = slot.date + "：" + money(slot.total) + "（" + slot.count + " 笔" +
          (slot.oneTime > 0 ? "，含一次性 " + money(slot.oneTime) : "") + "）";
      }
    };
  }

  function renderDonutChart(categories, totalSpent) {
    var wrap = $("donut-chart-svg");
    var legend = $("donut-legend");
    var activeCats = categories.filter(function (c) { return c.spent > 0; });

    if (activeCats.length === 0 || totalSpent <= 0) {
      wrap.innerHTML =
        '<svg viewBox="0 0 180 180" role="img" aria-label="暂无支出占比">' +
        '<circle cx="90" cy="90" r="60" fill="none" stroke="var(--gray-200)" stroke-width="22"/>' +
        '<text x="90" y="94" text-anchor="middle" font-size="13" fill="var(--gray-600)">暂无支出</text></svg>';
      legend.innerHTML = '<li style="cursor:default;color:var(--gray-600)">记一笔后将自动展示分类占比</li>';
      return;
    }

    var R = 60;
    var C = 2 * Math.PI * R;
    var offset = 0;
    var selectedItem = activeCats.filter(function (c) { return c.name === state.selectedDonut; })[0] || null;
    if (!selectedItem) state.selectedDonut = null;

    var arcs = activeCats.map(function (cat, i) {
      var ratio = cat.spent / totalSpent;
      var len = ratio * C;
      var color = DONUT_COLORS[i % DONUT_COLORS.length];
      var isSel = selectedItem && selectedItem.name === cat.name;
      var strokeW = isSel ? 26 : 22;
      var opacity = selectedItem && !isSel ? "0.45" : "1";
      var seg =
        '<circle data-donut-cat="' + escapeHtml(cat.name) + '" cx="90" cy="90" r="' + R + '" fill="none" ' +
        'stroke="' + color + '" stroke-width="' + strokeW + '" opacity="' + opacity + '" ' +
        'stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '" ' +
        'stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 90 90)" style="cursor:pointer"/>';
      offset += len;
      return { seg: seg, color: color, cat: cat, pct: Math.round(ratio * 1000) / 10 };
    });

    var centerTop = selectedItem ? escapeHtml(selectedItem.name) : "总支出";
    var centerMid = selectedItem ? money(selectedItem.spent) : money(totalSpent);
    var centerSub = selectedItem
      ? (Math.round((selectedItem.spent / totalSpent) * 1000) / 10) + "%"
      : activeCats.length + " 个分类";

    wrap.innerHTML =
      '<svg viewBox="0 0 180 180" role="img" aria-label="分类支出占比环形图">' +
      arcs.map(function (a) { return a.seg; }).join("") +
      '<text x="90" y="78" text-anchor="middle" font-size="11" fill="var(--gray-600)">' + centerTop + '</text>' +
      '<text x="90" y="98" text-anchor="middle" font-size="14" font-weight="700" fill="var(--gray-900)">' + centerMid + '</text>' +
      '<text x="90" y="114" text-anchor="middle" font-size="11" fill="var(--gray-600)">' + centerSub + '</text>' +
      '</svg>';

    legend.innerHTML = "";
    arcs.forEach(function (a) {
      var li = document.createElement("li");
      li.setAttribute("data-donut-cat", a.cat.name);
      if (selectedItem && selectedItem.name === a.cat.name) li.className = "active";
      li.innerHTML =
        '<span class="leg-left"><i class="dot" style="background:' + a.color + '"></i>' +
        escapeHtml(a.cat.name) + '</span>' +
        '<span class="leg-val">' + money(a.cat.spent) + ' · ' + a.pct + '%</span>';
      legend.appendChild(li);
    });

    function toggleSelect(name) {
      state.selectedDonut = state.selectedDonut === name ? null : name;
      renderDonutChart(categories, totalSpent);
    }

    wrap.onclick = function (e) {
      var c = e.target.closest("circle[data-donut-cat]");
      if (c) toggleSelect(c.getAttribute("data-donut-cat"));
    };
    legend.onclick = function (e) {
      var li = e.target.closest("li[data-donut-cat]");
      if (li) toggleSelect(li.getAttribute("data-donut-cat"));
    };
  }

  function renderAnalysis() {
    updateMonthNavs();
    var refDate = viewedRefDate();
    var isCurrent = isViewingCurrentMonth();
    var summary = global.Budget.calcSummary(state.settings, state.expenses, refDate);
    var categories = global.Budget.calcCategory(state.settings, state.expenses, refDate);

    renderMoM();
    renderDailyChart();
    renderDonutChart(categories, summary.totalSpent);

    var list = $("analysis-list");
    list.innerHTML = "";
    categories.forEach(function (cat) {
      var percent = cat.rate === null ? 0 : Math.min(cat.rate, 100);
      var li = document.createElement("li");
      li.className = "progress-item";
      li.innerHTML =
        '<div class="progress-head"><span>' + escapeHtml(cat.name) + "</span>" +
        '<span class="amount">' + (cat.limit > 0
          ? money(cat.spent) + " / " + money(cat.limit) + "（" + cat.rate + "%）"
          : money(cat.spent) + " / 未设置预算") + "</span></div>" +
        '<div class="bar"><i class="' + cat.status + '" style="width:' + percent + '%"></i></div>';
      list.appendChild(li);
    });

    var note = $("forecast-note");
    var box = $("analysis-risk");
    if (!isCurrent) {
      $("forecast-text").textContent = "历史月份已结算：实际共花 " + money(summary.totalSpent);
      note.hidden = true;
      box.hidden = true;
      return;
    }

    var forecast = global.Budget.calcForecast(summary);
    $("forecast-text").textContent = forecast.ok
      ? money(forecast.projected) + "（还会花掉 " + money(forecast.rest) + "）"
      : forecast.reason;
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
    applyPrefs();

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
    $("impact-preview").hidden = true;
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
      // 如果记在了另一个月份，自动同步视图月份以免用户找不到刚记的账
      var recYear = Number(input.date.slice(0, 4));
      var recMonth = Number(input.date.slice(5, 7));
      if (recYear && recMonth) {
        state.viewYear = recYear;
        state.viewMonth = recMonth;
      }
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
      // 用“撤销（Undo）”替代浏览器原生 confirm()
      var prevExpenses = state.expenses.slice();
      state.expenses = global.Expenses.remove(state.expenses, id);
      global.Storage.saveExpenses(state.expenses);
      if (state.editingId === id) resetExpenseForm();
      renderRecord();
      renderHome();
      toast("已删除 " + record.category + " " + money(record.amount), true, function () {
        state.expenses = prevExpenses;
        global.Storage.saveExpenses(state.expenses);
        renderRecord();
        renderHome();
        toast("已撤销删除", true);
      });
      return;
    }

    state.editingId = id;
    $("f-amount").value = record.amount;
    if (!Array.prototype.some.call($("f-category").options, function (o) { return o.value === record.category; })) {
      var extra = document.createElement("option");
      extra.value = record.category;
      extra.textContent = record.category + "（不在当前分类里）";
      $("f-category").appendChild(extra);
      global.Expenses.setCategories(categoryNames().concat([record.category]));
    }
    $("f-category").value = record.category;
    $("f-date").value = record.date;
    $("f-note").value = record.note || "";
    $("f-submit").textContent = "更新";
    $("f-cancel").hidden = false;
    $("form-msg").textContent = "";
    renderImpactPreview();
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

    var swapped = renames.some(function (a) {
      return renames.some(function (b) { return b.from === a.to && b.to === a.from; });
    });
    if (swapped) {
      msg.textContent = "两个分类互换了名字：请先把其中一个改成临时名字并保存，再改另一个";
      return;
    }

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

  /* ---------------- 冷启动引导（Onboarding） ---------------- */
  function updateObPreview() {
    var inc = Math.max(0, Number($("ob-income").value) || 0);
    var fix = Math.max(0, Number($("ob-fixed").value) || 0);
    var res = Math.max(0, Number($("ob-reserve").value) || 0);
    var disp = inc - fix - res;
    var now = new Date();
    var totalDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    var daysLeft = Math.max(1, totalDays - now.getDate() + 1);
    var daily = disp > 0 ? Math.round((disp / daysLeft) * 100) / 100 : 0;
    $("ob-preview").innerHTML =
      "本月初始可支配：<strong>" + money(disp) + "</strong> · 今日起日均可用 <strong>" + money(daily) + "/天</strong>";
  }

  function openOnboarding() {
    $("ob-step-1").hidden = false;
    $("ob-step-2").hidden = true;
    $("ob-step-tag").textContent = "第 1 / 2 步";
    $("ob-income").value = state.settings.monthlyIncome;
    $("ob-fixed").value = state.settings.unpaidFixedExpenses;
    $("ob-reserve").value = state.settings.reserve;
    updateObPreview();
    $("onboarding-modal").hidden = false;
  }

  function finishOnboarding() {
    state.prefs.onboarded = true;
    global.Storage.savePrefs(state.prefs);
    $("onboarding-modal").hidden = true;
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    reload();
    fillCategorySelect();
    resetExpenseForm();

    // 亮点 1：一句话 + 语音极速记账
    $("quick-form").addEventListener("submit", onQuickSubmit);
    $("quick-input").addEventListener("input", function () {
      state.quickCatOverride = null;
      renderQuickParsed();
    });
    $("quick-voice").addEventListener("click", toggleVoiceInput);
    $("quick-examples").addEventListener("click", function (e) {
      var pill = e.target.closest("button[data-example]");
      if (!pill) return;
      $("quick-input").value = pill.getAttribute("data-example");
      state.quickCatOverride = null;
      renderQuickParsed();
      $("quick-input").focus();
    });
    $("quick-parsed").addEventListener("click", function (e) {
      if (!e.target.closest("#quick-cat-cycle")) return;
      var names = categoryNames();
      if (!names.length) return;
      var cur = getQuickParsed().category;
      var idx = names.indexOf(cur);
      state.quickCatOverride = names[(idx + 1) % names.length];
      renderQuickParsed();
    });

    // 亮点 2：买前冷静器 & 24 小时冷静清单
    $("cd-slider").addEventListener("input", function (e) {
      $("cd-amount").value = e.target.value;
      renderCoolDown();
    });
    $("cd-amount").addEventListener("input", function (e) {
      var v = Number(e.target.value);
      if (isFinite(v) && v >= 10 && v <= 1000) {
        $("cd-slider").value = v;
      }
      renderCoolDown();
    });
    $("cd-add-wish").addEventListener("click", onAddWish);
    $("wish-list").addEventListener("click", onWishListClick);

    // 记账与实时影响预览
    $("expense-form").addEventListener("submit", onSubmitExpense);
    $("f-cancel").addEventListener("click", resetExpenseForm);
    $("f-amount").addEventListener("input", renderImpactPreview);
    $("f-category").addEventListener("change", renderImpactPreview);
    $("f-date").addEventListener("change", renderImpactPreview);
    $("record-list").addEventListener("click", onRecordListClick);

    // 记账页筛选与搜索
    $("record-search").addEventListener("input", function (e) {
      state.filterQuery = e.target.value;
      renderRecord();
    });
    $("record-filter-chips").addEventListener("click", function (e) {
      var btn = e.target.closest("button[data-filter-cat]");
      if (!btn) return;
      state.filterCategory = btn.getAttribute("data-filter-cat");
      renderRecord();
    });
    $("clear-filters").addEventListener("click", function () {
      state.filterCategory = "";
      state.filterQuery = "";
      $("record-search").value = "";
      renderRecord();
    });

    // 月份切换（全局同步）
    document.addEventListener("click", function (e) {
      var navBtn = e.target.closest("button[data-month-nav]");
      if (navBtn) {
        shiftMonth(navBtn.getAttribute("data-month-nav") === "prev" ? -1 : 1);
        return;
      }
      if (e.target.closest("button[data-month-today]")) {
        jumpToCurrentMonth();
      }
    });

    // 设置页 & 偏好开关
    $("settings-form").addEventListener("submit", onSettingsSubmit);
    $("add-category").addEventListener("click", onAddCategory);
    $("apply-recommended-cats").addEventListener("click", function () {
      var prevSettings = JSON.parse(JSON.stringify(state.settings));
      var recommended = global.Storage.DEFAULT_CATEGORIES.map(function (c) {
        return { name: c.name, limit: c.limit };
      });
      var recNames = recommended.map(function (c) { return c.name; });
      // 保留已有消费记录的旧分类，避免历史记录变成“无分类”
      (state.settings.categories || []).forEach(function (oldCat) {
        if (recNames.indexOf(oldCat.name) === -1 &&
            global.Expenses.countByCategory(state.expenses, oldCat.name) > 0 &&
            recommended.length < global.Storage.MAX_CATEGORIES) {
          recommended.splice(recommended.length - 2, 0, { name: oldCat.name, limit: oldCat.limit });
          recNames.push(oldCat.name);
        }
      });
      state.settings.categories = global.Storage.sanitizeCategories(recommended);
      global.Storage.saveSettings(state.settings);
      global.Expenses.setCategories(categoryNames());
      fillCategorySelect();
      renderSettings();
      renderHome();
      renderAnalysis();
      renderRecord();
      toast("已套用推荐 11 类分类", true, function () {
        state.settings = prevSettings;
        global.Storage.saveSettings(state.settings);
        global.Expenses.setCategories(categoryNames());
        fillCategorySelect();
        renderSettings();
        renderHome();
        renderAnalysis();
        renderRecord();
        toast("已撤销分类更改", true);
      });
    });
    $("limit-list").addEventListener("click", onLimitListClick);
    $("pref-dark").addEventListener("change", function (e) {
      state.prefs.theme = e.target.checked ? "dark" : "light";
      global.Storage.savePrefs(state.prefs);
      applyPrefs();
      toast(e.target.checked ? "已开启深色模式" : "已切换浅色模式", true);
    });
    $("pref-large-font").addEventListener("change", function (e) {
      state.prefs.fontSize = e.target.checked ? "large" : "normal";
      global.Storage.savePrefs(state.prefs);
      applyPrefs();
      toast(e.target.checked ? "已开启大字号模式" : "已恢复标准字号", true);
    });

    // 重置演示数据（支持撤销，不弹原生 confirm）
    $("s-reset").addEventListener("click", function () {
      var prevSettings = JSON.parse(JSON.stringify(state.settings));
      var prevExpenses = state.expenses.slice();
      global.Storage.reset();
      reload();
      fillCategorySelect();
      resetExpenseForm();
      jumpToCurrentMonth();
      route();
      toast("已恢复演示数据", true, function () {
        global.Storage.saveSettings(prevSettings);
        global.Storage.saveExpenses(prevExpenses);
        reload();
        fillCategorySelect();
        resetExpenseForm();
        route();
        toast("已撤销重置", true);
      });
    });

    // Toast 撤销
    $("toast-undo").addEventListener("click", onToastUndoClick);

    // 新手引导事件
    $("open-onboarding").addEventListener("click", openOnboarding);
    $("ob-skip").addEventListener("click", finishOnboarding);
    $("ob-next").addEventListener("click", function () {
      $("ob-step-1").hidden = true;
      $("ob-step-2").hidden = false;
      $("ob-step-tag").textContent = "第 2 / 2 步";
      updateObPreview();
    });
    $("ob-back").addEventListener("click", function () {
      $("ob-step-1").hidden = false;
      $("ob-step-2").hidden = true;
      $("ob-step-tag").textContent = "第 1 / 2 步";
    });
    $("ob-income").addEventListener("input", updateObPreview);
    $("ob-fixed").addEventListener("input", updateObPreview);
    $("ob-reserve").addEventListener("input", updateObPreview);
    $("ob-demo").addEventListener("click", function () {
      global.Storage.reset();
      finishOnboarding();
      reload();
      fillCategorySelect();
      resetExpenseForm();
      jumpToCurrentMonth();
      route();
      toast("已加载演示数据，开始体验吧", true);
    });
    $("ob-finish").addEventListener("click", function () {
      var inc = Math.max(0, Number($("ob-income").value) || 0);
      var fix = Math.max(0, Number($("ob-fixed").value) || 0);
      var res = Math.max(0, Number($("ob-reserve").value) || 0);
      state.settings.monthlyIncome = inc;
      state.settings.unpaidFixedExpenses = fix;
      state.settings.reserve = res;
      global.Storage.saveSettings(state.settings);
      finishOnboarding();
      reload();
      route();
      toast("预算已配置完成", true);
    });

    global.addEventListener("hashchange", route);
    if (!global.location.hash) global.location.hash = "#/home";
    route();

    if (global.Storage.isFirstVisit()) {
      openOnboarding();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
