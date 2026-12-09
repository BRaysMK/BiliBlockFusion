import type {
    CustomFieldDef,
    CustomFieldValueType,
    CustomOperator,
    CustomRuleAction,
} from "../types/customRule.ts";

/**
 * 自定义规则的字段与操作符注册表
 *
 * 这一份注册表同时驱动三处：面板规则构建器的下拉项、AI Prompt 里的字段表、
 * 以及运行时求值时对「字段是否存在 / 操作符是否适用」的校验。
 * 任何一处硬编码字段名都会让三者漂移，所以新增字段只能改这里。
 */

interface OperatorDef {
    value: CustomOperator;
    label: string;
    /** 适用的字段值类型 */
    types: CustomFieldValueType[];
}

export const CUSTOM_OPERATORS: OperatorDef[] = [
    {value: 'contains', label: '包含', types: ['string', 'string[]']},
    {value: 'regex', label: '正则匹配', types: ['string', 'string[]']},
    {value: 'eq', label: '等于', types: ['string', 'number', 'boolean', 'enum', 'string[]']},
    {value: 'neq', label: '不等于', types: ['string', 'number', 'boolean', 'enum', 'string[]']},
    {value: 'gt', label: '大于', types: ['number']},
    {value: 'lt', label: '小于', types: ['number']},
    {value: 'gte', label: '大于等于', types: ['number']},
    {value: 'lte', label: '小于等于', types: ['number']},
    {value: 'in', label: '在列表中', types: ['string', 'number', 'enum', 'string[]']},
];

interface ActionDef {
    value: CustomRuleAction;
    label: string;
}

export const CUSTOM_ACTIONS: ActionDef[] = [
    {value: 'block', label: '屏蔽'},
    {value: 'allow', label: '放行'},
    {value: 'mark', label: '标记'},
];

/** 取某字段类型可用的操作符（UI 下拉按此过滤） */
export const getOperatorsForType = (type: CustomFieldValueType): OperatorDef[] =>
    CUSTOM_OPERATORS.filter(operator => operator.types.includes(type));

/**
 * 视频字段。
 *
 * sync 字段来自视频卡片 DOM / 首页与搜索响应，任何一个视频入口都有；
 * deep 字段来自按 bv 号发起的详情请求，响应层过滤阶段拿不到。
 */
const VIDEO_SYNC_FIELDS: CustomFieldDef[] = [
    {key: 'videoTitle', label: '视频标题', type: 'string', scope: 'video', stage: 'sync'},
    {key: 'upName', label: 'UP主名称', type: 'string', scope: 'video', stage: 'sync'},
    {key: 'upUid', label: 'UP主uid', type: 'number', scope: 'video', stage: 'sync'},
    {key: 'bv', label: 'BV号', type: 'string', scope: 'video', stage: 'sync'},
    {key: 'duration', label: '视频时长(秒)', type: 'number', scope: 'video', stage: 'sync'},
    {key: 'danmakuCount', label: '弹幕数', type: 'number', scope: 'video', stage: 'sync'},
    {key: 'playCount', label: '播放量', type: 'number', scope: 'video', stage: 'sync'},
];

const VIDEO_DEEP_FIELDS: CustomFieldDef[] = [
    {key: 'tags', label: '视频tag', type: 'string[]', scope: 'video', stage: 'deep'},
    {key: 'staffNames', label: '合作成员名称', type: 'string[]', scope: 'video', stage: 'deep'},
    {key: 'videoDesc', label: '视频简介', type: 'string', scope: 'video', stage: 'deep'},
    {key: 'authorSignature', label: 'UP主签名', type: 'string', scope: 'video', stage: 'deep'},
    {key: 'avatarPendant', label: '头像挂件名', type: 'string', scope: 'video', stage: 'deep'},
    {key: 'argueMsg', label: '争议提示文字', type: 'string', scope: 'video', stage: 'deep'},
    {key: 'userLevel', label: 'UP主等级', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'follower', label: '粉丝数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'archiveCount', label: '投稿数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'pubdate', label: '发布时间(秒级时间戳)', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'sex', label: 'UP主性别', type: 'enum', scope: 'video', stage: 'deep', options: ['男', '女', '保密']},
    {
        key: 'userVip', label: 'UP主会员类型', type: 'enum', scope: 'video', stage: 'deep',
        options: ['无', '月大会员', '年度及以上大会员']
    },
    {key: 'copyright', label: '视频类型', type: 'enum', scope: 'video', stage: 'deep', options: ['原创', '转载']},
    {key: 'isUpowerExclusive', label: '充电专属视频', type: 'boolean', scope: 'video', stage: 'deep'},
    {key: 'following', label: '已关注UP主', type: 'boolean', scope: 'video', stage: 'deep'},
    {key: 'isSeniorMember', label: 'UP主是硬核会员', type: 'boolean', scope: 'video', stage: 'deep'},
    {key: 'like', label: '点赞数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'view', label: '播放数(详情)', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'danmaku', label: '弹幕数(详情)', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'reply', label: '评论数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'favorite', label: '收藏数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'coin', label: '投币数', type: 'number', scope: 'video', stage: 'deep'},
    {key: 'share', label: '分享数', type: 'number', scope: 'video', stage: 'deep'},
];

const COMMENT_FIELDS: CustomFieldDef[] = [
    {key: 'commentContent', label: '评论内容', type: 'string', scope: 'comment', stage: 'sync'},
    {key: 'commenterName', label: '评论者名称', type: 'string', scope: 'comment', stage: 'sync'},
    {key: 'commenterUid', label: '评论者uid', type: 'number', scope: 'comment', stage: 'sync'},
    {key: 'commenterLevel', label: '评论者等级', type: 'number', scope: 'comment', stage: 'sync'},
    {key: 'commentLength', label: '评论字数', type: 'number', scope: 'comment', stage: 'sync'},
    // 点赞数来自评论节点自身（action-buttons 组件），与等级同属"渲染即知"，不是详情接口字段
    {key: 'commentLike', label: '评论点赞数', type: 'number', scope: 'comment', stage: 'sync'},
];

export const CUSTOM_FIELD_REGISTRY: CustomFieldDef[] = [
    ...VIDEO_SYNC_FIELDS,
    ...VIDEO_DEEP_FIELDS,
    ...COMMENT_FIELDS,
];

const fieldMap = new Map<string, CustomFieldDef>(CUSTOM_FIELD_REGISTRY.map(field => [field.key, field]));

export const getFieldDef = (key: string): CustomFieldDef | undefined => fieldMap.get(key);

/** 取某作用域下可用于构建规则的字段（stage 为空时返回全部） */
export const getFieldsByScope = (scope: 'video' | 'comment', stage?: 'sync' | 'deep'): CustomFieldDef[] =>
    CUSTOM_FIELD_REGISTRY.filter(field =>
        field.scope === scope && (stage === undefined || field.stage === stage));

/** 字段是否属于该作用域 */
export const isFieldInScope = (key: string, scope: 'video' | 'comment'): boolean => {
    const field = fieldMap.get(key);
    return field !== undefined && field.scope === scope;
};

/** 操作符是否适用于该字段 */
export const isOperatorValidForField = (key: string, op: CustomOperator): boolean => {
    const field = fieldMap.get(key);
    if (field === undefined) return false;
    return CUSTOM_OPERATORS.some(operator => operator.value === op && operator.types.includes(field.type));
};

/** 取某字段可用的操作符（UI 在字段切换后据此重选默认操作符） */
export const getOperatorsForField = (key: string): OperatorDef[] => {
    const field = fieldMap.get(key);
    if (field === undefined) return [];
    return getOperatorsForType(field.type);
};

export const getOperatorLabel = (op: CustomOperator): string =>
    CUSTOM_OPERATORS.find(operator => operator.value === op)?.label ?? op;

export const getActionLabel = (action: CustomRuleAction): string =>
    CUSTOM_ACTIONS.find(item => item.value === action)?.label ?? action;

/** 字符串值是否形如布尔（"true"/"false"），供布尔字段的取值提示 */
export const BOOLEAN_VALUES = ['true', 'false'];
