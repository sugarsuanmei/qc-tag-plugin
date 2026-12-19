<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { labelImage, sizes, validTemplate } from './layout';
import type { EditorLine } from './layout';
import { characters, exampleValues, fieldBreakPoints, fieldText, letterSpacing, lineSpacing, splitField } from './templates';
import type { LabelBlock, LabelField, LabelTemplate } from './templates';

const draft = defineModel<LabelTemplate>({ required: true });
const props = defineProps<{ fields: LabelField[]; liveValues: Record<string, string> | null; canPreview: boolean; message: string; problem: boolean }>();
const emit = defineEmits<{ save: []; sample: []; cancel: [] }>();
const selectedId = ref('');
const search = ref('');
const stage = ref<HTMLElement>();
const textBox = ref<HTMLTextAreaElement>();
const valueBox = ref<HTMLTextAreaElement>();
const selection = ref<{ start: number; end: number; inValue: boolean }>();
const selected = computed(() => draft.value.blocks.find(block => block.id === selectedId.value));
const values = computed(() => ({ ...exampleValues(props.fields), ...props.liveValues }));
const fieldId = computed(() => selected.value?.fieldId ?? '');
const original = computed(() => fieldText(values.value[fieldId.value] || ''));
const points = computed(() => draft.value.breaks?.[fieldId.value] ?? []);
const display = computed(() => splitField(original.value, points.value).join('\n'));
const valueWarning = ref('');
watch([selectedId, fieldId, original], () => { valueWarning.value = ''; });
const spacing = computed({
  get: () => selected.value?.lineSpacing ?? lineSpacing.default,
  set: (value: number) => { if (selected.value) selected.value.lineSpacing = value; },
});
const mixedSpacing = computed(() => draft.value.blocks.some(b => (b.lineSpacing ?? lineSpacing.default) !== spacing.value));
function applySpacingToAll() {
  for (const block of draft.value.blocks) block.lineSpacing = spacing.value;
}
const tracking = computed({
  get: () => selected.value?.letterSpacing ?? letterSpacing.default,
  set: (value: number) => { if (selected.value) selected.value.letterSpacing = value; },
});
const mixedTracking = computed(() => draft.value.blocks.some(b => (b.letterSpacing ?? letterSpacing.default) !== tracking.value));
function applyTrackingToAll() {
  for (const block of draft.value.blocks) block.letterSpacing = tracking.value;
}
function blockName(block: LabelBlock) {
  return props.fields.find(field => field.id === block.fieldId)?.name || block.text.split('\n')[0].slice(0, 16) || '固定文字';
}
const visibleFields = computed(() => props.fields.filter(field => field.name.includes(search.value.trim())));
const draftValid = computed(() => validTemplate(draft.value));
const preview = computed(() => {
  const lines: EditorLine[] = [];
  if (!draftValid.value) return { image: '', lines, error: '填写有效的尺寸和元素属性后显示预览。' };
  try {
    const image = labelImage(values.value, draft.value, {}, lines);
    return { image, lines, error: '' };
  } catch (error) {
    return { image: '', lines: [], error: error instanceof Error ? error.message : '请检查模板排版。' };
  }
});
const hasMissingField = computed(() => draft.value.blocks.some(block => block.fieldId && !props.fields.some(field => field.id === block.fieldId)));
const horizontalInset = computed(() => draft.value.margin / draft.value.width * 100);
const verticalInset = computed(() => draft.value.margin / draft.value.height * 100);

let drag: { id: string; pointer: number; clientX: number; clientY: number; x: number; y: number; width: number; height: number } | undefined;
watch(() => draft.value.id, () => { selectedId.value = draft.value.blocks[0]?.id || ''; }, { immediate: true });

// Prefix text is editable. For live fields we store only the positions of line breaks.
function syncSelection() {
  const box = document.activeElement;
  if (box instanceof HTMLTextAreaElement && (box === textBox.value || box === valueBox.value)) {
    selection.value = { start: box.selectionStart, end: box.selectionEnd, inValue: box === valueBox.value };
  }
}

function editValue(event: Event) {
  const box = event.target as HTMLTextAreaElement;
  const next = fieldBreakPoints(original.value, box.value);
  if (!next) {
    const cursor = selection.value?.inValue ? selection.value.start : box.selectionStart;
    box.value = display.value;
    box.setSelectionRange(cursor, cursor);
    valueWarning.value = '字段值只能在两个字符之间换行，不能改字或插入空行。';
  } else {
    valueWarning.value = '';
    // A shorter sample must not clear other break points that only longer records use.
    const length = characters(original.value).length;
    const kept = points.value.filter(point => point >= length);
    const rules = { ...draft.value.breaks };
    if (next.length || kept.length) rules[fieldId.value] = [...next, ...kept];
    else delete rules[fieldId.value];
    draft.value.breaks = rules;
  }
  syncSelection();
}

async function placeCaret(event: PointerEvent, line: EditorLine) {
  if (event.button !== 0 || !stage.value) return;
  const bounds = stage.value.getBoundingClientRect();
  const x = (event.clientX - bounds.left) * 100 / bounds.width;
  selectedId.value = line.blockId;
  let distance = Infinity, offset = 0, inValue = false;
  // At the seam use the prefix, so Enter after a colon keeps working even with an empty value.
  for (const stops of [line.stops, line.valueStops]) {
    for (const stop of stops) {
      const delta = Math.abs(stop.x - x);
      if (delta < distance) {
        distance = delta;
        offset = stop.offset;
        inValue = stops === line.valueStops;
      }
    }
  }
  await nextTick();
  const box = inValue ? valueBox.value : textBox.value;
  if (!box) return;
  box.focus({ preventScroll: true });
  box.setSelectionRange(offset, offset);
  syncSelection();
}

const highlights = computed(() => {
  const range = selection.value;
  if (!range) return [];
  return preview.value.lines.filter(line => line.blockId === selectedId.value).flatMap(line => {
    const stops = (range.inValue ? line.valueStops : line.stops)
      .filter(stop => stop.offset >= range.start && stop.offset <= range.end);
    if (!stops.length) return [];
    const x = stops[0].x;
    return [{ left: x + '%', top: line.top + '%', height: line.height + '%',
      width: Math.max(0, stops[stops.length - 1].x - x) + '%' }];
  });
});

function handlePosition(block: LabelBlock) {
  const lines = preview.value.lines.filter(line => line.blockId === block.id);
  const left = lines.length ? Math.min(...lines.map(line => line.left)) : block.x;
  return { left: `max(2px, ${left}%)`, top: `${block.y}%` };
}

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
            <span v-for="(line, i) in preview.lines" :key="i" class="text-line" aria-hidden="true"
              :style="{ left: line.left + '%', top: line.top + '%', width: line.width + '%', height: line.height + '%' }"
              @pointerdown.prevent="placeCaret($event, line)"></span>
            <span v-for="(style, i) in highlights" :key="'sel' + i" class="text-selection"
              :class="{ caret: selection?.start === selection?.end }" aria-hidden="true" :style="style"></span>
            <button v-for="block in draft.blocks" :key="block.id" type="button" class="canvas-marker" :class="{ selected: block.id === selectedId }"
              :style="handlePosition(block)"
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
      <div class="text-controls" @keydown.stop @focusin="syncSelection" @focusout="selection = undefined"
        @keyup="syncSelection" @click="syncSelection">
        <label>{{ selected.fieldId ? '字段前缀' : '固定文字' }}
          <textarea :key="selected.id" ref="textBox" v-model="selected.text" maxlength="100" rows="2"
            placeholder="按回车换行" @input="syncSelection" @select="syncSelection"
            @selectionchange="syncSelection"></textarea>
        </label>
        <label v-if="selected.fieldId">字段值（仅换行）
          <textarea :key="selected.id + fieldId" ref="valueBox" :value="display" rows="2" spellcheck="false"
            :disabled="!original" placeholder="当前字段为空" @input="editValue" @select="syncSelection"
            @selectionchange="syncSelection"></textarea>
        </label>
      </div>
      <p v-if="valueWarning" class="error" role="alert">{{ valueWarning }}</p>
      <p v-else class="hint">点击画布或输入框里的文字，在任意两个字符之间按回车换行。{{ selected.fieldId ? '字段值只调整排版，不改原表。' : '' }}</p>
      <p v-if="fieldId && points.length" class="hint">此模板在「{{ blockName(selected) }}」第 {{ points.join('、') }} 个字符后换行。较短的值会跳过超出长度的位置。</p>
      <div class="designer-dimensions">
        <label>字号（mm）<input v-model.number="selected.font" type="number" min="1" max="35" step="0.1" /></label>
        <label>对齐<select v-model="selected.align"><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label>
        <label>横向（%）<input v-model.number="selected.x" type="number" min="0" max="100" step="0.1" /></label>
        <label>纵向（%）<input v-model.number="selected.y" type="number" min="0" max="100" step="0.01" /></label>
      </div>
      <div class="spacing-controls">
        <div class="spacing-row">
          <label>行距
            <input v-model.number="spacing" type="range" aria-label="行距" :aria-valuetext="spacing.toFixed(1) + ' 倍'"
              :min="lineSpacing.min" :max="lineSpacing.max" step="0.1" @keydown.stop />
            <span>{{ spacing.toFixed(1) }} 倍</span>
          </label>
          <button v-if="draft.blocks.length > 1" type="button" :disabled="!mixedSpacing"
            aria-label="将当前行距应用到全部元素" @click="applySpacingToAll">{{ mixedSpacing ? '应用到全部' : '行距已统一' }}</button>
        </div>
        <div class="spacing-row">
          <label>字符间距
            <input v-model.number="tracking" type="range" aria-label="字符间距" :aria-valuetext="tracking.toFixed(2) + ' 毫米'"
              :min="letterSpacing.min" :max="letterSpacing.max" :step="letterSpacing.step" @keydown.stop />
            <span>{{ tracking.toFixed(2) }} mm</span>
          </label>
          <button v-if="draft.blocks.length > 1" type="button" :disabled="!mixedTracking"
            aria-label="将当前字符间距应用到全部元素" @click="applyTrackingToAll">{{ mixedTracking ? '应用到全部' : '字距已统一' }}</button>
        </div>
        <p class="hint">字距往左调紧，往右调松。调到 0 恢复默认字距。</p>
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

<style scoped>
.text-controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(175px, 100%), 1fr)); gap: 10px; margin-top: 8px; }
.text-controls label { min-width: 0; }
.properties textarea {
  display: block; width: 100%; margin-top: 6px; padding: 8px 10px;
  font: inherit; line-height: 1.45; color: inherit; background: white;
  border: 1px solid #abb9cd; border-radius: 6px; resize: vertical;
}
.properties textarea:focus-visible { outline: 2px solid #2254a3; outline-offset: 2px; }
.spacing-controls { margin-top: 12px; padding-top: 10px; border-top: 1px solid #e1e8f2; font-size: 13px; }
.spacing-controls label, .spacing-row { display: flex; align-items: center; gap: 10px; }
.spacing-controls label { flex: 1; min-width: 0; white-space: nowrap; }
.spacing-controls label span { color: #2458a9; font-variant-numeric: tabular-nums; min-width: 66px; text-align: right; }
.spacing-controls input { flex: 1; min-width: 40px; margin: 0; padding: 0; border: 0; height: 24px; background: transparent; cursor: pointer; accent-color: #2458a9; }
.spacing-row { flex-wrap: wrap; margin-bottom: 8px; }
.spacing-row label { flex-basis: 180px; display: grid; grid-template-columns: 4em minmax(40px, 1fr) auto; }
.spacing-row input { width: 100%; }
@media (max-width: 340px) {
  .spacing-row label { gap: 5px; grid-template-columns: auto minmax(40px, 1fr) auto; }
}
.spacing-row button { padding: 3px 8px; min-height: 28px; font-size: 12px; }
.spacing-controls .hint { margin-top: 3px; overflow-wrap: anywhere; }
.stage { border: 0; outline: 1px dashed #527bb44d; }
.stage button.canvas-marker {
  transform: translate(calc(-100% - 2px), -50%); width: 16px; height: 16px;
  min-height: 16px; font-size: 11px; line-height: 1;
}
.text-line { position: absolute; min-width: 4px; cursor: text; }
.text-line:hover { background: #2458a90c; outline: 1px solid #2458a938; }
.text-selection { position: absolute; background: #2458a939; pointer-events: none; }
.text-selection.caret { min-width: 1.5px; background: #2458a9; }
@media (prefers-reduced-motion: no-preference) {
  .text-selection.caret { animation: blink 1.1s step-end infinite; }
  @keyframes blink { 50% { opacity: 0; } }
}
</style>
