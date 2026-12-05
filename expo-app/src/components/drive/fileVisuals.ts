import {
  File as FileIcon,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Presentation,
  type LucideIcon,
} from '../common/icons';
import { classifyMimeType } from '../../utils/formatters';

export interface FileVisual {
  Icon: LucideIcon;
  color: string;
  tint: string;
}

/** Google Drive file-type colours: red PDF/media, blue docs, green sheets, amber slides, grey archives. */
export function getFileVisual(mimeType: string | null | undefined, fileName: string | null | undefined): FileVisual {
  const kind = classifyMimeType(mimeType, fileName);
  const name = (fileName || '').toLowerCase();
  if (kind === 'image') return { Icon: ImageIcon, color: '#D93025', tint: '#FCE8E6' };
  if (kind === 'video') return { Icon: Film, color: '#D93025', tint: '#FCE8E6' };
  if (kind === 'audio') return { Icon: Music, color: '#E37400', tint: '#FEF0E0' };
  if (/\.pdf$/.test(name) || mimeType === 'application/pdf') return { Icon: FileText, color: '#D93025', tint: '#FCE8E6' };
  if (/\.(xls|xlsx|csv|ods|numbers)$/.test(name)) return { Icon: FileSpreadsheet, color: '#188038', tint: '#E6F4EA' };
  if (/\.(ppt|pptx|odp|key)$/.test(name)) return { Icon: Presentation, color: '#F29900', tint: '#FEF7E0' };
  if (/\.(zip|rar|7z|tar|gz|apk|dmg)$/.test(name)) return { Icon: FileArchive, color: '#5F6368', tint: '#EEF0F1' };
  if (/\.(doc|docx|txt|rtf|odt|md|pages)$/.test(name)) return { Icon: FileText, color: '#1A73E8', tint: '#E8F0FE' };
  return { Icon: FileIcon, color: '#5F6368', tint: '#EEF0F1' };
}
