<script setup lang="ts">
import {computed, ref} from 'vue'
import defUtil from "../../../core/util/defUtil.ts";
import localMKData, {isCustomRuleEnabledGm} from "../../../state/localMKData.ts";
import {invalidateCustomRuleCache} from "../../../domain/shielding/customRules.ts";
import {ElNotification} from 'element-plus';
import SettingGroup from '../../components/SettingGroup.vue';
import CustomRuleGroupEditor from './CustomRuleGroupEditor.vue';
import type {CustomRuleAction, CustomRuleItem} from "../../../types/customRule.ts";
import {
    describeCustomRule,
    findCustomRuleError,
    normalizeCustomRuleList,
} from "../../../config/customRuleValidate.ts";
import {eventEmitter} from "@/core/EventEmitter.ts";

/**
 * 高级自定义规则编辑器
 *
 * 规则树由 CustomRuleGroupEditor 递归渲染；保存前统一走 normalizeCustomRuleList，
 * 与 AI 回填共用同一套校验，避免「界面能存、运行时求值不了」的分叉。
 */
const enabled = ref(isCustomRuleEnabledGm());
const dataList = ref<CustomRuleItem[]>([]);

const actionOptions: Array<{value: CustomRuleAction; label: string}> = [
  {value: 'block', label: '屏蔽'},
  {value: 'allow', label: '放行'},
  {value: 'mark', label: '标记'},
];

const emptyRule = (index: number): CustomRuleItem => ({
  status: true,
  name: `规则${index + 1}`,
  scope: 'video',
  action: 'block',
  root: {kind: 'group', logic: 'and', children: []},
});

/** 实时校验：第一次错误即展示在工具栏下方，保存按钮据此禁用 */
const validationError = computed<string | null>(() => findCustomRuleError(defUtil.toRaw(dataList.value)));

const addRuleBut = (): void => {
  dataList.value.push(emptyRule(dataList.value.length));
};

const delRuleBut = (rule: CustomRuleItem): void => {
  dataList.value = dataList.value.filter(item => item !== rule);
  ElNotification({title: '', message: '已删除', position: 'bottom-right'});
};

const saveBut = (): void => {
  const normalized = normalizeCustomRuleList(defUtil.toRaw(dataList.value));
  if (!normalized.ok) {
    ElNotification({title: '', message: normalized.error, type: 'error', position: 'bottom-right'});
    return;
  }
  GM_setValue('custom_rule_list_gm', normalized.value);
  // 引擎缓存 1 秒，不主动失效会让刚保存的规则晚一轮才生效
  invalidateCustomRuleCache();
  eventEmitter.send('刷新规则信息');
  eventEmitter.send('通知屏蔽');
  ElNotification({title: '', message: '已保存高级自定义规则', type: 'success', position: 'bottom-right'});
};

const refresh = (tip = false): void => {
  dataList.value = localMKData.getCustomRuleListGm() as CustomRuleItem[];
  enabled.value = isCustomRuleEnabledGm();
  tip && ElNotification({title: '', message: '刷新规则列表成功', type: 'success', position: 'bottom-right'});
};

const onEnabledChange = (value: boolean): void => {
  GM_setValue('is_custom_rule_enabled_gm', value);
  invalidateCustomRuleCache();
  eventEmitter.send('通知屏蔽');
};

const onScopeChange = (rule: CustomRuleItem): void => {
  // 切换作用域后旧字段可能不再合法，清空根组避免保存时才报错
  rule.root = {kind: 'group', logic: 'and', children: []};
};

refresh();
</script>

<template>
  <SettingGroup
      description="按「且 / 或 / 非」嵌套组合条件；动作优先级 放行 > 屏蔽 > 标记，uid 白名单永远最高。依赖详情的字段只在异步深度检查阶段求值。点击保存后生效"
      title="高级自定义规则">
    <div class="gz-custom__toolbar">
      <el-switch v-model="enabled" active-text="启用" size="small" @change="onEnabledChange(enabled)"/>
      <el-button size="small" @click="addRuleBut">添加规则</el-button>
      <el-button size="small" @click="refresh(true)">刷新</el-button>
      <el-button :disabled="validationError !== null" size="small" type="primary" @click="saveBut">保存</el-button>
    </div>

    <div v-if="validationError !== null" class="gz-custom__error">{{ validationError }}</div>
    <div v-if="dataList.length === 0" class="gz-custom__empty">还没有自定义规则</div>

    <div v-for="(rule, index) in dataList" :key="index" class="gz-custom__rule">
      <div class="gz-custom__rule-header">
        <el-input v-model.trim="rule.name" class="gz-custom__name" placeholder="规则名"/>
        <el-switch v-model="rule.status" active-text="启用" size="small"/>
        <el-popconfirm :title="`是要删除该规则吗？【${rule.name}】`" @confirm="delRuleBut(rule)">
          <template #reference>
            <el-button size="small" type="danger" plain>删除规则</el-button>
          </template>
        </el-popconfirm>
      </div>

      <div class="gz-custom__rule-meta">
        <el-select v-model="rule.scope" class="gz-custom__select" size="small" @change="onScopeChange(rule)">
          <el-option label="视频" value="video"/>
          <el-option label="评论" value="comment"/>
        </el-select>
        <el-select v-model="rule.action" class="gz-custom__select" size="small">
          <el-option v-for="action in actionOptions" :key="action.value" :label="action.label"
                     :value="action.value"/>
        </el-select>
        <el-input v-if="rule.action === 'mark'" v-model.trim="rule.label" class="gz-custom__label"
                  placeholder="标记文案，留空用规则名" size="small"/>
      </div>

      <CustomRuleGroupEditor :depth="0" :node="rule.root" :scope="rule.scope"/>

      <div class="gz-custom__preview">{{ describeCustomRule(rule) }}</div>
    </div>
  </SettingGroup>
</template>

<style scoped>
.gz-custom__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--fluent-spacing-horizontal-xs);
  padding: var(--fluent-spacing-vertical-xs) var(--fluent-spacing-horizontal-s);
}

.gz-custom__error {
  margin: 0 var(--fluent-spacing-horizontal-s) var(--fluent-spacing-vertical-xs);
  padding: var(--fluent-spacing-vertical-xs) var(--fluent-spacing-horizontal-xs);
  border-radius: var(--fluent-border-radius-medium);
  background-color: var(--fluent-color-status-danger-background-1);
  color: var(--fluent-color-status-danger-foreground-1);
  font-size: var(--fluent-font-size-base-200);
}

.gz-custom__rule {
  margin: 0 var(--fluent-spacing-horizontal-s) var(--fluent-spacing-vertical-s);
  padding: var(--fluent-spacing-vertical-s);
  border: var(--fluent-stroke-width-thin) solid var(--fluent-color-neutral-stroke-2);
  border-radius: var(--fluent-border-radius-medium);
}

.gz-custom__rule-header {
  display: flex;
  align-items: center;
  gap: var(--fluent-spacing-horizontal-s);
  margin-bottom: var(--fluent-spacing-vertical-xs);
}

.gz-custom__name {
  flex: 1 1 auto;
  min-width: 0;
}

.gz-custom__rule-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--fluent-spacing-horizontal-xs);
  margin-bottom: var(--fluent-spacing-vertical-xs);
}

.gz-custom__select {
  flex: 0 0 96px;
}

.gz-custom__label {
  flex: 1 1 140px;
  min-width: 0;
}

.gz-custom__preview {
  margin-top: var(--fluent-spacing-vertical-xs);
  padding: var(--fluent-spacing-vertical-xs) var(--fluent-spacing-horizontal-xs);
  border-radius: var(--fluent-border-radius-medium);
  background-color: var(--fluent-color-neutral-background-2);
  font-size: var(--fluent-font-size-base-200);
  line-height: 1.5;
  word-break: break-all;
}

.gz-custom__empty {
  padding: var(--fluent-spacing-vertical-xs) var(--fluent-spacing-horizontal-s);
  font-size: var(--fluent-font-size-base-200);
  color: var(--fluent-color-neutral-foreground-4);
}
</style>
