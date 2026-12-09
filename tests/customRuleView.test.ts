import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {mount, type VueWrapper} from "@vue/test-utils";
import {nextTick} from "vue";

/**
 * 自定义规则编辑器面板
 *
 * 递归组件最容易在「自引用注册」与「保存时脱响应式」两处静默失效，
 * 这里用真实挂载确认组件树渲染、校验报错与保存写库都通。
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
    const mod = await import("../src/web/ui/views/rule/CustomRuleView.vue");
    return mount(mod.default, {
        global: {
            stubs: {
                "el-input": {
                    props: ["modelValue"],
                    emits: ["update:modelValue"],
                    template: '<input class="fake-input" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)"/>',
                },
                "el-switch": {
                    props: ["modelValue", "activeText"],
                    emits: ["update:modelValue", "change"],
                    template: '<button class="fake-switch" @click="$emit(\'update:modelValue\', !modelValue); $emit(\'change\', !modelValue)">{{ modelValue }}</button>',
                },
                "el-select": {
                    props: ["modelValue"],
                    emits: ["update:modelValue", "change"],
                    template: '<div class="fake-select" :data-value="modelValue"><slot/></div>',
                },
                "el-option": {template: "<span/>"},
                "el-radio-group": {
                    props: ["modelValue"],
                    emits: ["update:modelValue"],
                    template: '<div class="fake-radio"><slot/></div>',
                },
                "el-radio-button": {template: "<button/>"},
                "el-button": {
                    props: ["disabled", "type"],
                    emits: ["click"],
                    template: '<button class="fake-button" :disabled="disabled" @click="$emit(\'click\')"><slot/></button>',
                },
                "el-popconfirm": {template: '<span><slot/><slot name="reference"/></span>'},
                SettingGroup: {
                    props: ["title", "description"],
                    template: '<section class="group" :data-title="title"><slot/></section>',
                },
                HelpTip: {template: "<span/>"},
            },
        },
        attachTo: document.body,
    });
};

const findButton = (wrapper: VueWrapper, text: string) =>
    wrapper.findAll(".fake-button").find(button => button.text() === text)!;

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("CustomRuleView", () => {
    it("空列表时显示空状态，保存按钮可用", async () => {
        stubGm({});
        const wrapper = await mountView();
        await nextTick();
        expect(wrapper.text()).toContain("还没有自定义规则");
        expect(findButton(wrapper, "保存").attributes("disabled")).toBeUndefined();
        wrapper.unmount();
    });

    it("添加规则后递归渲染出字段/操作符下拉与条件按钮", async () => {
        stubGm({});
        const wrapper = await mountView();
        await nextTick();
        await findButton(wrapper, "添加规则").trigger("click");
        await nextTick();
        expect(wrapper.text()).toContain("空条件组");
        expect(wrapper.findAll(".fake-select").length).toBeGreaterThan(0);
        await findButton(wrapper, "加条件").trigger("click");
        await nextTick();
        expect(wrapper.findAll(".fake-input").length).toBeGreaterThan(0);
        wrapper.unmount();
    });

    it("空条件组导致校验失败并禁用保存", async () => {
        stubGm({});
        const wrapper = await mountView();
        await nextTick();
        await findButton(wrapper, "添加规则").trigger("click");
        await nextTick();
        expect(wrapper.text()).toContain("至少要有一个条件");
        expect(findButton(wrapper, "保存").attributes("disabled")).toBeDefined();
        wrapper.unmount();
    });

    it("条件填全后保存写入 GM 并清空缓存代理（列表可重新读取）", async () => {
        stubGm({});
        const wrapper = await mountView();
        await nextTick();
        await findButton(wrapper, "添加规则").trigger("click");
        await nextTick();
        await findButton(wrapper, "加条件").trigger("click");
        await nextTick();
        const valueInput = wrapper.findAll(".fake-input").at(-1)!;
        await valueInput.setValue("营销");
        await nextTick();
        expect(findButton(wrapper, "保存").attributes("disabled")).toBeUndefined();

        await findButton(wrapper, "保存").trigger("click");
        await nextTick();
        const saved = store.custom_rule_list_gm as any[];
        expect(Array.isArray(saved)).toBe(true);
        expect(saved[0].root.children[0]).toMatchObject({
            kind: "condition", field: "videoTitle", op: "contains", value: "营销",
        });
        wrapper.unmount();
    });

    it("刷新读取已存规则", async () => {
        stubGm({
            custom_rule_list_gm: [{
                status: true, name: "已存在", scope: "video", action: "block",
                root: {kind: "group", logic: "and", children: [
                    {kind: "condition", field: "videoTitle", op: "contains", value: "旧值"},
                ]},
            }],
        });
        const wrapper = await mountView();
        await nextTick();
        // 名称在输入框的 value 上（stub 不渲染成文本）
        expect(wrapper.findAll(".fake-input").some(input => input.attributes("value") === "已存在")).toBe(true);
        expect(wrapper.text()).toContain("[视频标题] [包含] [旧值]");
        wrapper.unmount();
    });
});
