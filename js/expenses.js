/* ============================================================
 * expenses.js —— 消费记录模块（纯函数，不碰 DOM）
 * 负责人：成员 B
 * 所有函数都不修改传入的数组，而是返回新数组。
 * ============================================================ */
(function (global) {
  "use strict";

  var CATEGORIES = [
    "餐饮", "零食饮品", "交通出行", "日用百货", "服饰美妆",
    "学习办公", "娱乐社交", "通讯订阅", "医疗健康", "其他", "一次性"
  ];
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
    },

    /**
     * 自然语言一句话极速记账解析（纯前端规则引擎，不依赖大模型）
     * 示例："昨天外卖 28.5" / "打车去高铁站 45元" / "买耳机 399 一次性"
     */
    parseQuickInput: function (text, categories, today) {
      var raw = String(text || "").trim();
      var avail = (categories && categories.length ? categories : allowedCategories).slice();
      var ref = today || new Date();
      var baseDay = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());

      function fmtDate(d) {
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
      }
      function shiftDays(offset) {
        var d = new Date(baseDay.getTime());
        d.setDate(d.getDate() + offset);
        return fmtDate(d);
      }

      if (!raw) {
        return {
          ok: false,
          amount: null,
          category: avail[0] || "餐饮",
          date: fmtDate(baseDay),
          dateLabel: "今天",
          note: "",
          raw: raw,
          matchedBy: "fallback"
        };
      }

      var work = raw;
      var date = fmtDate(baseDay);
      var dateLabel = "今天";

      // 1. 解析日期（相对日期 & M月D日/号）
      var mdMatch = work.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
      if (mdMatch) {
        var m = Number(mdMatch[1]);
        var dNum = Number(mdMatch[2]);
        var cand = new Date(baseDay.getFullYear(), m - 1, dNum);
        if (cand.getMonth() + 1 === m && cand.getDate() === dNum) {
          if (cand.getTime() > baseDay.getTime()) {
            cand = new Date(baseDay.getFullYear() - 1, m - 1, dNum);
          }
          date = fmtDate(cand);
          dateLabel = m + "月" + dNum + "日";
          work = work.replace(mdMatch[0], " ");
        }
      } else if (/大前天/.test(work)) {
        date = shiftDays(-3);
        dateLabel = "大前天";
        work = work.replace(/大前天/g, " ");
      } else if (/前天/.test(work)) {
        date = shiftDays(-2);
        dateLabel = "前天";
        work = work.replace(/前天/g, " ");
      } else if (/昨天|昨日/.test(work)) {
        date = shiftDays(-1);
        dateLabel = "昨天";
        work = work.replace(/昨天|昨日/g, " ");
      } else if (/今天|今日/.test(work)) {
        date = fmtDate(baseDay);
        dateLabel = "今天";
        work = work.replace(/今天|今日/g, " ");
      }

      // 2. 解析金额（优先阿拉伯数字，其次口语中文数字如“十五块”“八块五”）
      function stripAmountToken(str, matchObj) {
        var idx = matchObj.index;
        var before = str.slice(0, idx)
          .replace(/(?:花了|用了|付了|支付了?|消费了?|一共|共|合计|大概|约)\s*$/, "")
          .replace(/(^|[^鲜买送棉])[花用付]\s*$/, "$1");
        var after = str.slice(idx + matchObj[0].length);
        return before + " " + after;
      }

      var amount = null;
      var numMatch = work.match(/(?:[¥￥]\s*)?(\d+(?:\.\d{1,2})?)\s*(?:块钱|块|元)?/);
      if (numMatch) {
        var parsedNum = Number(numMatch[1]);
        if (isFinite(parsedNum) && parsedNum > 0 && parsedNum <= MAX_AMOUNT) {
          amount = Math.round(parsedNum * 100) / 100;
          work = stripAmountToken(work, numMatch);
        }
      } else {
        var cnMatch = work.match(/([零一二两三四五六七八九十百千]+)\s*(?:块钱|块|元)\s*([一二三四五六七八九])?/);
        if (cnMatch) {
          var cnVal = parseSimpleChineseNumber(cnMatch[1]);
          if (cnMatch[2]) {
            var dec = parseSimpleChineseNumber(cnMatch[2]);
            if (dec >= 1 && dec <= 9) cnVal += dec / 10;
          }
          if (cnVal > 0 && cnVal <= MAX_AMOUNT) {
            amount = Math.round(cnVal * 100) / 100;
            work = stripAmountToken(work, cnMatch);
          }
        }
      }

      // 3. 解析分类（先精确匹配已有分类名，再走高频关键词词典）
      var category = "";
      var matchedBy = "fallback";
      for (var i = 0; i < avail.length; i++) {
        if (raw.indexOf(avail[i]) !== -1) {
          category = avail[i];
          matchedBy = "exact";
          break;
        }
      }

      if (!category) {
        var dict = [
          { cat: "一次性", words: ["一次性", "手机", "电脑", "平板", "ipad", "维修", "修电脑", "学费", "房租", "押金", "旅游", "机票", "大件"] },
          { cat: "学习办公", words: ["ai", "openai", "chatgpt", "gpt", "claude", "gemini", "deepseek", "kimi", "豆包", "cursor", "copilot", "api", "token", "算力", "大模型", "人工智能", "教材", "打印", "复印", "文具", "网课", "资料", "考试", "报名费", "四六级", "考研", "题库", "软件", "书", "笔", "本子"] },
          { cat: "零食饮品", words: ["奶茶", "咖啡", "瑞幸", "星巴克", "喜茶", "霸王茶姬", "蜜雪", "零食", "水果", "饮料", "可乐", "矿泉水", "甜品", "蛋糕", "夜宵", "面包", "雪糕", "冰淇淋"] },
          { cat: "娱乐社交", words: ["聚餐", "火锅", "烧烤", "电影", "演出", "演唱会", "游戏", "充值", "皮肤", "ktv", "剧本杀", "密室", "桌游", "礼物", "请客", "约会", "酒吧"] },
          { cat: "通讯订阅", words: ["话费", "流量", "校园网", "宽带", "网费", "会员", "vip", "云盘", "网盘", "音乐", "大会员", "爱奇艺", "腾讯视频", "订阅"] },
          { cat: "医疗健康", words: ["买药", "感冒药", "药店", "看病", "医院", "挂号", "体检", "医保", "健身", "运动", "羽毛球", "游泳", "创可贴", "口罩"] },
          { cat: "日用百货", words: ["纸巾", "抽纸", "洗发水", "沐浴露", "牙膏", "洗衣液", "日用品", "生活用品", "垃圾袋", "衣架", "寝室", "宿舍", "超市", "便利店"] },
          { cat: "服饰美妆", words: ["衣服", "裤子", "鞋", "外套", "裙子", "袜子", "内衣", "护肤", "化妆品", "洗面奶", "防晒", "口红", "理发", "剪头发", "美甲", "眼镜"] },
          { cat: "交通出行", words: ["地铁", "公交", "打车", "滴滴", "出租车", "高铁", "火车", "动车", "车票", "单车", "骑车", "加油", "停车", "车费", "出行"] },
          { cat: "餐饮", words: ["食堂", "外卖", "午饭", "午餐", "晚饭", "晚餐", "早饭", "早餐", "吃饭", "美团", "饿了么", "买菜", "麦当劳", "肯德基", "饭", "面", "粉", "粥", "饺子"] },
          // 兼容旧版 6 分类用户
          { cat: "学习", words: ["ai", "openai", "chatgpt", "gpt", "claude", "gemini", "deepseek", "kimi", "cursor", "api", "教材", "打印", "复印", "文具", "网课", "资料", "考试", "报名费", "四六级", "考研", "题库", "书", "笔"] },
          { cat: "交通", words: ["地铁", "公交", "打车", "滴滴", "出租车", "高铁", "火车", "动车", "车票", "单车", "骑车", "加油", "停车", "车费"] },
          { cat: "购物", words: ["淘宝", "京东", "拼多多", "日用品", "衣服", "鞋", "裤子", "耳机", "护肤", "化妆品", "洗发水", "纸巾", "快递", "超市", "网购"] }
        ];
        var lowerRaw = raw.toLowerCase();
        function matchWord(textLower, w) {
          if (/^[a-z]{2,3}$/.test(w)) {
            return new RegExp("(?:^|[^a-z])" + w + "(?:[^a-z]|$)").test(textLower);
          }
          return textLower.indexOf(w) !== -1;
        }
        for (var dIdx = 0; dIdx < dict.length && !category; dIdx++) {
          if (avail.indexOf(dict[dIdx].cat) === -1) continue;
          for (var wIdx = 0; wIdx < dict[dIdx].words.length; wIdx++) {
            if (matchWord(lowerRaw, dict[dIdx].words[wIdx])) {
              category = dict[dIdx].cat;
              matchedBy = "keyword";
              break;
            }
          }
        }
      }

      if (!category) {
        category = avail.indexOf("其他") !== -1 ? "其他" : (avail[0] || "餐饮");
      }

      // 4. 提取备注（清理冗余动词与标点）
      var note = work
        .replace(/一次性/g, " ")
        .replace(/记一笔|记账|花了|消费了|消费|用了|支出了|支出|买了个|买了|块钱|人民币/g, " ")
        .replace(/[，。！？、,.;:：¥￥]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_NOTE_LENGTH);

      return {
        ok: amount !== null,
        amount: amount,
        category: category,
        date: date,
        dateLabel: dateLabel,
        note: note,
        raw: raw,
        matchedBy: matchedBy
      };
    }
  };

  function parseSimpleChineseNumber(str) {
    var map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    var unit = { 十: 10, 百: 100, 千: 1000 };
    var total = 0;
    var num = 0;
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      if (map[ch] !== undefined) {
        num = map[ch];
      } else if (unit[ch] !== undefined) {
        if (num === 0 && ch === "十") num = 1;
        total += num * unit[ch];
        num = 0;
      }
    }
    return total + num;
  }

  global.Expenses = Expenses;
})(window);
