import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

/**
 * 高级自定义规则引擎
 *
 * 这些用例锁住三件容易回归的事：逻辑组语义（尤其 not 只取第一个子节点）、
 * 冲突优先级（allow > block > mark，且与规则顺序无关）、缺失字段不命中。
 */

const gmStore = new Map<string, unknown>();

const stubGm = (): void => {
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        gmStore.has(key) ? gmStore.get(key) : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        gmStore.set(key, value);
    });
};

/** 条件简写 */
const cond = (field: string, op: string, value: string) => ({kind: "condition" as const, field, op, value});
const group = (logic: "and" | "or" | "not", children: unknown[]) => ({kind: "group" as const, logic, children});
const rule = (action: string, root: unknown, extra: Record<string, unknown> = {}) => ({
    status: true, name: `${action}-rule`, scope: "video", action, root, ...extra
});

const loadEngine = async () => {
    vi.resetModules();
    return import("../src/web/domain/shielding/customRules.ts");
};

const setRules = async (rules: unknown[], enabled = true): Promise<void> => {
    gmStore.set("custom_rule_list_gm", rules);
    gmStore.set("is_custom_rule_enabled_gm", enabled);
    const engine = await loadEngine();
    engine.invalidateCustomRuleCache();
};

beforeEach(() => {
    gmStore.clear();
    stubGm();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("逻辑组", () => {
    it("and：全部子条件命中才命中", async () => {
        await setRules([rule("block", group("and", [
            cond("videoTitle", "contains", "营销"),
            cond("upName", "eq", "某UP"),
        ]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销号", upName: "某UP"}).decision).toBe("block");
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销号", upName: "别人"}).decision).toBe(null);
    });

    it("or：任一子条件命中即命中", async () => {
        await setRules([rule("block", group("or", [
            cond("videoTitle", "contains", "营销"),
            cond("upName", "eq", "某UP"),
        ]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "无关", upName: "某UP"}).decision).toBe("block");
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "无关", upName: "别人"}).decision).toBe(null);
    });

    it("not：只取第一个子节点并取反", async () => {
        await setRules([rule("block", group("not", [
            cond("videoTitle", "contains", "教程"),
            cond("upName", "eq", "不该被求值"),
        ]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "娱乐", upName: "别人"}).decision).toBe("block");
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "教程", upName: "别人"}).decision).toBe(null);
    });

    it("嵌套：a 且 (b 或 c)", async () => {
        await setRules([rule("block", group("and", [
            cond("videoTitle", "contains", "原神"),
            group("or", [cond("upName", "eq", "甲"), cond("upName", "eq", "乙")]),
        ]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "原神攻略", upName: "乙"}).decision).toBe("block");
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "原神攻略", upName: "丙"}).decision).toBe(null);
    });

    it("空 and 组为真、空 or 组为假、空 not 组为假", async () => {
        await setRules([
            rule("block", group("and", []), {name: "空且"}),
        ]);
        let engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {}).decision).toBe("block");

        await setRules([rule("block", group("or", []))]);
        engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {}).decision).toBe(null);

        await setRules([rule("block", group("not", []))]);
        engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {}).decision).toBe(null);
    });
});

describe("操作符", () => {
    const run = async (field: string, op: string, value: string, data: Record<string, unknown>) => {
        await setRules([rule("block", group("and", [cond(field, op, value)]))]);
        const engine = await loadEngine();
        return engine.evaluateCustomRules("video", "deep", data).decision === "block";
    };

    it("contains 忽略大小写", async () => {
        expect(await run("videoTitle", "contains", "VLOG", {videoTitle: "my vlog"})).toBe(true);
    });

    it("regex 按 JS 正则", async () => {
        expect(await run("videoTitle", "regex", "^\\d+集", {videoTitle: "12集全"})).toBe(true);
        expect(await run("videoTitle", "regex", "^\\d+集", {videoTitle: "全12集"})).toBe(false);
    });

    it("非法正则不命中且不抛错", async () => {
        expect(await run("videoTitle", "regex", "([", {videoTitle: "任意"})).toBe(false);
    });

    it("number 的 gt/lt/gte/lte", async () => {
        expect(await run("duration", "gt", "60", {duration: 61})).toBe(true);
        expect(await run("duration", "gt", "60", {duration: 60})).toBe(false);
        expect(await run("duration", "gte", "60", {duration: 60})).toBe(true);
        expect(await run("duration", "lt", "60", {duration: 59})).toBe(true);
        expect(await run("duration", "lte", "60", {duration: 60})).toBe(true);
    });

    it("数字字段收到非数字值不命中", async () => {
        expect(await run("duration", "gt", "60", {duration: "abc"})).toBe(false);
    });

    it("in 支持中英文逗号与换行", async () => {
        expect(await run("upName", "in", "甲,乙，丙\n丁", {upName: "丙"})).toBe(true);
        expect(await run("upName", "in", "甲,乙", {upName: "戊"})).toBe(false);
    });

    it("string[] 的 contains 任一元素命中即可", async () => {
        expect(await run("tags", "contains", "广告", {tags: ["日常", "广告合作"]})).toBe(true);
        expect(await run("tags", "in", "游戏,广告", {tags: ["广告"]})).toBe(true);
    });

    it("enum 的 eq 用字符串比较", async () => {
        expect(await run("sex", "eq", "女", {sex: "女"})).toBe(true);
        expect(await run("sex", "eq", "女", {sex: "男"})).toBe(false);
    });

    it("boolean 的 eq 支持 true 字面量", async () => {
        expect(await run("following", "eq", "true", {following: true})).toBe(true);
        expect(await run("following", "eq", "true", {following: false})).toBe(false);
    });
});

describe("缺失字段", () => {
    it("字段缺失时 neq 也不命中（防止数据缺失被当成命中）", async () => {
        await setRules([rule("block", group("and", [cond("videoDesc", "neq", "广告")]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "deep", {}).decision).toBe(null);
    });

    it("空字符串、空数组同样视为缺失", async () => {
        await setRules([rule("block", group("and", [cond("videoDesc", "contains", "a")]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "deep", {videoDesc: ""}).decision).toBe(null);
        await setRules([rule("block", group("and", [cond("tags", "contains", "a")]))]);
        const engine2 = await loadEngine();
        expect(engine2.evaluateCustomRules("video", "deep", {tags: []}).decision).toBe(null);
    });

    it("未知字段不命中", async () => {
        await setRules([rule("block", group("and", [cond("notAField", "eq", "x")]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {notAField: "x"}).decision).toBe(null);
    });
});

describe("阶段与作用域", () => {
    it("sync 阶段跳过引用深度字段的规则", async () => {
        await setRules([rule("block", group("and", [
            cond("videoTitle", "contains", "营销"),
            cond("follower", "lt", "1000"),
        ]))]);
        const engine = await loadEngine();
        // 同步阶段数据里没有 follower，规则整条跳过，不能只凭标题命中
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe(null);
        expect(engine.evaluateCustomRules("video", "deep", {videoTitle: "营销", follower: 10}).decision).toBe("block");
    });

    it("作用域不匹配不求值", async () => {
        await setRules([rule("block", group("and", [cond("videoTitle", "contains", "营销")]))]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("comment", "deep", {videoTitle: "营销"}).decision).toBe(null);
    });

    it("停用的规则不求值", async () => {
        await setRules([{...rule("block", group("and", [cond("videoTitle", "contains", "营销")])), status: false}]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe(null);
    });

    it("总开关关闭时全部规则失效", async () => {
        await setRules([rule("block", group("and", [cond("videoTitle", "contains", "营销")]))], false);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe(null);
    });
});

describe("冲突优先级", () => {
    it("allow 压过 block 与 mark，与规则顺序无关", async () => {
        const markRule = rule("mark", group("and", [cond("videoTitle", "contains", "营销")]), {label: "营销号"});
        const blockRule = rule("block", group("and", [cond("videoTitle", "contains", "营销")]));
        const allowRule = rule("allow", group("and", [cond("upName", "eq", "收藏夹")]));

        // 故意把 allow 放在最后，验证不是先到先得
        await setRules([blockRule, markRule, allowRule]);
        const engine = await loadEngine();
        const outcome = engine.evaluateCustomRules("video", "sync", {videoTitle: "营销标题", upName: "收藏夹"});
        expect(outcome.decision).toBe("allow");
    });

    it("block 压过 mark", async () => {
        await setRules([
            rule("mark", group("and", [cond("videoTitle", "contains", "营销")]), {label: "营销号"}),
            rule("block", group("and", [cond("videoTitle", "contains", "营销")])),
        ]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe("block");
    });

    it("mark 返回 label，缺省回退到规则名", async () => {
        await setRules([rule("mark", group("and", [cond("videoTitle", "contains", "营销")]), {name: "标记A"})]);
        let engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).label).toBe("标记A");

        await setRules([rule("mark", group("and", [cond("videoTitle", "contains", "营销")]), {name: "标记A", label: "角标B"})]);
        engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).label).toBe("角标B");
    });

    it("同优先级取列表靠前的规则", async () => {
        await setRules([
            rule("block", group("and", [cond("videoTitle", "contains", "营销")]), {name: "第一条"}),
            rule("block", group("and", [cond("videoTitle", "contains", "营销")]), {name: "第二条"}),
        ]);
        const engine = await loadEngine();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).ruleName).toBe("第一条");
    });
});

describe("健壮性", () => {
    it("超过深度上限的组返回 false 而不是抛错", async () => {
        let node: Record<string, unknown> = cond("videoTitle", "contains", "营销");
        for (let i = 0; i < 10; i++) {
            node = group("and", [node]);
        }
        await setRules([rule("block", node)]);
        const engine = await loadEngine();
        expect(() => engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"})).not.toThrow();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe(null);
    });

    it("坏数据（null / 非对象）不抛错", async () => {
        await setRules([null, rule("block", group("and", [null, "x"]))]);
        const engine = await loadEngine();
        expect(() => engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"})).not.toThrow();
    });

    it("GM 里的值不是数组时当作空规则列表", async () => {
        gmStore.set("custom_rule_list_gm", "not-an-array");
        gmStore.set("is_custom_rule_enabled_gm", true);
        const engine = await loadEngine();
        engine.invalidateCustomRuleCache();
        expect(engine.evaluateCustomRules("video", "sync", {videoTitle: "营销"}).decision).toBe(null);
    });
});
