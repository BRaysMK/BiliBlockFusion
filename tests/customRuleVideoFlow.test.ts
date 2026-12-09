import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

/**
 * 自定义规则接入视频链路
 *
 * 覆盖三段：同步阶段 allow/mark/block、深度阶段 allow 撤标与 block 优先、
 * 以及白名单依然高于自定义 allow。
 */

const gmStore = new Map<string, unknown>();

const stubGlobals = (): void => {
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        gmStore.has(key) ? gmStore.get(key) : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        gmStore.set(key, value);
    });
};

const cond = (field: string, op: string, value: string) => ({kind: "condition" as const, field, op, value});
const group = (logic: "and" | "or" | "not", children: unknown[]) => ({kind: "group" as const, logic, children});
const rule = (action: string, root: unknown, extra: Record<string, unknown> = {}) => ({
    status: true, name: `${action}-规则`, scope: "video", action, root, ...extra
});

const setRules = async (rules: unknown[]): Promise<void> => {
    gmStore.set("custom_rule_list_gm", rules);
    gmStore.set("is_custom_rule_enabled_gm", true);
    const engine = await import("../src/web/domain/shielding/customRules.ts");
    engine.invalidateCustomRuleCache();
};

beforeEach(() => {
    gmStore.clear();
    stubGlobals();
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe("同步阶段", () => {
    it("标题包含 → 屏蔽，并标记为自定义规则", async () => {
        await setRules([rule("block", group("and", [cond("videoTitle", "contains", "营销")]))]);
        const {shieldingVideo} = await import("../src/web/domain/shielding/video.ts");
        const res = shieldingVideo({title: "营销号视频", name: "UP", uid: 1});
        expect(res.state).toBe(true);
        expect(res.type).toBe("自定义规则");
    });

    it("自定义 allow 压过内置标题规则", async () => {
        gmStore.set("title", ["营销"]);
        await setRules([rule("allow", group("and", [cond("upUid", "eq", "123")]))]);
        const {shieldingVideo} = await import("../src/web/domain/shielding/video.ts");
        const res = shieldingVideo({title: "营销号视频", name: "UP", uid: 123});
        expect(res.state).toBe(false);
        expect(res.action).toBe("allow");
    });

    it("uid 白名单高于自定义 block", async () => {
        gmStore.set("precise_uid_white", [123]);
        await setRules([rule("block", group("and", [cond("videoTitle", "contains", "营销")]))]);
        const {shieldingVideo} = await import("../src/web/domain/shielding/video.ts");
        const res = shieldingVideo({title: "营销号视频", name: "UP", uid: 123});
        expect(res.state).toBe(false);
        expect(res.action).toBeUndefined();
    });

    it("自定义 block 压过自定义 mark", async () => {
        await setRules([
            rule("mark", group("and", [cond("videoTitle", "contains", "营销")]), {label: "角标"}),
            rule("block", group("and", [cond("videoTitle", "contains", "营销")])),
        ]);
        const {shieldingVideo} = await import("../src/web/domain/shielding/video.ts");
        expect(shieldingVideo({title: "营销", name: "UP", uid: 1}).state).toBe(true);
    });

    it("仅 mark 时返回 state=false + action=mark，内置规则命中则改判屏蔽", async () => {
        await setRules([rule("mark", group("and", [cond("videoTitle", "contains", "vlog")]), {label: "日常"})]);
        const {shieldingVideo} = await import("../src/web/domain/shielding/video.ts");
        const markRes = shieldingVideo({title: "我的 vlog", name: "UP", uid: 1});
        expect(markRes.state).toBe(false);
        expect(markRes.action).toBe("mark");
        expect(markRes.matching).toBe("日常");

        gmStore.set("title", ["vlog"]);
        const blockRes = shieldingVideo({title: "我的 vlog", name: "UP", uid: 1});
        expect(blockRes.state).toBe(true);
        expect(blockRes.action).toBeUndefined();
    });
});

describe("DOM 阶段", () => {
    it("mark 在卡片上打角标，且不阻止异步深度检查", async () => {
        await setRules([rule("mark", group("and", [cond("videoTitle", "contains", "vlog")]), {label: "日常"})]);
        const {default: videoShielding} = await import("../src/web/domain/shielding/video.ts");
        const el = document.createElement("div");
        document.body.appendChild(el);
        // 没有 bv → 深度阶段直接返回，但同步 mark 已落盘
        await videoShielding.shieldingVideoDecorated({title: "我的 vlog", name: "UP", uid: 1, el}).catch(() => undefined);
        expect(el.querySelector(".gz_custom_mark")?.textContent).toBe("日常");
    });

    it("allow 不会被同步阶段画的旧角标残留", async () => {
        await setRules([rule("allow", group("and", [cond("videoTitle", "contains", "教程")]))]);
        const {default: videoShielding} = await import("../src/web/domain/shielding/video.ts");
        const el = document.createElement("div");
        // 预置一个旧标记，模拟规则改动前的残留
        const oldMark = document.createElement("div");
        oldMark.className = "gz_custom_mark";
        oldMark.textContent = "旧标记";
        el.appendChild(oldMark);
        document.body.appendChild(el);
        await videoShielding.shieldingVideoDecorated({title: "教程视频", name: "UP", uid: 1, el}).catch(() => undefined);
        expect(el.querySelector(".gz_custom_mark")).toBeNull();
    });
});

describe("深度阶段", () => {
    const deepResult = (overrides: Record<string, any> = {}) => ({
        tags: ["日常"],
        userInfo: {
            uid: 42, name: "UP", follower: 100, is_senior_member: false,
            current_level: 3, sex: "男", sign: "普通签名", pendant: {name: "无"},
            archive_count: 10, vip: {type: 0}, ...overrides.userInfo,
        },
        videoInfo: {
            dimension: {width: 1920, height: 1080}, copyright: 1, is_upower_exclusive: false,
            following: false, like: 100, view: 1000, danmaku: 1, reply: 1,
            favorite: 1, coin: 1, share: 1, pubdate: 1700000000, desc: "普通简介",
            ...overrides.videoInfo,
        },
        ...overrides,
    });

    const runDeep = async (result: any) => {
        gmStore.set("is_disable_net_requests_bv_video_info", true);
        await import("../src/web/domain/shielding/video.ts");
        const {eventEmitter} = await import("../src/web/core/EventEmitter.ts");
        const {videoCacheManager} = await import("../src/web/core/cache/videoCacheManager.ts");
        vi.spyOn(videoCacheManager, "find").mockResolvedValue(result);
        const sendSpy = vi.spyOn(eventEmitter, "send");
        const el = document.createElement("div");
        document.body.appendChild(el);
        eventEmitter.emitAsync("event:检查其他视频参数", {bv: `BV${Math.random().toString(36).slice(2, 8)}`, title: "标题", name: "UP", el}, "remove");
        await new Promise(resolve => setTimeout(resolve, 200));
        return {calls: sendSpy.mock.calls, el};
    };

    it("深度 allow 撤掉同步阶段画的角标且不屏蔽", async () => {
        await setRules([rule("allow", group("and", [cond("follower", "lt", "1000")]))]);
        const {calls, el} = await runDeep(deepResult());
        const shieldCall = calls.find(([name]) => name === "event-屏蔽视频元素");
        expect(shieldCall).toBeUndefined();
        expect(el.querySelector(".gz_custom_mark")).toBeNull();
    });

    it("深度 block 优先于同步 mark", async () => {
        await setRules([
            rule("mark", group("and", [cond("videoTitle", "contains", "标题")]), {label: "同步标记"}),
            rule("block", group("and", [cond("follower", "lt", "1000")])),
        ]);
        const {calls} = await runDeep(deepResult());
        const shieldCall = calls.find(([name]) => name === "event-屏蔽视频元素");
        expect(shieldCall).toBeDefined();
        expect((shieldCall![1] as any).res.type).toBe("自定义规则");
    });

    it("深度 mark：内置规则未命中时打出深度字段判定的角标", async () => {
        await setRules([rule("mark", group("and", [cond("follower", "lt", "1000")]), {label: "小UP"})]);
        const {calls, el} = await runDeep(deepResult());
        expect(calls.find(([name]) => name === "event-屏蔽视频元素")).toBeUndefined();
        expect(el.querySelector(".gz_custom_mark")?.textContent).toBe("小UP");
    });
});
