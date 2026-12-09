/**
 * 高级自定义规则的数据模型
 *
 * 规则是一棵「逻辑组 + 条件」的树：组决定子节点的逻辑关系（且/或/非），
 * 条件是「字段 操作符 值」的三元组。动作（屏蔽/放行/标记）挂在顶层规则上，
 * 同一条内容命中多条规则时按 allow > block > mark 合并。
 */

/** 规则作用的对象 */
export type CustomRuleScope = 'video' | 'comment';

/** 命中后的动作。block=屏蔽，allow=放行（压过所有内置规则），mark=标记 */
export type CustomRuleAction = 'block' | 'allow' | 'mark';

/** 组的逻辑关系：and(且) / or(或) / not(非) */
export type CustomLogic = 'and' | 'or' | 'not';

/** 条件操作符 */
export type CustomOperator =
    | 'contains'
    | 'regex'
    | 'eq'
    | 'neq'
    | 'gt'
    | 'lt'
    | 'gte'
    | 'lte'
    | 'in';

/** 叶子条件：字段 + 操作符 + 值 */
export interface CustomRuleCondition {
    kind: 'condition';
    field: string;
    op: CustomOperator;
    value: string;
}

/** 逻辑组：and/or/not 组合子节点。not 只取第一个子节点 */
export interface CustomRuleGroup {
    kind: 'group';
    logic: CustomLogic;
    children: CustomRuleNode[];
}

/** 规则树节点 */
export type CustomRuleNode = CustomRuleCondition | CustomRuleGroup;

/** 一条完整规则 */
export interface CustomRuleItem {
    status: boolean;
    name: string;
    scope: CustomRuleScope;
    action: CustomRuleAction;
    /** mark 动作的角标文案；缺省时用规则名 */
    label?: string;
    root: CustomRuleGroup;
}

/** 字段取值的类型，决定可用操作符 */
export type CustomFieldValueType = 'string' | 'number' | 'boolean' | 'enum' | 'string[]';

/** 字段注册表条目。stage 只在视频作用域有意义：sync 字段来自卡片，deep 字段来自 bv 详情 */
export interface CustomFieldDef {
    key: string;
    label: string;
    type: CustomFieldValueType;
    scope: CustomRuleScope;
    stage: 'sync' | 'deep';
    /** enum 类型的可选值 */
    options?: string[];
}
