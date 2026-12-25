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
    }
  };

  global.Budget = Budget;
})(window);
