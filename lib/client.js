// Optional DSH settings section. Only the three preferences below are editable.
window.__ModuleLoader__.load({
  id: "dsh-bili-humanism",
  factory: (require) => {
    const source = { settings: "设置页", config: "配置文件", default: "默认" };
    const writes = [
      ["enableHistoryWrites", "观看历史"],
      ["enableFavoriteWrites", "收藏"],
      ["enableLikeWrites", "点赞"],
      ["enableCoinWrites", "投币"],
    ];
    const css = `
[data-bh]{--bh-line:var(--dsw-alias-border-l2,rgba(127,127,127,.28));display:flex;flex-direction:column;gap:14px;padding:4px 2px 28px;font-size:13px;line-height:1.55}
[data-bh] .bh-card{border:1px solid var(--bh-line);border-radius:10px;padding:12px 14px}
[data-bh] .bh-row,[data-bh] .bh-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
[data-bh] .bh-row{padding:9px 0;border-top:1px dashed var(--bh-line)}
[data-bh] .bh-row:first-of-type{border-top:none}
[data-bh] .bh-label{flex:1 1 160px}
[data-bh] .bh-hint{flex-basis:100%;font-size:12px;opacity:.8}
[data-bh] .bh-badge{font-size:11px;padding:1px 6px;border-radius:20px;border:1px solid var(--bh-line)}
[data-bh] input[type=text],[data-bh] button{padding:5px 10px;border-radius:7px;border:1px solid var(--bh-line);background:transparent;color:inherit;font:inherit}
[data-bh] input[type=text]{width:125px}
[data-bh] button:enabled,[data-bh] input[type=checkbox]{cursor:pointer}
[data-bh] button:enabled:hover{background:rgba(127,127,127,.12)}
[data-bh] button:disabled{opacity:.5}
[data-bh] .bh-primary{border-color:#3a7d44;font-weight:600}
[data-bh] [role=alert],[data-bh] [role=status]{padding:8px 10px;border-radius:8px;background:rgba(127,127,127,.1)}
[data-bh] [role=alert]{background:rgba(176,65,62,.14)}
`;

    async function request(action, payload) {
      const res = await fetch("/dsh-bili-humanism/settings/" + action, {
        method: payload ? "POST" : "GET",
        cache: "no-store",
        ...(payload && {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (!data.ok) throw new Error("Settings unavailable");
      return data;
    }

    function Section() {
      const React = require("react");
      const h = React.createElement;
      const [state, setState] = React.useState(null);
      const [edits, setEdits] = React.useState({});
      const [busy, setBusy] = React.useState(true);
      const [armed, setArmed] = React.useState(false);
      const [message, setMessage] = React.useState(null);

      async function refresh(action = "state", values) {
        setBusy(true);
        setArmed(false);
        setMessage(null);
        let saved = false;
        try {
          if (action !== "state") {
            await request(action, action === "save" ? { values } : {});
            saved = true;
          }
          setState(await request("state"));
          setEdits({});
          if (saved)
            setMessage({
              role: "status",
              text: action === "save" ? "设置已保存。" : "已恢复本地配置。",
            });
        } catch {
          if (saved) setState(null);
          setMessage({
            role: "alert",
            text: saved
              ? "操作已完成，但未能读取新设置。请重新读取。"
              : action === "state"
                ? "无法读取设置，请确认当前宿主已启用设置页服务。"
                : "未能确认操作结果，请重新读取设置。",
          });
        } finally {
          setBusy(false);
        }
      }

      React.useEffect(() => {
        refresh();
      }, []);

      const edit = (key, value) => {
        setArmed(false);
        setMessage(null);
        setEdits((old) => ({ ...old, [key]: value }));
      };
      const reload = h(
        "button",
        { type: "button", disabled: busy, onClick: () => refresh() },
        "重新读取",
      );
      const notice = message && h("div", { role: message.role }, message.text);
      if (!state)
        return h("div", null, busy ? "正在读取设置…" : notice, reload);

      const { values, sources, file } = state;
      const form = { ...values, ...edits };
      const changes = {};
      let error;
      for (const [key, raw] of Object.entries(edits)) {
        let value = raw;
        if (key === "maxMediaSeconds" && raw === "") value = null;
        else if (key !== "enablePostViewingQuestions") {
          value = Number(raw);
          if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1)
            error =
              (key === "maxReadTokens" ? "阅读额度" : "时长上限") +
              "请填写正整数。";
        }
        if (value !== values[key]) changes[key] = value;
      }
      const dirty = Object.keys(changes).length > 0;
      const row = (key, label, control, hint) =>
        h(
          "div",
          { className: "bh-row", key },
          h("span", { className: "bh-label" }, label),
          control,
          h("span", { className: "bh-badge" }, source[sources[key]]),
          hint && h("div", { className: "bh-hint" }, hint),
        );
      const number = (key, label, hint, placeholder) =>
        row(
          key,
          label,
          h("input", {
            type: "text",
            inputMode: "numeric",
            name: key,
            "aria-label": label,
            value: form[key] ?? "",
            placeholder,
            disabled: busy,
            onChange: (e) => edit(key, e.target.value),
          }),
          hint,
        );
      const questions = "enablePostViewingQuestions";

      return h(
        "div",
        { "data-bh": "" },
        h("style", null, css),
        file.error &&
          h("div", { role: "alert" }, "部分设置无法读取，请检查当前配置。"),
        h(
          "div",
          { className: "bh-card" },
          h("strong", null, "阅读、抽帧与提问"),
          number(
            "maxReadTokens",
            "每份文字稿的阅读额度",
            "按文字的 UTF-8 字节数估算 token，每份稿件单独计算。",
          ),
          number(
            "maxMediaSeconds",
            "抽帧时长上限（秒）",
            "限制源视频时长，也适用于音频下载和语音识别。留空取消本项上限，其他本地预算仍生效。",
            "不限",
          ),
          row(
            questions,
            "观影后提问",
            h("input", {
              type: "checkbox",
              name: questions,
              "aria-label": "观影后提问",
              checked: form[questions],
              disabled: busy,
              onChange: (e) => edit(questions, e.target.checked),
            }),
            state.learningEnabled
              ? "开启后，每篇新信笺最多提一个问题。"
              : "人格学习已关闭，提问偏好暂不生效。",
          ),
        ),
        h(
          "div",
          { className: "bh-card" },
          h("strong", null, "账号写入（只读）"),
          ...writes.map(([key, label]) =>
            row(key, label, values[key] ? "已开启" : "已关闭"),
          ),
          h(
            "div",
            { className: "bh-hint" },
            "开关由本地配置控制。实际写入还需单独授权。",
          ),
        ),
        h(
          "div",
          { className: "bh-hint" },
          "只保存本次修改的偏好。恢复时会清除当前 profile 的全部设置页偏好。",
        ),
        state.restart.includes(questions) &&
          h("div", { role: "status" }, "请重载插件以应用新的提问偏好。"),
        error && h("div", { role: "alert" }, error),
        notice,
        h(
          "div",
          { className: "bh-actions" },
          h(
            "button",
            {
              type: "button",
              className: "bh-primary",
              disabled: busy || !dirty || !!error,
              onClick: () => refresh("save", changes),
            },
            "保存设置",
          ),
          h(
            "button",
            {
              type: "button",
              disabled: busy || !file.exists,
              onClick: () => (armed ? refresh("clear") : setArmed(true)),
            },
            armed ? "确认恢复本地配置" : "恢复本地配置",
          ),
          reload,
        ),
      );
    }

    function apply(ctx) {
      let slots;
      try {
        slots = ctx.get?.("slots");
      } catch {
        // A host may reject lookups for services it does not provide.
        return;
      }
      if (
        typeof slots?.inject !== "function" ||
        typeof slots.register !== "function"
      )
        return;
      slots.inject("settings.section", () =>
        slots.register(
          {
            name: "settings.section",
            id: "bili-humanism",
            order: 54,
            label: () => "B站内容学习",
          },
          Section,
        ),
      );
    }

    return { apply, inject: [] };
  },
});
