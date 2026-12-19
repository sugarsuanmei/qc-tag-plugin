import { bitable } from '@lark-base-open/js-sdk';
import type { IGridView, ITable } from '@lark-base-open/js-sdk';
import { sources } from './templates';
import type { LabelField, Source } from './templates';

export const maxBatch = 100;
export type CheckedRows = { source: Source; table: ITable; ids: string[] };

export async function readCheckedRows(): Promise<CheckedRows | null> {
  const selection = await bitable.base.getSelection();
  if (!selection.tableId || !selection.viewId) return null;
  const source = (Object.keys(sources) as Source[]).find(key => sources[key].tableId === selection.tableId);
  if (!source) return null;

  const table = await bitable.base.getTableById(selection.tableId);
  const view = await table.getViewById(selection.viewId) as Partial<IGridView>;
  if (typeof view.getSelectedRecordIdList !== 'function') throw new Error('请切换到支持行首勾选的表格视图。');
  const ids = [...new Set((await view.getSelectedRecordIdList()).filter(Boolean))];
  return { source, table, ids };
}

export async function readFields({ source, table }: CheckedRows): Promise<LabelField[]> {
  const current = await table.getFieldMetaList();
  const preset = sources[source].fields;
  return current.map(field => ({ id: field.id, name: field.name, example: preset.find(item => item.id === field.id)?.example }));
}

export async function readLabels({ table, ids, source }: CheckedRows, fieldIds: string[]): Promise<Record<string, string>[]> {
  if (!ids.length) throw new Error('请勾选左侧行首的复选框。');
  if (ids.length > maxBatch) throw new Error(`单批最多 ${maxBatch} 张，请分批操作。`);
  const required = sources[source].numberField;
  const fields = [...new Set([required, ...fieldIds.filter(Boolean)])];
  const groups: Record<string, string>[] = [];
  const batchSize = Math.max(1, Math.min(8, Math.floor(32 / fields.length)));
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = await Promise.all(ids.slice(offset, offset + batchSize).map(async (id, index) => {
      const cells = await Promise.all(fields.map(async field => [field, (await table.getCellString(field, id))?.trim() || '']));
      const values: Record<string, string> = Object.fromEntries(cells);
      if (!values[required]) throw new Error(`勾选的第 ${offset + index + 1} 行缺少生产编号，请核对后再提交。`);
      return values;
    }));
    groups.push(...batch);
  }
  return groups;
}
