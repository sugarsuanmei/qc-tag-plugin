<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { characters, fieldText, splitField } from './templates';
import type { FieldBreaks, LabelField, LabelTemplate } from './templates';

const props = defineProps<{
  fields: LabelField[];
  template: LabelTemplate;
  values: Record<string, string>;
  overrides?: FieldBreaks;
  disabled: boolean;
  canSave: boolean;
}>();
const emit = defineEmits<{
  change: [field: string, points?: number[]];
  save: [field: string, points: number[]];
}>();
const input = ref<HTMLTextAreaElement>();
const panel = ref<HTMLDetailsElement>();
const warning = ref('');
const choice = ref('');
const fieldsInUse = computed(() => {
  const ids = new Set(props.template.blocks.map(b => b.fieldId).filter(Boolean));
  return [...ids].map(id => props.fields.find(f => f.id === id)).filter((f): f is LabelField => !!f);
});
const field = computed(() => fieldsInUse.value.find(f => f.id === choice.value) ?? fieldsInUse.value[0]);
const id = computed(() => field.value?.id ?? '');
const text = computed(() => fieldText(props.values[id.value] || ''));
const saved = computed(() => props.template.breaks?.[id.value] ?? []);
const custom = computed(() => props.overrides?.[id.value]);
const points = computed(() => custom.value ?? saved.value);
const display = computed(() => splitField(text.value, points.value).join('\n'));
watch([id, text], () => { warning.value = ''; });

function edit(value: string, cursor: number) {
  const box = input.value;
  if (!box || props.disabled) return;
  const lines = value.split('\n');
  if (lines.join('') !== text.value || lines.some(line => !line.trim())
    || lines.flatMap(characters).length !== characters(text.value).length) {
    warning.value = '只能在两个字符之间换行，不能改字或插入空行。';
    box.value = display.value;
    box.setSelectionRange(cursor, cursor);
    return;
  }
  warning.value = '';
  let total = 0;
  const after = lines.slice(0, -1).map(line => (total += characters(line).length));
  emit('change', id.value, after);
  nextTick(() => {
    box.focus();
    box.setSelectionRange(cursor, cursor);
  });
}

function insert() {
  const box = input.value;
  if (!box) return;
  const pos = box.selectionStart;
  edit(display.value.slice(0, pos) + '\n' + display.value.slice(pos), pos + 1);
}

function onInput(event: Event) {
  const box = event.target as HTMLTextAreaElement;
  edit(box.value, box.selectionStart);
}
</script>

<template>
  <details v-if="field" ref="panel" class="wrap-panel">
    <summary>手动换行<span v-if="custom">仅这张</span><span v-else-if="saved.length">已用模板</span></summary>
    <fieldset :disabled="disabled">
      <label>换行字段
        <select :value="id" @change="choice = ($event.target as HTMLSelectElement).value">
          <option v-for="f in fieldsInUse" :key="f.id" :value="f.id">{{ f.name }}</option>
        </select>
      </label>
      <p class="hint">点选文字中间的位置，按回车或点「插入换行」。只影响这张标签，原表内容不变。</p>
      <textarea ref="input" :aria-label="field.name + '换行位置'" :value="display"
        :disabled="!text" rows="3" wrap="off" spellcheck="false" placeholder="这条记录的字段为空"
        @keydown.enter.prevent="insert" @input="onInput"></textarea>
      <div class="tools">
        <button type="button" :disabled="!text" @click="insert">插入换行</button>
        <button type="button" :disabled="!points.length" @click="warning = ''; emit('change', id, [])">清除换行</button>
        <button v-if="custom" type="button" @click="warning = ''; emit('change', id)">恢复模板</button>
      </div>
      <p v-if="warning" class="error" role="alert">{{ warning }}</p>
      <p v-if="points.length" class="hint">保存到模板后，此字段在第 {{ points.join('、') }} 个字符后换行。短于该位置时不换行。</p>
      <p v-else-if="saved.length" class="hint">保存到模板后，此字段将恢复单行。</p>
      <div v-if="custom" class="actions">
        <button type="button" @click="panel!.open = false">仅这张</button>
        <button type="button" class="primary" :disabled="!canSave" @click="emit('save', id, points)">保存到模板</button>
      </div>
    </fieldset>
  </details>
</template>

<style scoped>
.wrap-panel { border-top: 1px solid #dce4f0; padding-top: 10px; }
summary { font-weight: 600; }
summary span { float: right; color: #516079; font-size: 12px; font-weight: 400; }
fieldset { padding: 10px 0 0; margin: 0; border: 0; min-width: 0; }
textarea { display: block; margin: 8px 0; padding: 8px 10px; border: 1px solid #abb9cd; border-radius: 6px; width: 100%; resize: vertical; color: inherit; font: 15px/1.5 system-ui, sans-serif; }
textarea:focus-visible { outline: 2px solid #2254a3; outline-offset: 1px; }
.tools { display: flex; gap: 6px; flex-wrap: wrap; }
.tools button { min-height: 32px; padding: 4px 9px; font-size: 13px; }
.actions { margin-top: 10px; }
</style>
