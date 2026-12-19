import { validBlock } from './templates';
import type { LabelTemplate } from './templates';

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
    && Array.isArray(template.blocks) && template.blocks.every(validBlock);
}

export function labelImage(values: Record<string, string>, template: LabelTemplate): string {
  if (!validTemplate(template)) throw new Error('请检查模板的名称、尺寸、边距和元素属性。');
  const canvas = document.createElement('canvas');
  const pixelsPerMm = 300 / 25.4;
  canvas.width = Math.round(template.width * pixelsPerMm);
  canvas.height = Math.round(template.height * pixelsPerMm);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前客户端无法生成吊牌图片。');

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
  for (const block of template.blocks) {
    const value = (block.text + (block.fieldId ? values[block.fieldId] || '' : '')).replace(/\s+/g, ' ').trim();
    const relativeX = block.x / 100 * contentWidth;
    const maxWidth = block.align === 'center' ? 2 * Math.min(relativeX, contentWidth - relativeX)
      : block.align === 'right' ? relativeX : contentWidth - relativeX;
    if (!value || maxWidth < 1) continue;
    ctx.font = `${block.bold ? 700 : 500} ${block.font * pixelsPerMm}px ${font}`;
    ctx.textAlign = block.align;
    ctx.fillText(value, margin + relativeX, margin + block.y / 100 * contentHeight, maxWidth);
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
