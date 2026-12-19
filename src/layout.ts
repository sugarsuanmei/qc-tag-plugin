import { fieldText, splitField, validBlock } from './templates';
import type { FieldBreaks, LabelTemplate } from './templates';

export type Size = { width: number; height: number };
export type Layout = {
  title: string;
  showName: boolean;
  titleY: number;
  titleSize: number;
  numberY: number;
  numberSize: number;
  nameY: number;
  nameSize: number;
};
export const sizes: Size[] = [
  { width: 40, height: 60 },
  { width: 50, height: 80 },
  { width: 60, height: 90 },
];

export function validSize({ width, height }: Size): boolean {
  return [width, height].every(value => Number.isFinite(value) && value >= 15 && value <= 200);
}

export function validLayout(layout: Layout): boolean {
  return typeof layout.title === 'string' && layout.title.length <= 40 && typeof layout.showName === 'boolean'
    && [layout.titleY, layout.numberY, layout.nameY].every(value => Number.isFinite(value) && value >= 10 && value <= 90)
    && [layout.titleSize, layout.numberSize, layout.nameSize].every(value => Number.isFinite(value) && value >= 1 && value <= 35);
}

export function validTemplate(template: LabelTemplate): boolean {
  return typeof template.name === 'string' && Boolean(template.name.trim()) && validSize(template)
    && Number.isFinite(template.margin) && template.margin >= 0 && template.margin * 2 < Math.min(template.width, template.height)
    && Array.isArray(template.blocks) && template.blocks.every(validBlock)
    && (template.breaks === undefined || (!!template.breaks && typeof template.breaks === 'object'
      && !Array.isArray(template.breaks) && Object.values(template.breaks).every(points =>
        Array.isArray(points) && points.every((p, i) => Number.isSafeInteger(p) && p > (i ? points[i - 1] : 0)))));
}

export function labelImage(values: Record<string, string>, template: LabelTemplate, overrides: FieldBreaks = {}): string {
  if (!validTemplate(template)) throw new Error('请检查模板的名称、尺寸、边距和元素属性。');
  const canvas = document.createElement('canvas');
  const pixelsPerMm = 300 / 25.4;
  canvas.width = Math.round(template.width * pixelsPerMm);
  canvas.height = Math.round(template.height * pixelsPerMm);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前客户端无法生成标签图片。');

  const { width, height } = canvas;
  const margin = template.margin * pixelsPerMm;
  const contentWidth = width - margin * 2;
  const contentHeight = height - margin * 2;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  ctx.rect(margin, margin, contentWidth, contentHeight);
  ctx.clip();
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'middle';
  const font = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", Arial, sans-serif';
  const rows = template.blocks.map(block => {
    const id = block.fieldId;
    const lines = splitField(fieldText(values[id] || ''), id ? overrides[id] ?? template.breaks?.[id] ?? [] : []);
    lines[0] = fieldText(block.text + lines[0]);
    return { block, lines: lines.map(s => s.trim()).filter(Boolean), y: block.y / 100 * contentHeight };
  }).filter(row => row.lines.length);
  for (const { block, lines, y } of rows) {
    const relativeX = block.x / 100 * contentWidth;
    const maxWidth = block.align === 'center' ? 2 * Math.min(relativeX, contentWidth - relativeX)
      : block.align === 'right' ? relativeX : contentWidth - relativeX;
    if (maxWidth < 1) continue;
    let size = block.font * pixelsPerMm;
    const fontAt = (px: number) => `${block.bold ? 700 : 500} ${px}px ${font}`;
    ctx.font = fontAt(size);
    ctx.textAlign = block.align;
    if (lines.length === 1) {
      ctx.fillText(lines[0], margin + relativeX, margin + y, maxWidth);
      continue;
    }

    // 只调整换行的字段。相邻的多行字段各自使用间隔的一半，单行字段保留原字号和位置。
    let top = 0, bottom = contentHeight;
    for (const other of rows) {
      const gap = other.lines.length > 1 ? Math.abs(y - other.y) / 2 : other.block.font * pixelsPerMm * 0.6;
      if (other.y < y) top = Math.max(top, other.y + gap);
      if (other.y > y) bottom = Math.min(bottom, other.y - gap);
    }
    if (bottom <= top) throw new Error('字段间距不足，请在模板里拉开上下间距再换行。');
    const longest = lines.reduce((width, text) => Math.max(width, ctx.measureText(text).width), 0);
    size = Math.min(size, (bottom - top) / (1.2 * lines.length), size * maxWidth / longest);
    ctx.font = fontAt(size);
    const spacing = size * 1.2;
    const fullHeight = spacing * lines.length;
    const start = Math.max(top, Math.min(y - fullHeight / 2, bottom - fullHeight));
    lines.forEach((text, i) => ctx.fillText(text, margin + relativeX, margin + start + (i + 0.5) * spacing, maxWidth));
  }
  return canvas.toDataURL('image/png');
}

export function printHtml(images: string[], { width, height }: Size): string {
  const pages = images.map(src => `<section class="hiprint-printPaper"><img src="${src}" alt="" /></section>`).join('');
  return `<style>
    @page { size: ${width}mm ${height}mm; margin: 0; }
    html, body { margin: 0; padding: 0; width: ${width}mm; }
    .qc-tags > section.hiprint-printPaper { display: block; box-sizing: border-box; width: ${width}mm; height: ${height}mm; overflow: hidden; position: static; margin: 0; padding: 0; border: 0; break-after: auto; page-break-after: auto; }
    .qc-tags > section.hiprint-printPaper + section.hiprint-printPaper { break-before: page; page-break-before: always; }
    /* HiPrint 的排版引擎会取整纸张高度。限制在当前页内，避免不足一像素的溢出另起空页。 */
    @media print {
      .qc-tags > section.hiprint-printPaper { max-height: 100vh; }
    }
    .qc-tags img { display: block; width: 100%; height: 100%; }
  </style><div class="qc-tags">${pages}</div>`;
}

export async function makePdf(images: string[], size: Size): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const format = [size.width, size.height];
  const orientation = size.width > size.height ? 'landscape' : 'portrait';
  const pdf = new jsPDF({ unit: 'mm', format, orientation, compress: true });
  for (const [index, image] of images.entries()) {
    if (index > 0) pdf.addPage(format, orientation);
    pdf.addImage(image, 'PNG', 0, 0, size.width, size.height, undefined, 'FAST');
  }
  return pdf.output('blob');
}
