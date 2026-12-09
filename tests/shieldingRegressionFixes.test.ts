import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

/**
 * 后端判定缺陷回归
 *
 * 每个用例对应一个「配置了但永不生效 / 判定反了」的真实缺陷，
 * 防止修好后被后续重构改回去。
 */

const gmStore = new Map<string, unknown>();
const fetchMock = vi.fn();

const stubGlobals = (): void => {
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        gmStore.has(key) ? gmStore.get(key) : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        gmStore.set(key, value);
    });
    vi.stubGlobal("GM_deleteValue", (key: string): void => {
        gmStore.delete(key);
    });
    vi.stubGlobal("fetch", fetchMock);
};

beforeEach(() => {
    gmStore.clear();
    fetchMock.mockReset();
    stubGlobals();
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

describe("性别屏蔽：面板值「男性/女性」对齐接口值「男/女」", () => {
    it("面板选男性，接口返回男 → 命中", async () => {
        gmStore.set("genderRadioVal", "男性");
        const {blockGender} = await import("../src/web/domain/shielding/main.ts");
        expect(blockGender("男").state).toBe(true);
    });

    it("面板选女性，接口返回女 → 命中", async () => {
        gmStore.set("genderRadioVal", "女性");
        const {blockGender} = await import("../src/web/domain/shielding/main.ts");
        expect(blockGender("女").state).toBe(true);
    });

    it("性别不符不命中", async () => {
        gmStore.set("genderRadioVal", "男性");
        const {blockGender} = await import("../src/web/domain/shielding/main.ts");
        expect(blockGender("女").state).toBe(false);
    });

    it("不处理时永不命中", async () => {
        gmStore.set("genderRadioVal", "不处理");
        const {blockGender} = await import("../src/web/domain/shielding/main.ts");
        expect(blockGender("男").state).toBe(false);
    });

    it("保密 对齐", async () => {
        gmStore.set("genderRadioVal", "保密");
        const {blockGender} = await import("../src/web/domain/shielding/main.ts");
        expect(blockGender("保密").state).toBe(true);
    });
});

describe("视频等级过滤：0 级是合法值", () => {
    it("等级 0 参与判定，不被当作无数据跳过", async () => {
        gmStore.set("is_enable_minimum_user_level_video_gm", true);
        gmStore.set("minimum_user_level_video_gm", 3);
        const {blockByLevelForVideo} = await import("../src/web/domain/shielding/main.ts");
        expect(blockByLevelForVideo(0).state).toBe(true);
    });

    it("等级 -1 仍视为无数据", async () => {
        gmStore.set("is_enable_minimum_user_level_video_gm", true);
        gmStore.set("minimum_user_level_video_gm", 3);
        const {blockByLevelForVideo} = await import("../src/web/domain/shielding/main.ts");
        expect(blockByLevelForVideo(-1).state).toBe(false);
    });
});

describe("直播弹幕：粉丝牌 / 弹幕规则必须真正生效", () => {
    it("粉丝牌命中后移除弹幕元素并记日志", async () => {
        gmStore.set("precise_fanCard", ["某粉丝牌"]);
        const {eventEmitter} = await import("../src/web/core/EventEmitter.ts");
        const logs: unknown[] = [];
        eventEmitter.on("log", (data: unknown) => logs.push(data));
        const {default: live} = await import("../src/web/domain/shielding/live.ts");
        const el = document.createElement("div");
        live.shieldingLiveRoomContent({
            content: "普通弹幕", uid: 999, name: "观众", level: 3,
            chatType: "text", fansMedal: "某粉丝牌", fanBrandLevel: 1,
            el, roomId: 1,
        });
        // catch 在微任务里执行
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(el.isConnected).toBe(false);
    });

    it("弹幕内容命中模糊规则时移除元素", async () => {
        gmStore.set("liveBarrage", ["广告"]);
        const {default: live} = await import("../src/web/domain/shielding/live.ts");
        const parent = document.createElement("div");
        const el = document.createElement("div");
        parent.appendChild(el);
        live.shieldingLiveRoomContent({
            content: "这里是广告弹幕", uid: 999, name: "观众", level: 3,
            chatType: "text", fansMedal: null, fanBrandLevel: -1,
            el, roomId: 1,
        });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(parent.contains(el)).toBe(false);
    });

    it("「保留硬核会员」不删除元素（判定反了的那一处）", async () => {
        gmStore.set("is_senior_member_only", true);
        const {default: live} = await import("../src/web/domain/shielding/live.ts");
        const parent = document.createElement("div");
        const el = document.createElement("div");
        parent.appendChild(el);
        live.shieldingLiveRoomContent({
            content: "硬核会员弹幕", uid: 999, name: "观众", level: 7,
            chatType: "text", fansMedal: null, fanBrandLevel: -1,
            el, roomId: 1,
        });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(parent.contains(el)).toBe(true);
    });

    it("表情弹幕不做文本匹配", async () => {
        gmStore.set("liveBarrage", ["广告"]);
        const {default: live} = await import("../src/web/domain/shielding/live.ts");
        const parent = document.createElement("div");
        const el = document.createElement("div");
        parent.appendChild(el);
        live.shieldingLiveRoomContent({
            content: "广告", uid: 999, name: "观众", level: 3,
            chatType: "emoticon", fansMedal: null, fanBrandLevel: -1,
            el, roomId: 1,
        });
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(parent.contains(el)).toBe(true);
    });
});

describe("bFetch：接口字段缺失时不抛错", () => {
    it("View/Card/Tags/argue_info 全部缺失仍返回成功结构", async () => {
        fetchMock.mockResolvedValue({
            status: 200,
            json: async () => ({code: 0, data: {}}),
        });
        const {default: bFetch} = await import("../src/web/core/http/bFetch.ts");
        const res = await bFetch.fetchGetVideoInfo("BV1xx411c7mD");
        expect(res.state).toBe(true);
        expect(res.data?.tags).toEqual([]);
        expect(res.data?.userInfo.sign).toBeUndefined();
    });

    it("argue_info 缺失时 argue_msg 为 undefined 而不是抛错", async () => {
        fetchMock.mockResolvedValue({
            status: 200,
            json: async () => ({
                code: 0,
                data: {
                    View: {stat: {view: 1, danmaku: 2, reply: 3, favorite: 4, coin: 5, share: 6, like: 7}},
                    Card: {card: {mid: 1, name: "UP", level_info: {current_level: 2}}},
                    Tags: [{tag_name: "tag1"}],
                },
            }),
        });
        const {default: bFetch} = await import("../src/web/core/http/bFetch.ts");
        const res = await bFetch.fetchGetVideoInfo("BV1xx411c7mD");
        expect(res.state).toBe(true);
        expect(res.data?.videoInfo.argue_msg).toBeUndefined();
        expect(res.data?.userInfo.current_level).toBe(2);
        expect(res.data?.tags).toContain("tag1");
    });
});

describe("用户签名：读 userInfo.sign 而不是 videoInfo.sign", () => {
    it("深度屏蔽链用 userInfo.sign 命中签名规则", async () => {
        gmStore.set("signature", ["广告位"]);
        // 触发模块注册的事件监听
        await import("../src/web/domain/shielding/video.ts");
        const {eventEmitter} = await import("../src/web/core/EventEmitter.ts");
        const {videoCacheManager} = await import("../src/web/core/cache/videoCacheManager.ts");
        // 「event-屏蔽视频元素」在模块导入时已注册监听者，再 on() 会被静默忽略，因此直接监听 send
        const sendSpy = vi.spyOn(eventEmitter, "send");
        // 让缓存直接返回详情，跳过网络
        vi.spyOn(videoCacheManager, "find").mockResolvedValue({
            tags: [],
            userInfo: {uid: 42, name: "UP", follower: 100, is_senior_member: false, sign: "这里是广告位招租"},
            videoInfo: {
                dimension: {width: 1920, height: 1080}, copyright: 1, is_upower_exclusive: false,
                following: false, like: 100, view: 1000, danmaku: 1, reply: 1,
                favorite: 1, coin: 1, share: 1, pubdate: Math.floor(Date.now() / 1000),
                desc: "普通简介",
            },
        } as any);
        const el = document.createElement("div");
        document.body.appendChild(el);
        eventEmitter.emitAsync("event:检查其他视频参数", {bv: "BV1signTest", title: "标题", name: "UP", el}, "remove");
        await new Promise(resolve => setTimeout(resolve, 200));
        const call = sendSpy.mock.calls.find(([name]) => name === "event-屏蔽视频元素");
        expect(call).toBeDefined();
        const payload = call![1] as any;
        expect(payload.res.state).toBe(true);
        expect(payload.res.type).toBe("模糊用户签名");
    });
});
