import {
    getFieldDef,
    getOperatorLabel,
    isFieldInScope,
    isOperatorValidForField,
} from "./customRuleFields.ts";
import type {
    CustomLogic,
    CustomOperator,
    CustomRuleAction,
    CustomRuleCondition,
    CustomRuleGroup,
    CustomRuleItem,
    CustomRuleNode,
    CustomRuleScope,
} from "../types/customRule.ts";

/**
 * 自定义规则的规范化与校验（纯函数，不碰 GM / DOM）
 *
 * UI 保存前与 AI 回填预览都走这里，保证「预览通过 == 运行时可求值」。
 * 运行时引擎另有深度/节点上限，两边的常量必须一致。
 */

/** 规则树最大嵌套深度（root 记为 0） */
export const MAX_RULE_DEPTH = 4;
/** 单条规则的节点总数上限 */
export const MAX_RULE_NODES = 100;
/** 单个组的孩子数上限 */
export const MAX_GROUP_CHILDREN = 20;
/** 正则表达式源串长度上限 */
export const MAX_REGEX_LENGTH = 200;
/** in 列表的项数上限 */
export const MAX_IN_LIST_SIZE = 200;

export type CustomRuleScopeLiteral = CustomRuleScope;

const SCOPES: CustomRuleScope[] = ['video', 'comment'];
const ACTIONS: CustomRuleAction[] = ['block', 'allow', 'mark'];
const LOGICS: CustomLogic[] = ['and', 'or', 'not'];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isCustomOperator = (value: unknown): value is CustomOperator =>
    value === 'contains' || value === 'regex' || value === 'eq' || value === 'neq'
    || value === 'gt' || value === 'lt' || value === 'gte' || value === 'lte' || value === 'in';

export type NormalizeResult<T> =
    | {ok: true; value: T}
    | {ok: false; error: string};

/** 粗略校验正则能否编译，避免坏规则在运行时静默不命中 */
export const isValidRegex = (pattern: string): boolean => {
    if (pattern.length > MAX_REGEX_LENGTH) return false;
    try {
        new RegExp(pattern);
        return true;
    } catch {
        return false;
    }
};

interface NormalizeNodeContext {
    scope: CustomRuleScope;
    depth: number;
    counter: {count: number};
    path: string;
}

const normalizeCondition = (
    raw: Record<string, unknown>,
    context: NormalizeNodeContext
): NormalizeResult<CustomRuleCondition> => {
    const {scope, path} = context;
    const field = typeof raw.field === 'string' ? raw.field : '';
    const fieldDef = getFieldDef(field);
    if (fieldDef === undefined || !isFieldInScope(field, scope)) {
        return {ok: false, error: `${path} 的字段 ${field === '' ? '(空)' : `"${field}"`} 不属于${scope === 'video' ? '视频' : '评论'}作用域。`};
    }
    const op = raw.op;
    if (!isCustomOperator(op) || !isOperatorValidForField(field, op)) {
        return {ok: false, error: `${path} 的字段「${fieldDef.label}」不支持操作符 ${String(op)}。`};
    }
    const value = typeof raw.value === 'string' ? raw.value : String(raw.value ?? '');
    if ((op === 'eq' || op === 'neq' || op === 'gt' || op === 'lt' || op === 'gte' || op === 'lte' || op === 'contains' || op === 'in') && value.trim() === '') {
        return {ok: false, error: `${path} 的匹配值不能为空。`};
    }
    if (op === 'regex' && !isValidRegex(value)) {
        return {ok: false, error: `${path} 的正则 ${JSON.stringify(value)} 无法编译或过长。`};
    }
    if (fieldDef.type === 'number' && ['gt', 'lt', 'gte', 'lte', 'eq', 'neq'].includes(op)) {
        if (!Number.isFinite(Number(value))) {
            return {ok: false, error: `${path} 是数字字段，匹配值 ${JSON.stringify(value)} 不是数字。`};
        }
    }
    return {ok: true, value: {kind: 'condition', field, op, value}};
};

const normalizeGroup = (
    raw: Record<string, unknown>,
    context: NormalizeNodeContext
): NormalizeResult<CustomRuleGroup> => {
    const {path, depth} = context;
    if (depth > MAX_RULE_DEPTH) {
        return {ok: false, error: `${path} 嵌套层级超过 ${MAX_RULE_DEPTH} 层上限。`};
    }
    const logic = LOGICS.includes(raw.logic as CustomLogic) ? raw.logic as CustomLogic : 'and';
    const rawChildren = Array.isArray(raw.children) ? raw.children : [];
    if (rawChildren.length > MAX_GROUP_CHILDREN) {
        return {ok: false, error: `${path} 的子条件超过 ${MAX_GROUP_CHILDREN} 个上限。`};
    }
    const children: CustomRuleNode[] = [];
    const target = logic === 'not' ? rawChildren.slice(0, 1) : rawChildren;
    for (let i = 0; i < target.length; i++) {
        const result = normalizeNode(target[i], {
            ...context,
            depth: depth + 1,
            path: `${path}.children[${i}]`,
        });
        if (!result.ok) return result;
        children.push(result.value);
    }
    return {ok: true, value: {kind: 'group', logic, children}};
};

const normalizeNode = (
    raw: unknown,
    context: NormalizeNodeContext
): NormalizeResult<CustomRuleNode> => {
    context.counter.count++;
    if (context.counter.count > MAX_RULE_NODES) {
        return {ok: false, error: `${context.path} 所在规则的节点总数超过 ${MAX_RULE_NODES} 个上限。`};
    }
    if (!isPlainObject(raw)) {
        return {ok: false, error: `${context.path} 不是合法的条件或条件组。`};
    }
    if (raw.kind === 'group') return normalizeGroup(raw, context);
    return normalizeCondition(raw, context);
};

/** 规范化单条规则 */
export const normalizeCustomRuleItem = (
    raw: unknown,
    index: number
): NormalizeResult<CustomRuleItem> => {
    if (!isPlainObject(raw)) {
        return {ok: false, error: `第 ${index + 1} 条自定义规则不是对象。`};
    }
    const scope = SCOPES.includes(raw.scope as CustomRuleScope) ? raw.scope as CustomRuleScope : 'video';
    const action = ACTIONS.includes(raw.action as CustomRuleAction) ? raw.action as CustomRuleAction : 'block';
    const name = typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : `规则${index + 1}`;
    if (!isPlainObject(raw.root) || raw.root.kind !== 'group') {
        return {ok: false, error: `第 ${index + 1} 条自定义规则缺少合法的最外层条件组（root）。`};
    }
    const rootResult = normalizeGroup(raw.root, {
        scope, depth: 0, counter: {count: 0}, path: `第 ${index + 1} 条`,
    });
    if (!rootResult.ok) return rootResult;
    // 空根组在引擎里按「且」求值为真，一旦保存就等于无差别屏蔽/放行；这里直接拒绝
    if (rootResult.value.children.length === 0) {
        return {ok: false, error: `第 ${index + 1} 条自定义规则至少要有一个条件。`};
    }
    const item: CustomRuleItem = {
        status: raw.status !== false,
        name,
        scope,
        action,
        root: rootResult.value,
    };
    if (action === 'mark' && typeof raw.label === 'string' && raw.label.trim() !== '') {
        item.label = raw.label.trim();
    }
    return {ok: true, value: item};
};

/** 规范化整个规则列表 */
export const normalizeCustomRuleList = (raw: unknown): NormalizeResult<CustomRuleItem[]> => {
    if (!Array.isArray(raw)) {
        return {ok: false, error: '高级自定义规则必须是数组。'};
    }
    const items: CustomRuleItem[] = [];
    for (let i = 0; i < raw.length; i++) {
        const result = normalizeCustomRuleItem(raw[i], i);
        if (!result.ok) return result;
        items.push(result.value);
    }
    return {ok: true, value: items};
};

/** 供 UI 实时校验：返回第一条错误，无错误返回 null */
export const findCustomRuleError = (raw: unknown): string | null => {
    const result = normalizeCustomRuleList(raw);
    return result.ok ? null : result.error;
};

/** 生成自然语言句子，如「当 [视频标题] [包含] [营销] ，则 [屏蔽]」 */
export const describeCustomRule = (item: CustomRuleItem): string => {
    // 嵌套组用括号区分优先级：a 且 (b 或 c) 与 (a 且 b) 或 c 不是同一棵树
    const describeNode = (node: CustomRuleNode): string => {
        if (node.kind === 'condition') {
            const field = getFieldDef(node.field);
            return `[${field?.label ?? node.field}] [${getOperatorLabel(node.op)}] [${node.value}]`;
        }
        const parts = node.children.map(child => describeNode(child));
        if (node.logic === 'not') {
            return parts.length === 0 ? '[空条件]' : `非(${parts[0]})`;
        }
        const separator = node.logic === 'and' ? ' 且 ' : ' 或 ';
        if (parts.length === 0) return '[空条件]';
        return parts.length === 1 ? parts[0] : `(${parts.join(separator)})`;
    };
    const actionLabel = item.action === 'block' ? '屏蔽'
        : item.action === 'allow' ? '放行'
            : `标记「${item.label ?? item.name}」`;
    return `当 ${describeNode(item.root)} ，则 ${actionLabel}`;
};
