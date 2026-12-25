/* ============================================================
 * budget.js —— 预算计算模块（纯函数，不碰 DOM）
 * 负责人：成员 B
 * 公式与《项目设计规划行动报告》4.1 一致：
 *   预算剩余   = 月度生活费 − 本月累计支出
 *   可支配金额 = 月度生活费 − 本月累计支出 − 未支付固定支出 − 应急预留
 *   分类使用率 = 该分类本月支出 ÷ 该分类预算
 *   月底估算   = (本月支出 − 一次性支出) ÷ 已过去天数 × 本月总天数 + 一次性支出
 * ============================================================ */
(function (global) {
  "use strict";

  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  var Budget = {
    /** 首页四个数字 + 供其他函数使用的上下文 */
    calcSummary: function (settings, expenses, today) {
      today = today || new Date();
      var year = today.getFullYear();
      var month = today.getMonth() + 1;
      var list = global.Expenses.filterByMonth(expenses, year, month);
      var totalSpent = round2(global.Expenses.total(list));
      var oneTimeList = list.filter(function (item) {
        return item.category === global.Storage.ONE_TIME_CATEGORY;
      });
      var oneTimeSpent = round2(global.Expenses.total(oneTimeList));
      var regularSpent = round2(totalSpent - oneTimeSpent);
      var remaining = round2(settings.monthlyIncome - totalSpent);
      var disposable = round2(
        settings.monthlyIncome - totalSpent - settings.unpaidFixedExpenses - settings.reserve
      );
      // 本月最大的单笔日常支出，用于判断未归入“一次性”的大额消费会不会把月底估算拉偏
      var maxExpense = 0;
      list.forEach(function (e) {
        if (e.category !== global.Storage.ONE_TIME_CATEGORY && e.amount > maxExpense) {
          maxExpense = e.amount;
        }
      });

      return {
        totalSpent: totalSpent,
        oneTimeSpent: oneTimeSpent,
        regularSpent: regularSpent,
        regularCount: list.length - oneTimeList.length,
        monthlyIncome: settings.monthlyIncome,
        remaining: remaining,
        disposable: disposable,
        maxExpense: round2(maxExpense),
        daysElapsed: today.getDate(),
        daysInMonth: daysInMonth(year, month),
        monthLabel: year + " 年 " + month + " 月",
        count: list.length
      };
    },

    /** 每个分类的限额、已花、使用率和状态；分类来自 settings.categories（可自定义） */
    calcCategory: function (settings, expenses, today) {
      today = today || new Date();
      var year = today.getFullYear();
      var month = today.getMonth() + 1;
      var spentMap = global.Expenses.summarize(expenses, year, month);
      var threshold = settings.alertThreshold;

      return (settings.categories || []).map(function (cat) {
        var name = cat.name;
        var limit = Number(cat.limit) || 0;
        var spent = round2(spentMap[name] || 0);
        var rate = limit > 0 ? spent / limit : 0;
        var status = "ok";
        if (limit > 0 && spent > limit) status = "over";
        else if (limit > 0 && rate * 100 >= threshold) status = "warn";
        return {
          name: name,
          limit: limit,
          spent: spent,
          rate: limit > 0 ? Math.round(rate * 100) : null,
          status: status
        };
      });
    },

    /** 只放大日常支出，一次性支出仅计入一次；数据不足时不硬算。 */
    calcForecast: function (summary) {
      if (summary.count === 0 || summary.totalSpent === 0) {
        return { ok: false, reason: "本月还没有支出记录，无法估算" };
      }
      var oneTimeSpent = summary.oneTimeSpent === undefined ? 0 : summary.oneTimeSpent;
      var regularSpent = summary.regularSpent === undefined ? summary.totalSpent : summary.regularSpent;
      var regularCount = summary.regularCount === undefined ? summary.count : summary.regularCount;
      if (!isFinite(summary.totalSpent) || summary.totalSpent < 0 ||
          !isFinite(oneTimeSpent) || oneTimeSpent < 0 ||
          !isFinite(regularSpent) || regularSpent < 0 ||
          !isFinite(summary.daysElapsed) || !isFinite(summary.daysInMonth) ||
          summary.daysElapsed < 1 || summary.daysElapsed > summary.daysInMonth ||
          summary.daysInMonth < 28 || summary.daysInMonth > 31) {
        return { ok: false, reason: "日期或支出数据异常，暂无法估算" };
      }
      if (regularCount === 0 || regularSpent === 0) {
        return { ok: false, reason: "本月只有一次性支出，暂无日常支出可用于估算" };
      }
      if (summary.daysElapsed < 3) {
        return { ok: false, reason: "刚过月初（不足 3 天），数据太少，暂不估算" };
      }
      var projected = round2(regularSpent / summary.daysElapsed * summary.daysInMonth + oneTimeSpent);
      var out = {
        ok: true,
        projected: projected,
        rest: round2(projected - summary.totalSpent),
        reason: "日常支出按已过去 " + summary.daysElapsed + " 天平均推算；一次性支出仅计入一次"
      };
      // 一笔大额日常支出会按天摊平，把估算整体拉高：标注出来，并给出剔除后的参考值
      var max = summary.maxExpense || 0;
      if (regularCount > 1 && max >= 200 && max >= regularSpent * 0.3) {
        var without = regularSpent - max;
        out.largeExpense = round2(max);
        out.projectedWithoutLarge = round2(without / summary.daysElapsed * summary.daysInMonth + oneTimeSpent);
      }
      return out;
    },

    /** 风险提示：每条都说清依据，不靠“危险”两个字 */
    calcRisk: function (summary, categoryList, threshold) {
      var risks = [];
      if (summary.remaining < 0) {
        risks.push({
          level: "over",
          text: "本月已超支 " + Math.abs(summary.remaining).toFixed(2) + " 元（支出 " +
                summary.totalSpent.toFixed(2) + " / 生活费 " + (summary.totalSpent + summary.remaining).toFixed(2) + "）"
        });
      } else if (summary.disposable < 0) {
        risks.push({
          level: "warn",
          text: "可支配金额为负：扣掉固定支出和应急预留后还差 " +
                Math.abs(summary.disposable).toFixed(2) + " 元"
        });
      }
      var forecast = Budget.calcForecast(summary);
      if (summary.remaining >= 0 && forecast.ok &&
          typeof summary.monthlyIncome === "number" && isFinite(summary.monthlyIncome) &&
          forecast.projected > summary.monthlyIncome) {
        risks.push({
          level: "warn",
          type: "forecast",
          text: "按当前日常支出估算，月底总支出约 " + forecast.projected.toFixed(2) +
                " 元（含一次性支出 " + (summary.oneTimeSpent || 0).toFixed(2) + " 元），超过月度生活费 " +
                summary.monthlyIncome.toFixed(2) + " 元；仅供参考"
        });
      }
      categoryList.forEach(function (cat) {
        if (cat.limit <= 0) return;
        if (cat.status === "over") {
          risks.push({
            level: "over",
            text: cat.name + "已超出预算 " + (cat.spent - cat.limit).toFixed(2) + " 元（" +
                  cat.spent.toFixed(2) + "/" + cat.limit + "）"
          });
        } else if (cat.status === "warn") {
          risks.push({
            level: "warn",
            text: cat.name + "预算已使用 " + cat.rate + "%（" + cat.spent.toFixed(2) + "/" + cat.limit + "）"
          });
        }
      });
      return risks;
    },

    /** 每日还能花多少（当前月按含今天在内的剩余天数均摊可支配金额；历史月给出该月日均支出） */
    calcDailyAllowance: function (summary, isCurrentMonth) {
      if (isCurrentMonth === undefined) isCurrentMonth = true;
      var daysInM = Math.max(1, summary.daysInMonth || 30);
      var avgSpent = round2(summary.totalSpent / Math.max(1, summary.daysElapsed || daysInM));
      if (!isCurrentMonth) {
        return {
          isCurrentMonth: false,
          daysLeft: 0,
          dailySafe: round2(summary.totalSpent / daysInM),
          avgSpent: avgSpent,
          isNegative: summary.disposable < 0
        };
      }
      var daysLeft = Math.max(1, daysInM - (summary.daysElapsed || 1) + 1);
      var dailySafe = summary.disposable > 0 ? round2(summary.disposable / daysLeft) : 0;
      return {
        isCurrentMonth: true,
        daysLeft: daysLeft,
        dailySafe: dailySafe,
        avgSpent: avgSpent,
        isNegative: summary.disposable < 0
      };
    },

    /** 指定年月的逐日支出序列，供 SVG 柱状图渲染 */
    calcDailySeries: function (expenses, year, month) {
      var totalDays = daysInMonth(year, month);
      var prefix = year + "-" + (month < 10 ? "0" + month : month) + "-";
      var series = [];
      for (var d = 1; d <= totalDays; d++) {
        series.push({
          day: d,
          date: prefix + (d < 10 ? "0" + d : d),
          total: 0,
          regular: 0,
          oneTime: 0,
          count: 0
        });
      }
      var list = global.Expenses.filterByMonth(expenses, year, month);
      list.forEach(function (item) {
        var dayNum = Number(String(item.date).slice(8, 10));
        if (dayNum >= 1 && dayNum <= totalDays) {
          var slot = series[dayNum - 1];
          slot.total = round2(slot.total + item.amount);
          slot.count += 1;
          if (item.category === global.Storage.ONE_TIME_CATEGORY) {
            slot.oneTime = round2(slot.oneTime + item.amount);
          } else {
            slot.regular = round2(slot.regular + item.amount);
          }
        }
      });
      return series;
    },

    /** 环比对比：当前月与上月同期（1日..已过天数）对比；历史月与上月全月对比 */
    calcMoM: function (settings, expenses, year, month, refToday) {
      var now = refToday || new Date();
      var isCurrent = year === now.getFullYear() && month === (now.getMonth() + 1);
      var prevYear = month === 1 ? year - 1 : year;
      var prevMonth = month === 1 ? 12 : month - 1;
      var curList = global.Expenses.filterByMonth(expenses, year, month);
      var prevList = global.Expenses.filterByMonth(expenses, prevYear, prevMonth);

      var curTotal = round2(global.Expenses.total(curList));
      var prevTotal = round2(global.Expenses.total(prevList));
      var mode = isCurrent ? "same-period" : "full-month";
      var cutoffDay = isCurrent ? now.getDate() : daysInMonth(year, month);

      var curComparable = curTotal;
      var prevComparable = prevTotal;
      if (isCurrent) {
        curComparable = round2(curList.reduce(function (s, item) {
          return Number(item.date.slice(8, 10)) <= cutoffDay ? s + item.amount : s;
        }, 0));
        prevComparable = round2(prevList.reduce(function (s, item) {
          return Number(item.date.slice(8, 10)) <= cutoffDay ? s + item.amount : s;
        }, 0));
      }

      var diff = round2(curComparable - prevComparable);
      var rate = prevComparable > 0 ? Math.round((diff / prevComparable) * 1000) / 10 : null;
      return {
        mode: mode,
        cutoffDay: cutoffDay,
        prevYear: prevYear,
        prevMonth: prevMonth,
        prevLabel: prevYear + " 年 " + prevMonth + " 月",
        hasPrev: prevList.length > 0 && prevComparable > 0,
        curTotal: curTotal,
        prevTotal: prevTotal,
        curComparable: curComparable,
        prevComparable: prevComparable,
        diff: diff,
        rate: rate
      };
    },

    /** 记账前即时影响预览（不修改原数组，模拟保存后的分类进度与可支配额度） */
    simulateExpense: function (settings, expenses, input, editingId, today) {
      var amount = Number(input && input.amount);
      var category = String(input && input.category || "").trim();
      var date = String(input && input.date || "");
      if (!isFinite(amount) || amount <= 0 || amount > 100000 || !category) {
        return { ok: false };
      }
      var refDate = today || new Date();
      var targetDate = refDate;
      if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        var parsed = new Date(date + "T00:00:00");
        if (!isNaN(parsed.getTime())) targetDate = parsed;
      }
      var isCurrent = targetDate.getFullYear() === refDate.getFullYear() &&
        targetDate.getMonth() === refDate.getMonth();
      var calcDay = isCurrent
        ? refDate
        : new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0);

      var simulatedRecord = {
        id: editingId || "__preview__",
        amount: round2(amount),
        category: category,
        date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : (
          calcDay.getFullYear() + "-" +
          (calcDay.getMonth() + 1 < 10 ? "0" + (calcDay.getMonth() + 1) : (calcDay.getMonth() + 1)) + "-" +
          (calcDay.getDate() < 10 ? "0" + calcDay.getDate() : calcDay.getDate())
        ),
        note: ""
      };

      var nextList;
      if (editingId) {
        var replaced = false;
        nextList = expenses.map(function (item) {
          if (item.id === editingId) {
            replaced = true;
            return simulatedRecord;
          }
          return item;
        });
        if (!replaced) nextList = [simulatedRecord].concat(expenses);
      } else {
        nextList = [simulatedRecord].concat(expenses);
      }

      var beforeSummary = Budget.calcSummary(settings, expenses, calcDay);
      var afterSummary = Budget.calcSummary(settings, nextList, calcDay);
      var beforeCats = Budget.calcCategory(settings, expenses, calcDay);
      var afterCats = Budget.calcCategory(settings, nextList, calcDay);
      var beforeCat = beforeCats.filter(function (c) { return c.name === category; })[0] || null;
      var afterCat = afterCats.filter(function (c) { return c.name === category; })[0] || null;
      var dailyAfter = Budget.calcDailyAllowance(afterSummary, isCurrent);

      return {
        ok: true,
        isCurrentMonth: isCurrent,
        monthLabel: afterSummary.monthLabel,
        amount: round2(amount),
        category: category,
        beforeDisposable: beforeSummary.disposable,
        afterDisposable: afterSummary.disposable,
        beforeRemaining: beforeSummary.remaining,
        afterRemaining: afterSummary.remaining,
        dailyAfter: dailyAfter,
        catLimit: afterCat ? afterCat.limit : 0,
        catBeforeSpent: beforeCat ? beforeCat.spent : 0,
        catAfterSpent: afterCat ? afterCat.spent : round2(amount),
        catBeforeRate: beforeCat ? beforeCat.rate : null,
        catAfterRate: afterCat ? afterCat.rate : null,
        catStatus: afterCat ? afterCat.status : "ok",
        willTriggerOver: (afterCat && afterCat.status === "over") || afterSummary.remaining < 0,
        willTriggerWarn: (afterCat && afterCat.status === "warn") || afterSummary.disposable < 0
      };
    },

    /** 买前冷静器（What-If 消费沙盘）：把一笔冲动消费换算成日均额度变化与生活代价 */
    calcCoolDownImpact: function (settings, expenses, amount, today) {
      var val = Number(amount);
      if (!isFinite(val) || val <= 0 || val > 100000) {
        return { ok: false };
      }
      val = round2(val);
      var refDate = today || new Date();
      var summary = Budget.calcSummary(settings, expenses, refDate);
      var dailyBefore = Budget.calcDailyAllowance(summary, true);
      var afterDisposable = round2(summary.disposable - val);
      var dailyAfter = afterDisposable > 0 ? round2(afterDisposable / dailyBefore.daysLeft) : 0;
      var dailyDrop = round2(Math.max(0, dailyBefore.dailySafe - dailyAfter));

      // 具象化生活代价：按常见大学生日常价格估算（奶茶 ~18元/杯，食堂餐 ~15元/顿）
      var milkTeas = Math.round((val / 18) * 10) / 10;
      var canteenMeals = Math.round((val / 15) * 10) / 10;
      var dailyPace = dailyBefore.dailySafe > 0 ? dailyBefore.dailySafe : Math.max(dailyBefore.avgSpent, 30);
      var daysEquivalent = Math.round((val / dailyPace) * 10) / 10;

      var riskLevel = "ok";
      if (afterDisposable < 0) riskLevel = "over";
      else if (dailyBefore.dailySafe > 0 && dailyAfter < dailyBefore.dailySafe * 0.7) riskLevel = "warn";

      return {
        ok: true,
        amount: val,
        beforeDisposable: summary.disposable,
        afterDisposable: afterDisposable,
        daysLeft: dailyBefore.daysLeft,
        dailyBefore: dailyBefore.dailySafe,
        dailyAfter: dailyAfter,
        dailyDrop: dailyDrop,
        milkTeas: milkTeas,
        canteenMeals: canteenMeals,
        daysEquivalent: daysEquivalent,
        willOverDisposable: afterDisposable < 0,
        riskLevel: riskLevel
      };
    }
  };

  global.Budget = Budget;
})(window);
