import {describe, expect, it} from "vitest";
import {
    describeCustomRule,
    findCustomRuleError,
    isValidRegex,
    normalizeCustomRuleItem,
    normalizeCustomRuleList,
    MAX_RULE_DEPTH,
} from "../src/web/config/customRuleValidate.ts";

/**
 * 自定义规则规范化
 *
 * UI 保存与 AI 回填共用这一套校验；这里锁住默认值补齐、中文报错、
 * 以及「保存通过 == 运行时可求值」所依赖的字段/操作符/深度检查。
 */

const cond = (field: string, op: string, value = "x") => ({kind: "condition", field, op, value});
const group = (logic: string, children: unknown[]) => ({kind: "group", logic, children});

describe("normalizeCustomRuleItem", () => {
    it("补齐缺省值：status 默认 true、name 默认序号、scope 默认视频、action 默认屏蔽", () => {
        const result = normalizeCustomRuleItem({root: group("and", [cond("videoTitle", "contains")])}, 0);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.status).toBe(true);
        expect(result.value.name).toBe("规则1");
        expect(result.value.scope).toBe("video");
        expect(result.value.action).toBe("block");
    });

    it("非法 scope / action 回落到合法值而不是报错", () => {
        const result = normalizeCustomRuleItem({
            scope: "live", action: "delete", root: group("and", [cond("videoTitle", "contains")]),
        }, 1);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.scope).toBe("video");
        expect(result.value.action).toBe("block");
    });

    it("mark 且有 label 时保留 label，空白 label 不保留", () => {
        const withLabel = normalizeCustomRuleItem({
            action: "mark", label: " 营销号 ", root: group("and", [cond("videoTitle", "contains")]),
        }, 0);
        expect(withLabel.ok && withLabel.value.label).toBe("营销号");

        const blank = normalizeCustomRuleItem({
            action: "mark", label: "   ", root: group("and", [cond("videoTitle", "contains")]),
        }, 0);
        expect(blank.ok && blank.value.label).toBeUndefined();
    });

    it("root 必须是 group", () => {
        const result = normalizeCustomRuleItem({root: cond("videoTitle", "contains")}, 0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("root");
    });

    it("字段不属于作用域时报中文错误", () => {
        const result = normalizeCustomRuleItem({
            scope: "video", root: group("and", [cond("commentContent", "contains")]),
        }, 2);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("第 3 条");
        expect(result.error).toContain("视频作用域");
    });

    it("操作符不适用于字段类型时报错", () => {
        const result = normalizeCustomRuleItem({root: group("and", [cond("upUid", "contains")])}, 0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("不支持操作符");
    });

    it("数字字段的匹配值必须是数字", () => {
        const result = normalizeCustomRuleItem({root: group("and", [cond("duration", "gt", "很长")])}, 0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("不是数字");
    });

    it("正则必须可编译", () => {
        const result = normalizeCustomRuleItem({root: group("and", [cond("videoTitle", "regex", "([")])}, 0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("正则");
    });

    it("等值类操作符的值为空时报错", () => {
        const result = normalizeCustomRuleItem({root: group("and", [cond("videoTitle", "eq", "  ")])}, 0);
        expect(result.ok).toBe(false);
    });

    it("超过深度上限时报错", () => {
        let node: unknown = cond("videoTitle", "contains");
        // root 记 0 层，因此再加 MAX_RULE_DEPTH+1 层才越界
        for (let i = 0; i <= MAX_RULE_DEPTH + 1; i++) {
            node = group("and", [node]);
        }
        const result = normalizeCustomRuleItem({root: node}, 0);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.error).toContain("嵌套层级");
    });

    it("非组只保留第一个子节点", () => {
        const result = normalizeCustomRuleItem({
            root: group("and", [group("not", [cond("videoTitle", "contains", "a"), cond("upName", "eq", "b")])]),
        }, 0);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const root = result.value.root;
        const notGroup = root.children[0];
        expect(notGroup.kind).toBe("group");
        if (notGroup.kind !== "group") return;
        expect(notGroup.children).toHaveLength(1);
    });
});

describe("normalizeCustomRuleList", () => {
    it("非数组直接报错", () => {
        expect(normalizeCustomRuleList({}).ok).toBe(false);
        expect(normalizeCustomRuleList(null).ok).toBe(false);
    });

    it("空数组合法", () => {
        const result = normalizeCustomRuleList([]);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value).toEqual([]);
    });

    it("返回全新对象（不回写入参）", () => {
        const raw = [{root: group("and", [cond("videoTitle", "contains", "a")])}];
        const result = normalizeCustomRuleList(raw);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value[0]).not.toBe(raw[0]);
    });
});

describe("findCustomRuleError", () => {
    it("合法返回 null", () => {
        expect(findCustomRuleError([{root: group("and", [cond("videoTitle", "contains", "a")])}])).toBeNull();
    });

    it("非法返回第一条错误", () => {
        expect(findCustomRuleError([{root: group("and", [cond("nope", "eq", "a")])}])).toContain("字段");
    });
});

describe("isValidRegex", () => {
    it("合法/非法/超长", () => {
        expect(isValidRegex("^a+$")).toBe(true);
        expect(isValidRegex("([")).toBe(false);
        expect(isValidRegex("a".repeat(201))).toBe(false);
    });
});

describe("describeCustomRule", () => {
    it("生成「当 …，则 …」句子", () => {
        const result = normalizeCustomRuleItem({
            name: "营销", action: "block", root: group("and", [cond("videoTitle", "contains", "营销")]),
        }, 0);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(describeCustomRule(result.value)).toBe("当 [视频标题] [包含] [营销] ，则 屏蔽");
    });

    it("嵌套组加括号，非组写「非(...)」", () => {
        const result = normalizeCustomRuleItem({
            action: "block",
            root: group("and", [
                cond("videoTitle", "contains", "a"),
                group("or", [cond("upName", "eq", "b"), cond("upName", "eq", "c")]),
            ]),
        }, 0);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const text = describeCustomRule(result.value);
        expect(text).toContain("(");
        expect(text).toContain(" 或 ");

        const notResult = normalizeCustomRuleItem({
            action: "block", root: group("not", [cond("videoTitle", "contains", "a")]),
        }, 0);
        expect(notResult.ok).toBe(true);
        if (!notResult.ok) return;
        expect(describeCustomRule(notResult.value)).toContain("非(");
    });

    it("mark 动作显示角标文案", () => {
        const result = normalizeCustomRuleItem({
            action: "mark", label: "广告", root: group("and", [cond("videoTitle", "contains", "a")]),
        }, 0);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(describeCustomRule(result.value)).toContain("标记「广告」");
    });
});
