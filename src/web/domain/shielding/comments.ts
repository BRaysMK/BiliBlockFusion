import {eventEmitter} from "@/core/EventEmitter.ts";
import {sendShieldLog} from "@/core/shieldLog.ts";
import shielding, {
    blockByLevelForComment,
    blockCheckWhiteUserUid,
    blockComment,
    blockSeniorMemberOnly,
    blockUserUidAndName
} from "./main.ts";
import type { BlockResult } from "@/types/shielding";
import {returnTempVal} from "@/config/globalValue.ts";
import localMKData, {isEnableCommentWordLimitGm} from "../../state/localMKData.ts";
import {evaluateCustomRules} from "./customRules.ts";
import {applyCommentMark, removeCommentMark} from "./mark.ts";

interface CommentData {
    content: string;
    uid: number;
    name: string;
    level?: number;
    decoratePic?: any;
    collectionActId?: number;
    dressUpId?: number;
    el?: HTMLElement;
    contentsEl?: Element;
    /** 评论点赞数；undefined 表示该入口拿不到（旧版评论区、直播排行榜、私信） */
    likeCount?: number;
    replies?: CommentData[];
}

/** 评论作用域的自定义规则只用到这些字段，缺失的（如 uid=-1）不放进数据，避免被 != 误命中 */
const buildCommentRuleData = (commentsData: CommentData): Record<string, unknown> => {
    const {content, uid, name, level = -1, likeCount} = commentsData;
    const data: Record<string, unknown> = {
        commentContent: content,
        commenterName: name,
        commentLength: content.length,
    };
    if (uid !== -1) data.commenterUid = uid;
    if (level !== -1) data.commenterLevel = level;
    // 0 是合法点赞数；undefined 不写入，否则缺失值会被 neq/allow 误命中
    if (typeof likeCount === 'number' && Number.isFinite(likeCount) && likeCount >= 0) {
        data.commentLike = likeCount;
    }
    return data;
};

const blockCommentWordLimit = (content: string): BlockResult => {
    if (!isEnableCommentWordLimitGm()) return returnTempVal;
    const limit = localMKData.getCommentWordLimitVal();
    if (!Number.isFinite(limit) || limit < 1) return returnTempVal;
    const type = localMKData.getCommentWordLimitTypeGm();
    const hit = type === 'min' ? content.length < limit : content.length > limit;
    return hit
        ? {state: true, type: '屏蔽字数限制', matching: `${type === 'min' ? '少于' : '超过'}${limit}字`}
        : returnTempVal;
}

interface CommentShieldOptions {
    /** 纯文本场景（私信、动态话题）没有「评论」语义，字数规则会误伤短文本，调用方显式跳过 */
    skipWordLimit?: boolean;
}

const shieldingComment = (commentsData: CommentData, options: CommentShieldOptions = {}): BlockResult => {
    const {
        content, uid, name, level = -1, decoratePic = null,
        collectionActId = -1, dressUpId = -1,
    } = commentsData;
    // uid 白名单永远最高优，压过自定义 allow 与全部内置规则
    if (uid !== -1 && blockCheckWhiteUserUid(uid)) return returnTempVal;
    // 自定义规则先于内置规则求值：allow 需要能压过内置屏蔽
    const custom = evaluateCustomRules('comment', 'deep', buildCommentRuleData(commentsData));
    if (custom.decision === 'allow') {
        return {state: false, action: 'allow'}
    }
    if (custom.decision === 'block') {
        return {state: true, type: '自定义规则', matching: custom.ruleName}
    }
    let returnVal = blockSeniorMemberOnly(level)
    if (returnVal.state) return returnVal;
    returnVal = blockUserUidAndName(uid, name)
    if (returnVal.state) return returnVal;
    returnVal = blockComment(content)
    if (returnVal.state) return returnVal;
    if (level !== -1) {
        returnVal = blockByLevelForComment(level);
        if (returnVal.state) return returnVal;
    }
    if (!options.skipWordLimit) {
        returnVal = blockCommentWordLimit(content)
        if (returnVal.state) return returnVal;
    }
    if (decoratePic !== null && collectionActId !== -1) {
        returnVal = shielding.blockDecorationCollection(collectionActId)
        if (returnVal.state) return returnVal;
    }
    if (decoratePic !== null && dressUpId !== -1) {
        returnVal = shielding.blockDecoration(dressUpId)
        if (returnVal.state) return returnVal;
    }
    // 标记只在内置规则全未命中时保留：屏蔽优先于标记
    if (custom.decision === 'mark') {
        return {state: false, action: 'mark', type: '自定义标记', matching: custom.label ?? custom.ruleName}
    }
    return returnVal;
}

/**
 * 屏蔽单条评论，返回是否命中屏蔽
 *
 * 「仅看硬核会员」命中时 state=true 但语义是保留，必须返回 false，
 * 否则硬核会员的评论会被删掉。
 */
const shieldingCommentAsync = async (commentsData: CommentData, options: CommentShieldOptions = {}): Promise<boolean> => {
    const {state, type, matching, action} = shieldingComment(commentsData, options);
    eventEmitter.send('event-评论通知替换关键词', commentsData)
    if (type === '保留硬核会员') {
        return false
    }
    if (state) {
        commentsData.el?.remove()
        // 只取安全字段用于日志快照，避免深拷贝含 DOM/Vue 结构的完整评论数据导致卡死
        const safeData = {
            name: commentsData.name,
            uid: commentsData.uid,
            content: commentsData.content,
            level: commentsData.level
        };
        sendShieldLog({source: "DOM层过滤", ruleType: type ?? "评论规则", matching, objectType: "评论", data: safeData, original: safeData});
        return true;
    }
    if (action === 'mark') {
        applyCommentMark(commentsData, String(matching ?? ''))
    } else {
        // 规则被改成 allow / 被删除后重新扫描时，旧角标必须撤掉
        removeCommentMark(commentsData)
    }
    return false;
}

const shieldingCommentsAsync = async (commentsDataList: CommentData[], options: CommentShieldOptions = {}): Promise<void> => {
    for (let commentsData of commentsDataList) {
        // 屏蔽按钮只挂在未被屏蔽的评论上：先判命中，再决定是否加按钮。
        // 这里不能从返回值里解构 type/matching——该函数只返回布尔值。
        if (await shieldingCommentAsync(commentsData, options)) continue;
        eventEmitter.send('评论添加屏蔽按钮', commentsData)
        const {replies = []} = commentsData;
        for (let reply of replies) {
            if (await shieldingCommentAsync(reply, options)) continue;
            eventEmitter.send('评论添加屏蔽按钮', reply)
        }
    }
}

export default {
    shieldingComment,
    shieldingCommentsAsync,
    shieldingCommentAsync
}
