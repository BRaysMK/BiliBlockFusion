<script setup lang="ts">
import {computed} from 'vue';
import type {CustomFieldDef, CustomOperator, CustomRuleNode, CustomRuleScope} from "../../../types/customRule.ts";
import {
    CUSTOM_FIELD_REGISTRY,
    getFieldDef,
    getOperatorsForField,
} from "../../../config/customRuleFields.ts";
import {MAX_RULE_DEPTH, MAX_GROUP_CHILDREN} from "../../../config/customRuleValidate.ts";

/**
 * 递归条件编辑器
 *
 * 组与条件共用同一个 node 对象，直接写回父级数组里的引用（不做 emit），
 * 父组件保存时用 defUtil.toRaw 统一脱响应式。
 * 组件自引用依赖 SFC 文件名 CustomRuleGroupEditor。
 */
const props = defineProps<{
  node: CustomRuleNode;
  scope: CustomRuleScope;
  depth: number;
}>();

const fieldOptions = computed<CustomFieldDef[]>(() =>
    CUSTOM_FIELD_REGISTRY.filter(field => field.scope === props.scope)
);

/** 深层字段依赖 bv 详情请求，与卡片同步判定无关，仅用于下拉提示 */
const isDeepField = (key: string): boolean => getFieldDef(key)?.stage === 'deep';

const operatorsFor = (field: string) => getOperatorsForField(field);

const optionsFor = (field: string): string[] | undefined => getFieldDef(field)?.options;

const onFieldChange = (condition: {field: string; op: CustomOperator}): void => {
  const ops = operatorsFor(condition.field);
  if (ops.length > 0 && !ops.some(operator => operator.value === condition.op)) {
    condition.op = ops[0].value;
  }
};

const createCondition = (): CustomRuleNode => ({
  kind: 'condition',
  field: fieldOptions.value[0]?.key ?? 'videoTitle',
  op: 'contains',
  value: '',
});

const createGroup = (logic: 'and' | 'or' | 'not' = 'and'): CustomRuleNode => ({
  kind: 'group',
  logic,
  children: [],
});

const addChild = (group: {children: CustomRuleNode[]}, child: CustomRuleNode): void => {
  if (group.children.length >= MAX_GROUP_CHILDREN) return;
  group.children.push(child);
};

const removeChild = (group: {children: CustomRuleNode[]}, index: number): void => {
  group.children.splice(index, 1);
};

/** 非组只求值第一个子节点，因此「非」下不能再加条件 */
const canAddChild = (group: {logic: string; children: CustomRuleNode[]}): boolean =>
    group.children.length < MAX_GROUP_CHILDREN && (group.logic !== 'not' || group.children.length === 0);

const canNest = computed(() => props.depth < MAX_RULE_DEPTH);

const valuePlaceholder = (condition: {field: string; op: CustomOperator}): string => {
  const field = getFieldDef(condition.field);
  if (condition.op === 'in') return '多个值用英文逗号分隔';
  if (condition.op === 'regex') return '正则表达式，如 ^(广告|推广)';
  if (field?.options !== undefined) return field.options.join(' / ');
  if (field?.type === 'boolean') return 'true / false';
  if (field?.type === 'number') return '数字';
  return '匹配值';
};
</script>

<template>
  <div class="gz-rule-node">
    <template v-if="node.kind === 'group'">
      <div class="gz-rule-node__group-head">
        <el-radio-group v-model="node.logic" size="small">
          <el-radio-button value="and">且</el-radio-button>
          <el-radio-button value="or">或</el-radio-button>
          <el-radio-button value="not">非</el-radio-button>
        </el-radio-group>
        <span v-if="node.logic === 'not'" class="gz-rule-node__hint">只取第一个子节点</span>
      </div>

      <div v-if="node.children.length === 0" class="gz-rule-node__empty">空条件组</div>

      <div v-for="(child, index) in node.children" :key="index" class="gz-rule-node__child">
        <CustomRuleGroupEditor
            :depth="depth + 1"
            :node="child"
            :scope="scope"/>
        <el-button class="gz-rule-node__del" size="small" text type="danger"
                   @click="removeChild(node, index)">删除
        </el-button>
      </div>

      <div class="gz-rule-node__add">
        <el-button :disabled="!canAddChild(node)" size="small" @click="addChild(node, createCondition())">
          加条件
        </el-button>
        <el-button :disabled="!canAddChild(node) || !canNest" size="small" @click="addChild(node, createGroup())">
          加条件组
        </el-button>
        <el-button :disabled="!canAddChild(node) || !canNest" size="small" @click="addChild(node, createGroup('not'))">
          加非组
        </el-button>
      </div>
    </template>

    <template v-else>
      <div class="gz-rule-node__condition">
        <el-select v-model="node.field" class="gz-rule-node__field" filterable placeholder="字段" size="small"
                   @change="onFieldChange(node)">
          <el-option v-for="field in fieldOptions" :key="field.key" :label="field.label" :value="field.key">
            <span>{{ field.label }}</span>
            <span v-if="isDeepField(field.key)" class="gz-rule-node__deep">需详情</span>
          </el-option>
        </el-select>
        <el-select v-model="node.op" class="gz-rule-node__op" placeholder="操作" size="small">
          <el-option v-for="operator in operatorsFor(node.field)" :key="operator.value"
                     :label="operator.label" :value="operator.value"/>
        </el-select>
        <el-select v-if="optionsFor(node.field) !== undefined" v-model="node.value" class="gz-rule-node__value"
                   placeholder="取值" size="small">
          <el-option v-for="option in optionsFor(node.field)" :key="option" :label="option" :value="option"/>
        </el-select>
        <el-input v-else v-model.trim="node.value" class="gz-rule-node__value"
                  :placeholder="valuePlaceholder(node)" size="small"/>
      </div>
    </template>
  </div>
</template>

<style scoped>
.gz-rule-node {
  border: var(--fluent-stroke-width-thin) solid var(--fluent-color-neutral-stroke-2);
  border-radius: var(--fluent-border-radius-medium);
  padding: var(--fluent-spacing-vertical-xs) var(--fluent-spacing-horizontal-xs);
}

.gz-rule-node__group-head {
  display: flex;
  align-items: center;
  gap: var(--fluent-spacing-horizontal-xs);
  margin-bottom: var(--fluent-spacing-vertical-xs);
}

.gz-rule-node__hint {
  font-size: var(--fluent-font-size-base-200);
  color: var(--fluent-color-neutral-foreground-4);
}

.gz-rule-node__child {
  display: flex;
  align-items: flex-start;
  gap: var(--fluent-spacing-horizontal-xs);
  margin-bottom: var(--fluent-spacing-vertical-xs);
}

.gz-rule-node__child > :first-child {
  flex: 1 1 auto;
  min-width: 0;
}

.gz-rule-node__del {
  flex: 0 0 auto;
}

.gz-rule-node__condition {
  display: flex;
  flex-wrap: wrap;
  gap: var(--fluent-spacing-horizontal-xs);
}

.gz-rule-node__field {
  flex: 1 1 140px;
  min-width: 0;
}

.gz-rule-node__op {
  flex: 0 0 92px;
}

.gz-rule-node__value {
  flex: 1 1 100%;
}

.gz-rule-node__deep {
  margin-left: 6px;
  font-size: var(--fluent-font-size-base-100);
  color: var(--fluent-color-neutral-foreground-4);
}

.gz-rule-node__add {
  display: flex;
  flex-wrap: wrap;
  gap: var(--fluent-spacing-horizontal-xs);
  padding-top: var(--fluent-spacing-vertical-xs);
  border-top: var(--fluent-stroke-width-thin) dashed var(--fluent-color-neutral-stroke-2);
}

.gz-rule-node__empty {
  padding: var(--fluent-spacing-vertical-xs) 0;
  font-size: var(--fluent-font-size-base-200);
  color: var(--fluent-color-neutral-foreground-4);
}
</style>
