import { bitable } from '@lark-base-open/js-sdk';
import type { IGridView, ITable } from '@lark-base-open/js-sdk';
import { presetFor, sources } from './templates';
import type { LabelField, Preset, Source } from './templates';

export const maxBatch = 100;
export type CheckedRows = { source: Source; table: ITable; viewId: string; ids: string[] };

export function sameSelection(a: CheckedRows | null, b: CheckedRows | null) {
  return !!a && !!b && a.source === b.source && a.viewId === b.viewId
    && a.ids.length === b.ids.length && a.ids.every((id, index) => id === b.ids[index]);
}

export async function readCheckedRows(): Promise<CheckedRows | null> {
  const selection = await bitable.base.getSelection();
  if (!selection.tableId || !selection.viewId) return null;
  // 两张旧表沿用原来的模板和打印机存储键，其他表按多维表格和数据表隔离。
  const preset = (Object.keys(sources) as Preset[]).find(key => sources[key].tableId === selection.tableId);
  const source: Source = preset ?? `table:${selection.baseId ?? ''}:${selection.tableId}`;

  const table = await bitable.base.getTableById(selection.tableId);
  const view = await table.getViewById(selection.viewId) as Partial<IGridView>;
  if (typeof view.getSelectedRecordIdList !== 'function') throw new Error('请切换到支持行首勾选的表格视图。');
  const ids = [...new Set((await view.getSelectedRecordIdList()).filter(Boolean))];
  return { source, table, viewId: selection.viewId, ids };
}

export async function readFields({ source, table }: CheckedRows): Promise<LabelField[]> {
  const current = await table.getFieldMetaList();
  const preset = presetFor(source)?.fields;
  return current.map(field => ({ id: field.id, name: field.name, isPrimary: field.isPrimary,
    example: preset?.find(item => item.id === field.id)?.example }));
}

export async function readLabels({ table, ids, source }: CheckedRows, fieldIds: string[]): Promise<Record<string, string>[]> {
  if (!ids.length) throw new Error('请勾选左侧行首的复选框。');
  if (ids.length > maxBatch) throw new Error(`单批最多 ${maxBatch} 张，请分批操作。`);
  const required = presetFor(source)?.numberField;
  const fields = [...new Set(fieldIds.filter(Boolean))];
  if (required && !fields.includes(required)) fields.push(required);
  const groups: Record<string, string>[] = [];
  const batchSize = Math.max(1, Math.min(8, Math.floor(32 / Math.max(1, fields.length))));
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = await Promise.all(ids.slice(offset, offset + batchSize).map(async (id, index) => {
      const cells = await Promise.all(fields.map(async field => [field, (await table.getCellString(field, id))?.trim() || '']));
      const values: Record<string, string> = Object.fromEntries(cells);
      if (required && !values[required]) throw new Error(`勾选的第 ${offset + index + 1} 行缺少生产编号，请核对后再提交。`);
      return values;
    }));
    groups.push(...batch);
  }
  return groups;
}
