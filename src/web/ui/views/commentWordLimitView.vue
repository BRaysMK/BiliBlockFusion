<script setup lang="ts">
import {ref, watch} from 'vue';
import localMKData, {getCommentWordLimitTypeGm, isEnableCommentWordLimitGm} from "../../state/localMKData.ts";
import {ElNotification} from 'element-plus';
import SettingRow from '../components/SettingRow.vue';

/**
 * 评论字数限制
 *
 * 启用状态、判定方向、阈值三者独立存储：
 * 旧版本只有阈值（≥3 视为开启），因此开关默认值由阈值推导；
 * 用户显式关掉后落盘为 false，之后拖动阈值不会把它悄悄打开。
 */
const enabled = ref(isEnableCommentWordLimitGm());
const limitType = ref(getCommentWordLimitTypeGm());
const value = ref(localMKData.getCommentWordLimitVal() > 0 ? localMKData.getCommentWordLimitVal() : 50);

watch(enabled, (newVal) => {
  GM_setValue('is_enable_comment_word_limit_gm', newVal);
  // 存量阈值可能是 -1（旧版的「关闭」表示），此时打开开关必须同时落一个有效阈值，
  // 否则开关亮了但运行时的 limit < 1 判断会直接跳过，看起来像是开关无效
  if (newVal && localMKData.getCommentWordLimitVal() < 1) {
    GM_setValue('comment_word_limit', value.value);
  }
  if (!newVal) {
    ElNotification({title: '', message: '已关闭评论字数限制', type: 'warning'});
  }
});

watch(limitType, (newVal) => {
  GM_setValue('comment_word_limit_type', newVal);
});

// 不做「旧值小于阈值就跳过」之类的守卫：首次从默认值修改必须落盘，
// 旧实现的 oldVal <= 3 判断让第一次编辑永远丢失。
// 也不在 watch 里回写 value：el-input-number 自己会钳位，回写只会把用户输入吞掉。
watch(value, (newVal) => {
  if (typeof newVal !== 'number' || !Number.isFinite(newVal)) return;
  const safeValue = Math.max(1, Math.floor(newVal));
  GM_setValue('comment_word_limit', safeValue);
});
</script>

<template>
  <SettingRow description="开启后按字数判定评论；方向可选超过或低于。私信与动态话题正文不受影响" label="评论字数限制">
    <div class="gz-word-limit">
      <el-switch v-model="enabled" size="small"/>
      <el-radio-group v-model="limitType" :disabled="!enabled" size="small">
        <el-radio-button value="max">超过则屏蔽</el-radio-button>
        <el-radio-button value="min">低于则屏蔽</el-radio-button>
      </el-radio-group>
      <el-input-number v-model="value" :disabled="!enabled" :min="1" controls-position="right" size="small"/>
      <span class="gz-word-limit__unit">字</span>
    </div>
  </SettingRow>
</template>

<style scoped>
.gz-word-limit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--fluent-spacing-horizontal-xs);
}

.gz-word-limit__unit {
  font-size: var(--fluent-font-size-base-200);
  color: var(--fluent-color-neutral-foreground-3);
}
</style>
