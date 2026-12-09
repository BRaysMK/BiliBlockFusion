import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

/**
 * 评论点赞数字段
 *
 * 锁住三件事：注���表接入（UI/AI/校验一起生效）、缺失值不写入（不能被 neq/allow 误命中）、
 * 以及「低等级 + 高赞 → 放行」在响应层/DOM 层共用的 shieldingComment 上真实生效。
 */

const gmStore = new Map<string, unknown>();

const stubGm = (): void => {
    vi.stubGlobal("GM_getValue", (key: string, def: unknown) =>
        gmStore.has(key) ? gmStore.get(key) : def);
    vi.stubGlobal("GM_setValue", (key: string, value: unknown): void => {
        gmStore.set(key, value);
    });
};

const cond = (field: string, op: string, value: string) => ({kind: "condition" as const, field, op, value});
const group = (logic: "and" | "or" | "not", children: unknown[]) => ({kind: "group" as const, logic, children});
const commentRule = (action: string, root: unknown) => ({
    status: true, name: `${action}-like-rule`, scope: "comment", action, root
});

/** 打开评论最小等级限制；低于该等级的评论会被 blockByLevelForComment 屏蔽 */
const enableMinCommentLevel = (level: number): void => {
    gmStore.set("is_enable_minimum_user_level_comment_gm", true);
    gmStore.set("minimum_user_level_comment_gm", level);
};

const loadComments = async () => {
    vi.resetModules();
    const engine = await import("../src/web/domain/shielding/customRules.ts");
    engine.invalidateCustomRuleCache();
    return (await import("../src/web/domain/shielding/comments.ts")).default;
};

beforeEach(() => {
    gmStore.clear();
    stubGm();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("注册表接入", () => {
    it("commentLike 属于评论作用域，且支持数值操作符", async () => {
        const fields = await import("../src/web/config/customRuleFields.ts");
        expect(fields.isFieldInScope("commentLike", "comment")).toBe(true);
        expect(fields.isOperatorValidForField("commentLike", "gte")).toBe(true);
        expect(fields.isOperatorValidForField("commentLike", "lte")).toBe(true);
        expect(fields.isOperatorValidForField("commentLike", "contains")).toBe(false);
        expect(fields.getFieldDef("commentLike")?.label).toBe("评论点赞数");
        expect(fields.getFieldDef("commentLike")?.stage).toBe("sync");
        expect(fields.getFieldsByScope("comment").map(field => field.key)).toContain("commentLike");
    });

    it("规则编辑器句子预览包含点赞字段名与阈值", async () => {
        const validate = await import("../src/web/config/customRuleValidate.ts");
        const text = validate.describeCustomRule(commentRule("allow", group("and", [
            cond("commenterLevel", "lt", "3"),
            cond("commentLike", "gte", "50"),
        ])) as any);
        expect(text).toContain("[评论者等级]");
        expect(text).toContain("[评论点赞数]");
        expect(text).toContain("[大于等于] [50]");
        expect(text).toContain("则 放行");
    });

    it("静态校验接受 commentLike，拒绝非数字匹配值", async () => {
        const validate = await import("../src/web/config/customRuleValidate.ts");
        const ok = validate.normalizeCustomRuleItem(commentRule("allow", group("and", [
            cond("commenterLevel", "lt", "3"),
            cond("commentLike", "gte", "50"),
        ])));
        expect(ok).not.toBeNull();
        expect(validate.findCustomRuleError(commentRule("allow", group("and", [
            cond("commentLike", "gte", "很多"),
        ])))).not.toBeNull();
    });
});

describe("低等级高赞放行", () => {
    const allowHighLike = () => [commentRule("allow", group("and", [
        cond("commenterLevel", "lt", "3"),
        cond("commentLike", "gte", "10"),
    ]))];

    it("低等级 + 高赞命中放行规则，压过等级屏蔽", async () => {
        gmStore.set("custom_rule_list_gm", allowHighLike());
        enableMinCommentLevel(3);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "这条评论很有用", uid: 1001, name: "低等级用户", level: 1, likeCount: 50,
        } as any);
        expect(result.state).toBe(false);
        expect(result.action).toBe("allow");
    });

    it("低等级但未达点赞阈值时仍被等级屏蔽", async () => {
        gmStore.set("custom_rule_list_gm", allowHighLike());
        enableMinCommentLevel(3);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "这条评论没什么人赞", uid: 1002, name: "低等级用户", level: 1, likeCount: 5,
        } as any);
        expect(result.state).toBe(true);
        expect(result.type).toBe("最小用户等级过滤-评论");
    });

    it("缺少点赞数时规则不命中，等级屏蔽照常", async () => {
        gmStore.set("custom_rule_list_gm", allowHighLike());
        enableMinCommentLevel(3);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "旧版评论区拿不到点赞", uid: 1003, name: "低等级用户", level: 1,
        } as any);
        expect(result.state).toBe(true);
        expect(result.type).toBe("最小用户等级过滤-评论");
    });

    it("点赞数满足但等级不低于阈值时放行规则不命中", async () => {
        gmStore.set("custom_rule_list_gm", allowHighLike());
        enableMinCommentLevel(3);
        const comments = await loadComments();
        // 等级 4 本来就过等级过滤，这里验证规则不会额外改变结果
        const result = comments.shieldingComment({
            content: "正常评论", uid: 1004, name: "正常用户", level: 4, likeCount: 100,
        } as any);
        expect(result.state).toBe(false);
        expect(result.action).toBeUndefined();
    });
});

describe("响应层与 DOM 解析的缺失值区分", () => {
    it("toCommentData 区分 0 赞与缺失", async () => {
        const {toCommentData} = await import("../src/web/domain/commentResponseRewrite.ts");
        const base = {content: {message: "内容"}, member: {mid: 1, uname: "用户", level_info: {current_level: 3}}};
        expect(toCommentData({...base, like: 0})?.likeCount).toBe(0);
        expect(toCommentData({...base, like: 12})?.likeCount).toBe(12);
        expect(toCommentData({...base, like: "7"})?.likeCount).toBe(7);
        // null / 空串 / 负数 都是缺失，不能被当成 0 赞
        expect(toCommentData({...base, like: null})?.likeCount).toBeUndefined();
        expect(toCommentData({...base, like: ""})?.likeCount).toBeUndefined();
        expect(toCommentData({...base, like: -1})?.likeCount).toBeUndefined();
        expect(toCommentData(base)?.likeCount).toBeUndefined();
    });

    it("getCommentLikeCount 取 __likeCount / __data.like / #count 文本三级兜底", async () => {
        const {getCommentLikeCount} = await import("../src/web/pages/commentSectionModel.ts");
        const makeBody = (ab: Record<string, unknown>, likeEl: Element | null): Element => {
            const body = document.createElement("div");
            const actionButtons = document.createElement("bili-comment-action-buttons-renderer");
            Object.assign(actionButtons, ab);
            if (likeEl !== null) {
                const shadow = actionButtons.attachShadow({mode: "open"});
                shadow.appendChild(likeEl);
            }
            body.appendChild(actionButtons);
            return body;
        };
        /** 宿主 __data 先于 action-buttons 水合可用，屏蔽扫描常发生在水合前 */
        const withHostData = (like: number): Element => {
            const host = document.createElement("bili-comment-renderer");
            (host as Element & {__data?: unknown}).__data = {like};
            const shadow = host.attachShadow({mode: "open"});
            const body = document.createElement("div");
            shadow.appendChild(body);
            return body;
        };
        expect(getCommentLikeCount(withHostData(139))).toBe(139);
        expect(getCommentLikeCount(withHostData(0))).toBe(0);
        const makeLike = (countText: string): Element => {
            const like = document.createElement("div");
            like.id = "like";
            const count = document.createElement("span");
            count.id = "count";
            count.textContent = countText;
            like.appendChild(count);
            return like;
        };
        expect(getCommentLikeCount(makeBody({__likeCount: 44}, makeLike("44")))).toBe(44);
        expect(getCommentLikeCount(makeBody({__data: {like: 7}}, null))).toBe(7);
        expect(getCommentLikeCount(makeBody({}, makeLike("1.2万")))).toBe(12000);
        // 0 赞时文本为空串
        expect(getCommentLikeCount(makeBody({}, makeLike("")))).toBe(0);
        // 没有 #like 块 → 缺失，不能当成 0 赞
        expect(getCommentLikeCount(makeBody({}, null))).toBeUndefined();
        expect(getCommentLikeCount(null)).toBeUndefined();
    });
});

describe("0 赞与缺失的区分", () => {
    it("0 赞是有效值，可被 lte 0 命中", async () => {
        gmStore.set("custom_rule_list_gm", [commentRule("block", cond("commentLike", "lte", "0"))]);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "零赞评论", uid: 2001, name: "用户", level: 3, likeCount: 0,
        } as any);
        expect(result.state).toBe(true);
        expect(result.type).toBe("自定义规则");
    });

    it("缺少点赞数时 lte 0 不命中（缺失字段一律 false）", async () => {
        gmStore.set("custom_rule_list_gm", [commentRule("block", cond("commentLike", "lte", "0"))]);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "拿不到点赞", uid: 2002, name: "用户", level: 3,
        } as any);
        expect(result.state).toBe(false);
    });

    it("负数点赞数不写入规则数据，neq 不会误命中", async () => {
        gmStore.set("custom_rule_list_gm", [commentRule("allow", cond("commentLike", "neq", "999"))]);
        const comments = await loadComments();
        const result = comments.shieldingComment({
            content: "脏数据", uid: 2003, name: "用户", level: 3, likeCount: -1,
        } as any);
        expect(result.state).toBe(false);
        expect(result.action).toBeUndefined();
    });
});
