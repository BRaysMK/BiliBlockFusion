import {
    CUSTOM_FIELD_REGISTRY,
    getFieldDef,
    isOperatorValidForField,
} from "../../config/customRuleFields.ts";
import {
    MAX_GROUP_CHILDREN,
    MAX_IN_LIST_SIZE,
    MAX_REGEX_LENGTH,
    MAX_RULE_DEPTH,
} from "../../config/customRuleValidate.ts";
import localMKData, {isCustomRuleEnabledGm} from "../../state/localMKData.ts";
import type {
    CustomRuleAction,
    CustomRuleCondition,
    CustomRuleGroup,
    CustomRuleItem,
    CustomRuleNode,
    CustomRuleScope,
} from "../../types/customRule.ts";

/**
 * 高级自定义规则的求值引擎
 *
 * 纯求值、无副作用可单测；面板保存后必须调用 invalidateCustomRuleCache()，
 * 否则下一张卡片仍用旧规则列表（GM_getValue 每次反序列化 JSON 列表，
 * 首页每 3 秒扫描一次，逐卡片读取会明显拖慢主线程，故缓存 1 秒）。
 */

export interface CustomOutcome {
    decision: 'allow' | 'block' | 'mark' | null;
    ruleName?: string;
    label?: string;
}

const NO_OUTCOME: CustomOutcome = {decision: null};
const CACHE_TTL_MS = 1000;

let cachedList: CustomRuleItem[] | null = null;
let cachedAt = 0;
let cachedEnabled = true;

/** 规则变更后清空缓存（保存按钮、AI 应用、撤销都应调用） */
export const invalidateCustomRuleCache = (): void => {
    cachedList = null;
    cachedAt = 0;
};

const loadEnabledRules = (): CustomRuleItem[] => {
    const now = Date.now();
    if (cachedList !== null && now - cachedAt < CACHE_TTL_MS) {
        return cachedEnabled ? cachedList : [];
    }
    cachedEnabled = isCustomRuleEnabledGm();
    const list: CustomRuleItem[] = localMKData.getCustomRuleListGm();
    cachedList = list;
    cachedAt = now;
    return cachedEnabled ? list : [];
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** 缺失/空的字段一律不命中：数据缺失不能被 != 或 allow 误用 */
const isUsableValue = (value: unknown): value is string | number | boolean | string[] => {
    if (value === undefined || value === null) return false;
    if (typeof value === 'string') return value !== '';
    if (typeof value === 'number') return Number.isFinite(value);
    if (typeof value === 'boolean') return true;
    if (Array.isArray(value)) return value.length > 0;
    return false;
};

/** in 列表解析：英文逗号、中文逗号、换行分隔 */
const parseInList = (value: string): string[] =>
    value.split(/[,，\n]/).map(item => item.trim()).filter(item => item !== '')
        .slice(0, MAX_IN_LIST_SIZE);

const toNumber = (value: unknown): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const num = Number(value);
        return Number.isFinite(num) ? num : null;
    }
    return null;
};

const safeRegex = (pattern: string): RegExp | null => {
    if (pattern.length > MAX_REGEX_LENGTH) return null;
    try {
        return new RegExp(pattern);
    } catch {
        return null;
    }
};

const matchString = (fieldValue: string, condition: CustomRuleCondition): boolean => {
    const ruleValue = condition.value;
    switch (condition.op) {
        case 'contains':
            return ruleValue === '' ? false : fieldValue.toLowerCase().includes(ruleValue.toLowerCase());
        case 'regex': {
            const regex = safeRegex(ruleValue);
            return regex === null ? false : regex.test(fieldValue);
        }
        case 'eq':
            return fieldValue === ruleValue;
        case 'neq':
            return fieldValue !== ruleValue;
        case 'in':
            return parseInList(ruleValue).includes(fieldValue);
        default:
            return false;
    }
};

const matchNumber = (fieldValue: number, condition: CustomRuleCondition): boolean => {
    switch (condition.op) {
        case 'eq': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue === target;
        }
        case 'neq': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue !== target;
        }
        case 'gt': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue > target;
        }
        case 'lt': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue < target;
        }
        case 'gte': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue >= target;
        }
        case 'lte': {
            const target = toNumber(condition.value);
            return target !== null && fieldValue <= target;
        }
        case 'in': {
            const targets = parseInList(condition.value).map(toNumber).filter((n): n is number => n !== null);
            return targets.includes(fieldValue);
        }
        default:
            return false;
    }
};

const matchStringArray = (fieldValue: string[], condition: CustomRuleCondition): boolean => {
    switch (condition.op) {
        case 'contains': {
            if (condition.value === '') return false;
            const target = condition.value.toLowerCase();
            return fieldValue.some(item => String(item).toLowerCase().includes(target));
        }
        case 'regex': {
            const regex = safeRegex(condition.value);
            return regex === null ? false : fieldValue.some(item => regex.test(String(item)));
        }
        case 'eq':
            return fieldValue.join(',') === condition.value;
        case 'neq':
            return fieldValue.join(',') !== condition.value;
        case 'in': {
            const targets = parseInList(condition.value);
            return fieldValue.some(item => targets.includes(String(item)));
        }
        default:
            return false;
    }
};

const matchEnumOrBoolean = (fieldValue: string | boolean, condition: CustomRuleCondition): boolean => {
    const text = String(fieldValue);
    switch (condition.op) {
        case 'eq':
            return text === condition.value;
        case 'neq':
            return text !== condition.value;
        case 'in':
            return parseInList(condition.value).includes(text);
        default:
            return false;
    }
};

const evaluateCondition = (
    condition: CustomRuleCondition,
    data: Record<string, unknown>
): boolean => {
    const fieldDef = getFieldDef(condition.field);
    if (fieldDef === undefined) return false;
    if (!isOperatorValidForField(condition.field, condition.op)) return false;
    const rawValue = data[condition.field];
    if (!isUsableValue(rawValue)) return false;
    switch (fieldDef.type) {
        case 'string':
            return matchString(String(rawValue), condition);
        case 'number': {
            const num = toNumber(rawValue);
            return num === null ? false : matchNumber(num, condition);
        }
        case 'string[]':
            return matchStringArray((Array.isArray(rawValue) ? rawValue : [rawValue]).map(String), condition);
        case 'enum':
        case 'boolean':
            return matchEnumOrBoolean(rawValue as string | boolean, condition);
        default:
            return false;
    }
};

interface EvalCounter {
    count: number;
}

const evaluateNode = (
    node: CustomRuleNode,
    data: Record<string, unknown>,
    depth: number,
    counter: EvalCounter
): boolean => {
    counter.count++;
    if (counter.count > 200 || depth > MAX_RULE_DEPTH + 1) return false;
    if (!isPlainObject(node)) return false;
    if (node.kind === 'condition') {
        return evaluateCondition(node as CustomRuleCondition, data);
    }
    const group = node as CustomRuleGroup;
    if (!Array.isArray(group.children) || group.children.length > MAX_GROUP_CHILDREN) return false;
    switch (group.logic) {
        case 'and': {
            // 空组视为「无条件满足」，与「所有子节点都成立」的空真值一致
            for (const child of group.children) {
                if (!evaluateNode(child, data, depth + 1, counter)) return false;
            }
            return true;
        }
        case 'or': {
            if (group.children.length === 0) return false;
            return group.children.some(child => evaluateNode(child, data, depth + 1, counter));
        }
        case 'not': {
            const first = group.children[0];
            if (first === undefined) return false;
            return !evaluateNode(first, data, depth + 1, counter);
        }
        default:
            return false;
    }
};

/** 收集规则树中引用的字段，用于判断 sync 阶段能否完整求值 */
const collectFields = (node: CustomRuleNode, out: string[]): void => {
    if (!isPlainObject(node)) return;
    if (node.kind === 'condition') {
        out.push((node as CustomRuleCondition).field);
        return;
    }
    const children = (node as CustomRuleGroup).children;
    if (!Array.isArray(children)) return;
    for (const child of children) collectFields(child, out);
};

const fieldStageMap = new Map(CUSTOM_FIELD_REGISTRY.map(field => [field.key, field.stage]));

/** 每条规则的阶段可求值性只与规则树有关；首页每 3 秒扫描一次，逐卡片重算字段表太浪费 */
const stageEvaluableCache = new WeakMap<object, boolean>();

/** sync 阶段缺少 deep 字段：只要规则树引用了任一 deep 字段，整条规则跳过（避免半真半假） */
const isRuleEvaluableAtStage = (rule: CustomRuleItem, stage: 'sync' | 'deep'): boolean => {
    if (stage === 'deep') return true;
    const cached = stageEvaluableCache.get(rule);
    if (cached !== undefined) return cached;
    const fields: string[] = [];
    collectFields(rule.root, fields);
    const evaluable = fields.every(field => fieldStageMap.get(field) === 'sync');
    stageEvaluableCache.set(rule, evaluable);
    return evaluable;
};

const ACTION_PRIORITY: Record<CustomRuleAction, number> = {allow: 3, block: 2, mark: 1};

/**
 * 求值某作用域下所有启用的自定义规则，按 allow > block > mark 合并。
 *
 * 不是「先命中先返回」：先收集全部命中项再裁决，否则规则顺序会改变 allow 的效力。
 */
export const evaluateCustomRules = (
    scope: CustomRuleScope,
    stage: 'sync' | 'deep',
    data: Record<string, unknown>
): CustomOutcome => {
    const rules = loadEnabledRules();
    if (rules.length === 0) return NO_OUTCOME;
    let best: {rule: CustomRuleItem; priority: number} | null = null;
    for (const rule of rules) {
        // GM 里的数据未经规范化（可能是旧版本或手改的坏数据），逐条兜底而不是整体丢弃
        if (!isPlainObject(rule)) continue;
        if (rule.status !== true || rule.scope !== scope) continue;
        if (!isRuleEvaluableAtStage(rule as CustomRuleItem, stage)) continue;
        const matched = evaluateNode((rule as unknown as CustomRuleItem).root, data, 0, {count: 0});
        if (!matched) continue;
        const priority = ACTION_PRIORITY[rule.action as CustomRuleAction] ?? 0;
        if (priority === 0) continue;
        if (best === null || priority > best.priority) {
            best = {rule: rule as unknown as CustomRuleItem, priority};
        }
    }
    if (best === null) return NO_OUTCOME;
    const {rule} = best;
    return {
        decision: rule.action,
        ruleName: rule.name,
        label: rule.action === 'mark' ? (rule.label ?? rule.name) : undefined,
    };
};

export default {
    evaluateCustomRules,
    invalidateCustomRuleCache,
};
