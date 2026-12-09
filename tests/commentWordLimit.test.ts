import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {mount, type VueWrapper} from "@vue/test-utils";
import {h, nextTick} from "vue";

/**
 * 评论字数限制
 *
 * 旧实现有两个缺陷：只判「太长」、以及面板首次编辑因 oldVal <= 3 守卫永不落盘。
 * 这组用例锁住：超过/低于两个方向、开关默认值推导、首次编辑必须写库。
 */

const store: Record<string, unknown> = {};

const stubGm = (initial: Record<string, unknown> = {}): void => {
    Object.keys(store).forEach(key => delete store[key]);
    Object.assign(store, initial);
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        key in store ? store[key] : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        store[key] = value;
    });
    vi.resetModules();
};

const mountView = async (): Promise<VueWrapper> => {
    const mod = await import("../src/web/ui/views/commentWordLimitView.vue");
    return mount(mod.default, {
        global: {
            stubs: {
                "el-input-number": {
                    props: ["modelValue", "min", "disabled"],
                    emits: ["update:modelValue"],
                    render(ctx: any) {
                        return h("input", {
                            class: "fake-number",
                            "data-value": String(ctx.modelValue),
                            onInput: (e: Event) => {
                                const raw = (e.target as HTMLInputElement).value;
                                ctx.$emit("update:modelValue", raw === "" ? null : Number(raw));
                            },
                        }, []);
                    },
                },
                "el-switch": {
                    props: ["modelValue", "disabled"],
                    emits: ["update:modelValue"],
                    template: '<button class="fake-switch" @click="$emit(\'update:modelValue\', !modelValue)">{{ modelValue }}</button>',
                },
                "el-radio-group": {
                    props: ["modelValue", "disabled"],
                    emits: ["update:modelValue"],
                    template: '<div class="fake-radio"><slot/></div>',
                },
                "el-radio-button": {
                    props: ["value"],
                    template: '<button class="fake-radio-button" @click="$parent.$emit(\'update:modelValue\', value)">{{ value }}</button>',
                },
                SettingRow: {
                    props: ["label", "description", "stacked"],
                    template: '<div class="row" :data-label="label"><slot/></div>',
                },
            },
        },
        attachTo: document.body,
    });
};

const numberInput = (wrapper: VueWrapper) => wrapper.find(".fake-number");

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("getCommentWordLimitTypeGm / isEnableCommentWordLimitGm 默认值", () => {
    it("无 type 键时按 max 处理，非法值也回落 max", async () => {
        stubGm({comment_word_limit_type: "min"});
        let mod = await import("../src/web/state/localMKData.ts");
        expect(mod.getCommentWordLimitTypeGm()).toBe("min");

        stubGm({comment_word_limit_type: "bogus"});
        mod = await import("../src/web/state/localMKData.ts");
        expect(mod.getCommentWordLimitTypeGm()).toBe("max");

        stubGm({});
        mod = await import("../src/web/state/localMKData.ts");
        expect(mod.getCommentWordLimitTypeGm()).toBe("max");
    });

    it("旧配置只有阈值 ≥3 时视为开启", async () => {
        stubGm({comment_word_limit: 10});
        const mod = await import("../src/web/state/localMKData.ts");
        expect(mod.isEnableCommentWordLimitGm()).toBe(true);
    });

    it("阈值 <3 且无开关键时视为关闭", async () => {
        stubGm({comment_word_limit: -1});
        const mod = await import("../src/web/state/localMKData.ts");
        expect(mod.isEnableCommentWordLimitGm()).toBe(false);
    });

    it("显式关闭后即使阈值很大也不开启", async () => {
        stubGm({comment_word_limit: 100, is_enable_comment_word_limit_gm: false});
        const mod = await import("../src/web/state/localMKData.ts");
        expect(mod.isEnableCommentWordLimitGm()).toBe(false);
    });
});

describe("blockCommentWordLimit 行为", () => {
    it("max 模式：超过阈值屏蔽、等于不屏蔽", async () => {
        stubGm({comment_word_limit: 5, comment_word_limit_type: "max", is_enable_comment_word_limit_gm: true});
        const shielding = (await import("../src/web/domain/shielding/comments.ts")).default;
        expect(shielding.shieldingComment({content: "123456", uid: 1, name: "a"}).state).toBe(true);
        expect(shielding.shieldingComment({content: "12345", uid: 1, name: "a"}).state).toBe(false);
    });

    it("min 模式：低于阈值屏蔽、等于不屏蔽", async () => {
        stubGm({comment_word_limit: 5, comment_word_limit_type: "min", is_enable_comment_word_limit_gm: true});
        const shielding = (await import("../src/web/domain/shielding/comments.ts")).default;
        expect(shielding.shieldingComment({content: "1234", uid: 1, name: "a"}).state).toBe(true);
        expect(shielding.shieldingComment({content: "12345", uid: 1, name: "a"}).state).toBe(false);
    });

    it("开关关闭时两个方向都不生效", async () => {
        stubGm({comment_word_limit: 5, comment_word_limit_type: "min", is_enable_comment_word_limit_gm: false});
        const shielding = (await import("../src/web/domain/shielding/comments.ts")).default;
        expect(shielding.shieldingComment({content: "1", uid: 1, name: "a"}).state).toBe(false);
    });

    it("skipWordLimit 时字数规则不生效（私信/话题正文）", async () => {
        stubGm({comment_word_limit: 5, comment_word_limit_type: "min", is_enable_comment_word_limit_gm: true});
        const shielding = (await import("../src/web/domain/shielding/comments.ts")).default;
        expect(shielding.shieldingComment({content: "1", uid: 1, name: "a"}, {skipWordLimit: true}).state).toBe(false);
    });
});

describe("面板：首次编辑必须落盘", () => {
    it("从默认 -1 直接修改为 50，GM 立即写入", async () => {
        stubGm({});
        const wrapper = await mountView();
        // 面板显示的兜底值 50
        expect(numberInput(wrapper).attributes("data-value")).toBe("50");

        await numberInput(wrapper).setValue("80");
        await nextTick();
        expect(store.comment_word_limit).toBe(80);

        wrapper.unmount();
    });

    it("非法空值不写库（已有值保持不变）", async () => {
        stubGm({comment_word_limit: 20});
        const wrapper = await mountView();
        await numberInput(wrapper).setValue("");
        await nextTick();
        expect(store.comment_word_limit).toBe(20);

        wrapper.unmount();
    });

    it("切换判定方向写入独立键", async () => {
        stubGm({comment_word_limit: 20, is_enable_comment_word_limit_gm: true});
        const wrapper = await mountView();
        const buttons = wrapper.findAll(".fake-radio-button");
        await buttons.find(button => button.text() === "min")!.trigger("click");
        await nextTick();
        expect(store.comment_word_limit_type).toBe("min");

        wrapper.unmount();
    });

    it("存量阈值为 -1 时打开开关会同时落一个有效阈值", async () => {
        stubGm({comment_word_limit: -1, is_enable_comment_word_limit_gm: false});
        const wrapper = await mountView();
        await wrapper.find(".fake-switch").trigger("click");
        await nextTick();
        expect(store.is_enable_comment_word_limit_gm).toBe(true);
        // 不补阈值的话运行时 limit < 1 会直接跳过，开关看起来无效
        expect(store.comment_word_limit).toBe(50);

        wrapper.unmount();
    });

    it("关闭开关写入 false 且不影响阈值", async () => {
        stubGm({comment_word_limit: 20, is_enable_comment_word_limit_gm: true});
        const wrapper = await mountView();
        await wrapper.find(".fake-switch").trigger("click");
        await nextTick();
        expect(store.is_enable_comment_word_limit_gm).toBe(false);
        // 关闭开关只改开关键，阈值原样保留，重新打开时不必重设
        expect(store.comment_word_limit).toBe(20);

        wrapper.unmount();
    });
});
