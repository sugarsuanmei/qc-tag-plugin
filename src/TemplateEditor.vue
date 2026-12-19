<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { labelImage, sizes, validTemplate } from './layout';
import { exampleValues } from './templates';
import type { LabelBlock, LabelField, LabelTemplate } from './templates';

const draft = defineModel<LabelTemplate>({ required: true });
const props = defineProps<{ fields: LabelField[]; liveValues: Record<string, string> | null; canPreview: boolean; message: string; problem: boolean }>();
const emit = defineEmits<{ save: []; sample: []; cancel: [] }>();
const selectedId = ref('');
const search = ref('');
const stage = ref<HTMLElement>();
const selected = computed(() => draft.value.blocks.find(block => block.id === selectedId.value));
const visibleFields = computed(() => props.fields.filter(field => field.name.includes(search.value.trim())));
const draftValid = computed(() => validTemplate(draft.value));
const preview = computed(() => {
  if (!draftValid.value) return { image: '', error: '填写有效的尺寸和元素属性后显示预览。' };
  try {
    return { image: labelImage({ ...exampleValues(props.fields), ...props.liveValues }, draft.value), error: '' };
  } catch (error) {
    return { image: '', error: error instanceof Error ? error.message : '请检查模板排版。' };
  }
});
const hasMissingField = computed(() => draft.value.blocks.some(block => block.fieldId && !props.fields.some(field => field.id === block.fieldId)));
const horizontalInset = computed(() => draft.value.margin / draft.value.width * 100);
const verticalInset = computed(() => draft.value.margin / draft.value.height * 100);

let drag: { id: string; pointer: number; clientX: number; clientY: number; x: number; y: number; width: number; height: number } | undefined;
watch(() => draft.value.id, () => { selectedId.value = draft.value.blocks[0]?.id || ''; }, { immediate: true });

function add(field?: LabelField) {
  const lastY = draft.value.blocks.at(-1)?.y ?? 0;
  const block: LabelBlock = {
    id: crypto.randomUUID(), fieldId: field?.id || '', text: field ? `${field.name}：` : '文字',
    x: 0, y: lastY >= 92 ? 12 : Math.min(92, lastY + 14), font: 3.1, align: 'left', bold: false,
  };
  draft.value.blocks.push(block);
  selectedId.value = block.id;
}

function removeBlock() {
  const index = draft.value.blocks.findIndex(block => block.id === selectedId.value);
  if (index < 0) return;
  draft.value.blocks.splice(index, 1);
  selectedId.value = draft.value.blocks[Math.min(index, draft.value.blocks.length - 1)]?.id || '';
}

function startDrag(event: PointerEvent, block: LabelBlock) {
  if (event.button !== 0 || !stage.value) return;
  selectedId.value = block.id;
  const bounds = stage.value.getBoundingClientRect();
  drag = { id: block.id, pointer: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: block.x, y: block.y, width: bounds.width, height: bounds.height };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function moveDrag(event: PointerEvent, block: LabelBlock) {
  if (!drag || drag.id !== block.id || drag.pointer !== event.pointerId || drag.width === 0 || drag.height === 0) return;
  const clamp = (value: number) => Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
  block.x = clamp(drag.x + (event.clientX - drag.clientX) * 100 / drag.width);
  block.y = clamp(drag.y + (event.clientY - drag.clientY) * 100 / drag.height);
}

function setSize(event: Event) {
  const preset = (event.target as HTMLSelectElement).value;
  if (!preset) return;
  const [width, height] = preset.split('×').map(Number);
  draft.value.width = width;
  draft.value.height = height;
}
</script>

<template>
  <section class="designer" aria-label="模板编辑器">
    <label for="template-name">模板名称</label>
    <input id="template-name" v-model="draft.name" maxlength="40" />
    <div class="designer-dimensions">
      <label>宽（mm）<input v-model.number="draft.width" type="number" min="15" max="200" step="0.1" /></label>
      <label>高（mm）<input v-model.number="draft.height" type="number" min="15" max="200" step="0.1" /></label>
      <label>边距（mm）<input v-model.number="draft.margin" type="number" min="0" step="0.1" /></label>
      <label>常用尺寸<select :value="''" @change="setSize">
        <option value="">选择预设</option>
        <option v-for="size in [{ width: 50, height: 40 }, ...sizes]" :key="`${size.width}-${size.height}`" :value="`${size.width}×${size.height}`">{{ size.width }} × {{ size.height }}</option>
      </select></label>
    </div>

    <div class="designer-toolbar">
      <span>{{ liveValues ? '第一条勾选记录预览' : '示例预览' }}</span>
      <button type="button" :disabled="!canPreview" @click="emit('sample')">预览第一条勾选记录</button>
    </div>
    <div class="designer-layout">
      <div class="field-pane">
        <label for="field-search">表格字段</label>
        <input id="field-search" v-model="search" placeholder="搜索字段" />
        <div class="field-list">
          <button v-for="field in visibleFields" :key="field.id" type="button" :aria-label="`插入字段 ${field.name}`" @click="add(field)"><span>{{ field.name }}</span><span aria-hidden="true">＋</span></button>
          <p v-if="!visibleFields.length" class="hint">没有符合条件的字段。</p>
        </div>
        <button type="button" class="add-text" @click="add()">＋ 添加固定文字</button>
      </div>
      <div class="artboard-wrap">
        <div v-if="preview.image" class="artboard" :style="{ aspectRatio: `${draft.width}/${draft.height}`, maxWidth: `${Math.min(290, 330 * draft.width / draft.height)}px` }">
          <img :src="preview.image" draggable="false" alt="标签模板画布" />
          <div ref="stage" class="stage" :style="{ inset: `${verticalInset}% ${horizontalInset}%` }">
            <button v-for="block in draft.blocks" :key="block.id" type="button" class="canvas-marker" :class="{ selected: block.id === selectedId }"
              :style="{ left: `${block.x}%`, top: `${block.y}%` }"
              :aria-label="`画布元素 ${fields.find(field => field.id === block.fieldId)?.name || block.text || '文字'}`"
              @click="selectedId = block.id" @pointerdown="startDrag($event, block)" @pointermove="moveDrag($event, block)" @pointerup="drag = undefined" @pointercancel="drag = undefined">⋮⋮</button>
          </div>
        </div>
        <p v-else class="hint">{{ preview.error }}</p>
      </div>
    </div>

    <div v-if="draft.blocks.length" class="block-choices" aria-label="模板元素">
      <button v-for="block in draft.blocks" :key="block.id" type="button" :aria-pressed="block.id === selectedId" @click="selectedId = block.id">{{ fields.find(field => field.id === block.fieldId)?.name || block.text || '文字' }}</button>
    </div>
    <div v-if="selected" class="properties">
      <label>绑定字段<select v-model="selected.fieldId">
        <option value="">固定文字</option>
        <option v-if="selected.fieldId && !fields.some(field => field.id === selected?.fieldId)" :value="selected.fieldId">原字段已不存在</option>
        <option v-for="field in fields" :key="field.id" :value="field.id">{{ field.name }}</option>
      </select></label>
      <label>{{ selected.fieldId ? '字段前缀' : '固定文字' }}<input v-model="selected.text" maxlength="100" /></label>
      <div class="designer-dimensions">
        <label>字号（mm）<input v-model.number="selected.font" type="number" min="1" max="35" step="0.1" /></label>
        <label>对齐<select v-model="selected.align"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label>
        <label>横向（%）<input v-model.number="selected.x" type="number" min="0" max="100" step="0.1" /></label>
        <label>纵向（%）<input v-model.number="selected.y" type="number" min="0" max="100" step="0.1" /></label>
      </div>
      <div class="designer-toolbar">
        <label class="check"><input v-model="selected.bold" type="checkbox" />加粗</label>
        <button type="button" @click="removeBlock">移除元素</button>
      </div>
    </div>

    <p v-if="hasMissingField" class="error">有字段已不存在，请重新绑定。</p>
    <p v-if="!draft.blocks.length" class="hint">点左侧字段或添加文字，开始排版。</p>
    <div class="actions template-actions">
      <button type="button" @click="emit('cancel')">退出编辑</button>
      <button type="button" class="primary" :disabled="!preview.image || !draft.blocks.length || hasMissingField" @click="emit('save')">保存模板</button>
    </div>
    <p v-if="message" :class="['hint', { error: problem }]" role="status">{{ message }}</p>
  </section>
</template>
