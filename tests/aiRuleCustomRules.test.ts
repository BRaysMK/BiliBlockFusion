import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

/**
 * AI 回填高级自定义规则
 *
 * 与 UI 共用 normalizeCustomRuleList：预览阶段通过就等于运行时可求值。
 * 这里锁住「合法载荷能预览、非法载荷在预览阶段被拦下、Prompt 含字段表」。
 */

const gmStore = new Map<string, unknown>();

const stubGm = (): void => {
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        gmStore.has(key) ? gmStore.get(key) : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        gmStore.set(key, value);
    });
    vi.stubGlobal("GM_deleteValue", (key: string): void => {
        gmStore.delete(key);
    });
};

const load = async () => (await import("../src/web/core/util/aiRuleUtil.ts")).default;

const cond = (field: string, op: string, value = "x") => ({kind: "condition", field, op, value});
const group = (logic: string, children: unknown[]) => ({kind: "group", logic, children});
const validRule = {
    status: true,
    name: "营销内容",
    scope: "video",
    action: "block",
    root: group("and", [cond("videoTitle", "contains", "营销")]),
};

beforeEach(() => {
    gmStore.clear();
    stubGm();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe("buildPlan：customRules 设置项", () => {
    it("合法规则树进入预览且被规范化", async () => {
        const util = await load();
        const plan = util.buildPlan({version: 1, set: {custom_rule_list_gm: [validRule]}});
        expect(plan.errors).toEqual([]);
        expect(plan.changes).toHaveLength(1);
        expect(plan.changes[0].key).toBe("custom_rule_list_gm");
        expect(plan.changes[0].effective).toBe(true);
        const after = plan.changes[0].after as any[];
        expect(after[0].name).toBe("营销内容");
        expect(after[0].root.children[0].field).toBe("videoTitle");
    });

    it("空根组被拒绝（避免变成无条件屏蔽）", async () => {
        const util = await load();
        const plan = util.buildPlan({
            version: 1, set: {custom_rule_list_gm: [{...validRule, root: group("and", [])}]},
        });
        expect(plan.errors.join("")).toContain("至少要有一个条件");
    });

    it("未知字段被拒绝", async () => {
        const util = await load();
        const plan = util.buildPlan({
            version: 1,
            set: {custom_rule_list_gm: [{...validRule, root: group("and", [cond("noSuchField", "eq")])}]},
        });
        expect(plan.errors.length).toBeGreaterThan(0);
        expect(plan.errors.join("")).toContain("字段");
    });

    it("操作符与字段类型不匹配被拒绝", async () => {
        const util = await load();
        const plan = util.buildPlan({
            version: 1,
            set: {custom_rule_list_gm: [{...validRule, root: group("and", [cond("upUid", "contains")])}]},
        });
        expect(plan.errors.join("")).toContain("不支持操作符");
    });

    it("评论作用域字段用在视频规则里被拒绝", async () => {
        const util = await load();
        const plan = util.buildPlan({
            version: 1,
            set: {custom_rule_list_gm: [{...validRule, root: group("and", [cond("commentContent", "contains")])}]},
        });
        expect(plan.errors.join("")).toContain("视频作用域");
    });

    it("总开关是布尔设置项，默认 true", async () => {
        const util = await load();
        const plan = util.buildPlan({version: 1, set: {is_custom_rule_enabled_gm: false}});
        expect(plan.errors).toEqual([]);
        expect(plan.changes[0].after).toBe(false);
    });

    it("add / remove 不接受设置项", async () => {
        const util = await load();
        const plan = util.buildPlan({version: 1, add: {custom_rule_list_gm: []}});
        expect(plan.errors.join("")).toContain("设置项");
    });
});

describe("applyPlan：写入后可被 getter 读到", () => {
    it("应用后 getCustomRuleListGm 返回规范化后的规则", async () => {
        const util = await load();
        const plan = util.buildPlan({version: 1, set: {custom_rule_list_gm: [validRule]}});
        util.applyPlan(plan);
        const mod = await import("../src/web/state/localMKData.ts");
        const rules = mod.getCustomRuleListGm();
        expect(rules).toHaveLength(1);
        expect(rules[0].name).toBe("营销内容");
        expect(mod.isCustomRuleEnabledGm()).toBe(true);
    });
});

describe("Prompt 覆盖", () => {
    it("包含自定义规则章节、字段 key、操作符与优先级说明", async () => {
        const util = await load();
        const prompt = util.buildPrompt({includeCurrent: false, requirement: ""});
        expect(prompt).toContain("# 高级自定义规则（custom_rule_list_gm）");
        expect(prompt).toContain("`videoTitle`");
        expect(prompt).toContain("`follower`");
        expect(prompt).toContain("`commentContent`");
        expect(prompt).toContain("`contains`");
        expect(prompt).toContain("`gte`");
        expect(prompt).toContain("`allow`");
        expect(prompt).toContain("`block`");
        expect(prompt).toContain("`mark`");
        expect(prompt).toContain("uid 白名单高于一切");
    });

    it("两个新设置键都出现在 Prompt 里", async () => {
        const util = await load();
        const prompt = util.buildPrompt({includeCurrent: false, requirement: ""});
        expect(prompt).toContain("`custom_rule_list_gm`");
        expect(prompt).toContain("`is_custom_rule_enabled_gm`");
    });
});
