<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { bitable } from '@lark-base-open/js-sdk';
import TemplateEditor from './TemplateEditor.vue';
import ManualBreaks from './ManualBreaks.vue';
import { labelImage, makePdf, validTemplate } from './layout';
import { usePrinter } from './usePrinter';
import { connectTemporarily } from './printWindow';
import type { PrinterConnection } from './printer';
import { maxBatch, readCheckedRows, readFields, readLabels, sameSelection } from './records';
import type { CheckedRows } from './records';
import { loadTemplates, saveTemplates } from './templateStorage';
import { copyTemplate, exampleValues, presetFor, sources } from './templates';
import type { FieldBreaks, LabelField, LabelTemplate, Preset, Source } from './templates';

const query = new URLSearchParams(window.location.search);
const sample = window.top === window && query.get('sample') === '1';
const sampleSource: Preset = query.get('table') === 'purchase' ? 'purchase' : 'qc';
const tableName = ref('');
const source = ref<Source | null>(null);
const fields = ref<LabelField[]>([]);
const templates = ref<LabelTemplate[]>([]);
const activeId = ref('');
const activeTemplate = computed(() => templates.value.find(template => template.id === activeId.value));
const draft = ref<LabelTemplate>();
const liveValues = ref<Record<string, string> | null>(null);
const templateMessage = ref('');
const templateError = ref(false);
const previewing = ref(false);
const checked = ref(sample ? 3 : 0);
const selectedRows = shallowRef<CheckedRows | null>(null);
const previewPosition = ref(1);
const previewRefresh = ref(0);
const previewValues = shallowRef<Record<string, string>>();
const rowBreaks = ref(new Map<string, FieldBreaks>());
const breakMessage = ref('');
const previewId = computed(() => selectedRows.value?.ids[previewPosition.value - 1] ?? String(previewPosition.value));
const printPreview = computed(() => {
  if (!previewValues.value || !activeTemplate.value) return { image: '', error: '' };
  try {
    const image = labelImage(previewValues.value, activeTemplate.value, rowBreaks.value.get(previewId.value));
    return { image, error: '' };
  } catch (error) {
    return { image: '', error: message(error) };
  }
});
const printPreviewError = ref('');
const inTable = ref(sample);
const selectionMessage = ref(sample ? '3 条示例记录' : '正在读取当前视图…');
const running = ref<'pdf' | 'print' | ''>('');
const result = ref('');
const resultError = ref(false);
const { connection, hosted, token, printerName, printers, phase, printerMessage, offlineList, quickPrinter,
  refreshPrinters, refreshingPrinters, refreshNotice, storeList,
  connect, startPrinter, disconnectPrinter } = usePrinter(source, running);
const title = computed(() => source.value === 'purchase' ? '采购标签打印'
  : source.value === 'qc' ? '质检吊牌打印' : tableName.value ? `${tableName.value} · 标签打印` : '标签打印');
watch(title, value => { document.title = value; }, { immediate: true });
const firstField = computed(() => fields.value.find(item => item.id === activeTemplate.value?.blocks[0]?.fieldId));
const canBuild = computed(() => inTable.value && checked.value > 0 && checked.value <= maxBatch && activeTemplate.value?.blocks.length && !draft.value && !running.value);

let refreshing = false;
let timer = 0;
let dispose: (() => void) | undefined;

function setSource(next: Source, currentFields: LabelField[], name: string) {
  source.value = next;
  tableName.value = name;
  fields.value = currentFields;
  templates.value = loadTemplates(next, currentFields);
  activeId.value = templates.value[0]?.id || '';
  closeEditor();
  result.value = '';
}

function closeEditor() {
  draft.value = undefined;
  liveValues.value = null;
  templateMessage.value = '';
  templateError.value = false;
}

function edit(mode: 'edit' | 'copy' | 'blank') {
  const template = activeTemplate.value;
  if (!template || running.value) return;
  closeEditor();
  result.value = '';
  draft.value = mode === 'blank'
    ? { id: crypto.randomUUID(), name: '新模板', width: template.width, height: template.height, margin: template.margin, blocks: [] }
    : copyTemplate(template);
  if (mode === 'copy') {
    draft.value.id = crypto.randomUUID();
    draft.value.name = `${template.name.slice(0, 36)} 副本`;
  }
}

function saveDraft() {
  if (!source.value || !draft.value || !validTemplate(draft.value) || !draft.value.blocks.length) return;
  const saved = copyTemplate(draft.value);
  saved.name = saved.name.trim();
  if (templates.value.some(template => template.id !== saved.id && template.name === saved.name)) {
    templateError.value = true;
    templateMessage.value = '已有同名模板，请换一个名称。';
    return;
  }
  const index = templates.value.findIndex(template => template.id === saved.id);
  if (index >= 0) templates.value.splice(index, 1, saved);
  else templates.value.push(saved);
  const permanent = saveTemplates(source.value, templates.value);
  activeId.value = saved.id;
  closeEditor();
  resultError.value = !permanent;
  result.value = permanent ? `已保存「${saved.name}」。` : '浏览器未允许保存，模板在当前页面有效。';
}

function clearSelection(reason: string) {
  selectedRows.value = null;
  inTable.value = false;
  checked.value = 0;
  selectionMessage.value = reason;
  tableName.value = '';
  source.value = null;
  templates.value = [];
  fields.value = [];
  closeEditor();
  result.value = '';
}

let refreshAgain = false;
async function refreshSelection() {
  if (sample || running.value) return;
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try {
    const rows = await readCheckedRows();
    if (running.value) return;
    if (!rows) {
      clearSelection('请打开支持行首勾选的数据表视图。');
      return;
    }
    const previous = selectedRows.value;
    if (rows.source !== source.value || previous?.viewId !== rows.viewId) {
      inTable.value = false;
      const [available, name] = await Promise.all([
        readFields(rows),
        rows.table.getName?.().catch(() => '') ?? '',
      ]);
      if (refreshAgain || running.value) return;
      if (rows.source !== source.value) setSource(rows.source, available, name);
      else {
        fields.value = available;
        tableName.value = name;
        liveValues.value = null;
      }
    }
    if (!sameSelection(previous, rows)) selectedRows.value = rows;
    inTable.value = true;
    checked.value = rows.ids.length;
    selectionMessage.value = checked.value ? `已勾选 ${checked.value} 条` : '请勾选左侧行首的复选框。';
  } catch (error) {
    clearSelection(message(error));
  } finally {
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; void refreshSelection(); }
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : '操作未完成，请重试。';
}

function sampleLabels(currentSource: Source) {
  const values = exampleValues(fields.value);
  const number = presetFor(currentSource)?.numberField;
  if (!number) return [values];
  return [1, 2, 3].map(index => ({ ...values, [number]: `${values[number].slice(0, -1)}${index}` }));
}

// 临时换行按记录 ID 保存。换序、翻页不串单，取消勾选或更换模板时清除。
watch(activeTemplate, () => rowBreaks.value.clear());
watch(selectedRows, rows => {
  const kept = new Set(rows?.ids);
  for (const id of rowBreaks.value.keys()) if (!kept.has(id)) rowBreaks.value.delete(id);
});
watch([selectedRows, activeTemplate], () => { previewPosition.value = 1; });

function changeBreaks(field: string, points?: number[]) {
  breakMessage.value = '';
  const id = previewId.value;
  const rules = { ...rowBreaks.value.get(id) };
  if (points) rules[field] = points;
  else delete rules[field];
  if (Object.keys(rules).length) rowBreaks.value.set(id, rules);
  else rowBreaks.value.delete(id);
}

function saveBreaks(field: string, points: number[]) {
  const template = activeTemplate.value;
  if (!source.value || !template || printPreview.value.error || running.value) return;
  const rules = { ...template.breaks };
  if (points.length) rules[field] = [...points];
  else delete rules[field];
  template.breaks = rules;
  changeBreaks(field);
  const saved = saveTemplates(source.value, templates.value);
  breakMessage.value = saved ? `已在本机更新「${template.name}」的换行设置。` : '浏览器未允许保存，换行仅在当前页面有效。';
}

watch([selectedRows, activeTemplate, draft, previewPosition, previewRefresh], async (_, __, onCleanup) => {
  previewValues.value = undefined;
  breakMessage.value = '';
  printPreviewError.value = '';
  const rows = selectedRows.value;
  const template = activeTemplate.value;
  const current = source.value;
  const position = previewPosition.value - 1;
  if (!current || !template || draft.value || (!sample && !rows?.ids[position])) return;

  let currentRequest = true;
  onCleanup(() => { currentRequest = false; });
  try {
    const values = rows
      ? (await readLabels({ ...rows, ids: [rows.ids[position]] }, template.blocks.map(item => item.fieldId)))[0]
      : sampleLabels(current)[position];
    await document.fonts.ready;
    if (currentRequest) previewValues.value = values;
  } catch (error) {
    if (currentRequest) printPreviewError.value = message(error);
  }
}, { flush: 'post' });

async function previewFirst() {
  if (!source.value || !draft.value || previewing.value) return;
  previewing.value = true;
  templateMessage.value = '';
  templateError.value = false;
  const template = draft.value;
  const current = source.value;
  try {
    const rows = sample ? null : await readCheckedRows();
    if (!sample && (!rows || rows.source !== current)) throw new Error('请在当前模板对应的表中勾选记录。');
    const labels = rows ? await readLabels({ ...rows, ids: rows.ids.slice(0, 1) }, template.blocks.map(item => item.fieldId)) : sampleLabels(current);
    if (draft.value === template) liveValues.value = labels[0];
  } catch (error) {
    if (draft.value === template) {
      liveValues.value = null;
      templateError.value = true;
      templateMessage.value = message(error);
    }
  } finally {
    previewing.value = false;
  }
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function run(action: 'pdf' | 'print') {
  if (!canBuild.value || !source.value || !activeTemplate.value) return;
  if (action === 'print' && refreshingPrinters.value) return;
  refreshNotice.value = '';
  running.value = action;
  result.value = '';
  resultError.value = false;
  const template = copyTemplate(activeTemplate.value);
  const current = source.value;
  const printer = printerName.value || quickPrinter.value;
  let temporary: PrinterConnection | undefined;

  try {
    // Keep the browser's user gesture and wait for a verified printer before reading the batch.
    if (action === 'print' && quickPrinter.value) {
      temporary = await connectTemporarily(token.value, storeList, printer);
    }
    const client = temporary ?? connection.value;
    if (action === 'print' && (!client?.connected || (!temporary && !printers.value.some(item => item.name === printer)))) {
      throw new Error('请连接打印客户端并选定标签打印机。');
    }
    const rows = sample ? null : await readCheckedRows();
    if (!sample && (!rows || rows.source !== current || !sameSelection(rows, selectedRows.value))) {
      throw new Error('数据表、视图或勾选记录已变化，请核对最新预览后重试。');
    }
    const boundFields = template.blocks.map(item => item.fieldId).filter(Boolean);
    if (boundFields.some(id => !fields.value.some(field => field.id === id))) throw new Error('模板里有字段已不存在，请重新绑定。');
    const labels = rows ? await readLabels(rows, boundFields) : sampleLabels(current);
    await document.fonts.ready;
    const images = labels.map((values, index) => {
      const id = rows?.ids[index] ?? String(index + 1);
      if (!presetFor(current) && !template.blocks.some(b => b.text.trim() || values[b.fieldId])) {
        throw new Error(`第 ${index + 1} 张标签没有可打印的内容，请编辑模板，选择有值的字段。`);
      }
      return labelImage(values, template, rowBreaks.value.get(id));
    });
    const pdf = action === 'pdf' ? await makePdf(images, template) : null;
    if (rows && !sameSelection(rows, await readCheckedRows())) {
      throw new Error('勾选记录或当前视图已变化，本次未提交，请核对预览后重试。');
    }
    if (pdf) {
      const safeName = template.name.replace(/[<>:"/\\|?*]/g, '-');
      download(pdf, `${safeName}-${template.width}x${template.height}mm-${images.length}张.pdf`);
      result.value = `已生成 ${images.length} 张标签 PDF。`;
    } else if (client) {
      await client.print(printer, images, template);
      result.value = `已向「${printer}」提交 ${images.length} 张标签。`;
    }
  } catch (error) {
    resultError.value = true;
    result.value = message(error);
  } finally {
    temporary?.disconnect();
    running.value = '';
    void refreshSelection();
  }
}

onMounted(() => {
  if (sample) {
    setSource(sampleSource, sources[sampleSource].fields, sources[sampleSource].name);
    return;
  }
  if (window.top === window) {
    selectionMessage.value = '请从飞书插件侧边栏打开。';
    return;
  }
  dispose = bitable.base.onSelectionChange(() => void refreshSelection());
  timer = window.setInterval(() => { if (!refreshing) void refreshSelection(); }, 1200);
  void refreshSelection();
  startPrinter();
});

onUnmounted(() => {
  window.clearInterval(timer);
  dispose?.();
});
</script>

<template>
  <main class="panel">
    <header>
      <h1>{{ title }}</h1>
      <p class="selection" aria-live="polite">{{ selectionMessage }}</p>
    </header>

    <section v-if="source && inTable" class="block template-block" aria-label="模板">
      <label for="active-template">打印模板</label>
      <select id="active-template" v-model="activeId" :disabled="!!running || !!draft">
        <option v-for="template in templates" :key="template.id" :value="template.id">{{ template.name }} · {{ template.width }} × {{ template.height }} mm</option>
      </select>
      <p v-if="!draft && activeTemplate?.id === 'table-default' && activeTemplate.blocks.length === 1 && firstField" class="hint">
        当前打印「{{ firstField.name }}」。点「编辑模板」可以更换或添加本表字段。
      </p>
      <div v-if="!draft" class="template-tools">
        <button type="button" :disabled="!!running" @click="edit('edit')">编辑模板</button>
        <button type="button" :disabled="!!running" @click="edit('copy')">复制模板</button>
        <button type="button" :disabled="!!running" @click="edit('blank')">新建空白</button>
      </div>
      <TemplateEditor v-if="draft" v-model="draft" :fields="fields" :live-values="liveValues" :can-preview="checked > 0 && !previewing"
        :message="templateMessage" :problem="templateError" @save="saveDraft" @sample="previewFirst" @cancel="closeEditor" />
      <p v-if="checked > maxBatch" class="error">每批最多 {{ maxBatch }} 张，请分批操作。</p>
    </section>

    <section v-if="inTable && activeTemplate && !draft && checked" class="block print-preview" aria-label="打印预览">
      <div class="print-preview-header">
        <h2>打印预览</h2>
        <span class="print-preview-size">{{ activeTemplate.width }} × {{ activeTemplate.height }} mm</span>
      </div>
      <div class="print-preview-stage" aria-live="polite">
        <img v-if="printPreview.image" :src="printPreview.image" :alt="`第 ${previewPosition} 张标签预览`" />
        <p v-else-if="printPreviewError || printPreview.error" class="error">{{ printPreviewError || printPreview.error }}</p>
        <p v-else class="hint">正在读取第 {{ previewPosition }} 条…</p>
      </div>
      <div class="print-preview-nav">
        <button type="button" :disabled="previewPosition === 1" @click="previewPosition--">上一张</button>
        <span aria-live="polite">{{ previewPosition }} / {{ checked }}</span>
        <button type="button" :disabled="previewPosition >= checked" @click="previewPosition++">下一张</button>
        <button type="button" class="preview-refresh" @click="previewRefresh++">刷新预览</button>
      </div>
      <ManualBreaks v-if="previewValues" :fields="fields" :template="activeTemplate" :values="previewValues"
        :overrides="rowBreaks.get(previewId)" :disabled="!!running" :can-save="!printPreview.error"
        @change="changeBreaks" @save="saveBreaks" />
      <p v-if="breakMessage" class="hint" role="status">{{ breakMessage }}</p>
    </section>

    <section class="block" aria-label="打印机">
      <div class="printer-heading">
        <label for="printer">打印机</label>
        <button v-if="phase === 'online' || offlineList" type="button" :disabled="!!running || refreshingPrinters"
          @click="refreshPrinters">{{ refreshingPrinters ? '刷新中…' : '刷新列表' }}</button>
      </div>
      <select id="printer" v-model="printerName" :disabled="!!running || refreshingPrinters || !printers.length">
        <option disabled value="">请选择打印机</option>
        <option v-for="printer in printers" :key="printer.name" :value="printer.name">{{ printer.displayName ? `${printer.displayName}（${printer.name}）` : printer.name }}</option>
      </select>
      <p class="hint" aria-live="polite">{{ printerMessage }}</p>
      <p v-if="refreshNotice" class="hint" role="status">{{ refreshNotice }}</p>
      <button v-if="hosted && phase === 'offline'" class="open-connection" :class="{ primary: !quickPrinter }" type="button"
        :disabled="!!running || refreshingPrinters" @click="connect('popup')">打开打印连接页</button>
      <details>
        <summary>{{ phase === 'online' ? '连接设置' : hosted ? '连接口令与直接连接' : '连接本地打印客户端' }}</summary>
        <div class="connect">
          <input v-model="token" type="password" aria-label="连接口令" placeholder="连接口令（如已设置）" autocomplete="off" :disabled="!!running" @keydown.enter="connect(hosted ? 'popup' : 'direct')" />
          <button type="button" :disabled="!!running || refreshingPrinters" @click="connect()">{{ hosted ? '直接连接' : '连接' }}</button>
        </div>
        <p class="hint">每张表分别记住本机选择。连接口令不写入浏览器存储。</p>
        <button v-if="connection" type="button" class="open-connection" :disabled="!!running || refreshingPrinters" @click="disconnectPrinter">断开并停止自动连接</button>
      </details>
    </section>

    <div class="actions">
      <button type="button" :disabled="!canBuild" @click="run('pdf')">{{ running === 'pdf' ? '正在生成…' : '导出 PDF' }}</button>
      <button type="button" class="primary" :disabled="!canBuild || !printerName || refreshingPrinters" @click="run('print')">
        {{ running === 'print' ? '正在提交…' : checked ? `打印 ${checked} 张` : '直接打印' }}
      </button>
    </div>
    <p v-if="result" :class="['result', { error: resultError }]" role="status">{{ result }}</p>
  </main>
</template>

<style scoped>
.printer-heading { display: flex; align-items: center; justify-content: space-between; }
.printer-heading button { min-height: 30px; padding: 4px 10px; font-size: 13px; }
.open-connection { width: 100%; margin-top: 10px; }
</style>
