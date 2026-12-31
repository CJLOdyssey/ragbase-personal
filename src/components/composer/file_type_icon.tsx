import { fileTypeLabel, resolveFileTypeIconSrc } from '@/lib/ui/file_type_icons';

interface FileTypeIconProps {
  name: string;
  size?: number;
  className?: string;
}

/** 原型 rbFileIconMarkup：按文件名后缀展示内嵌文件类型图标。 */
export function FileTypeIcon({ name, size = 22, className }: FileTypeIconProps) {
  const src = resolveFileTypeIconSrc(name);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 原型内嵌 data URI 图标，避免 next/image 优化器处理
    <img
      className={className ? `rb-fileico ${className}` : 'rb-fileico'}
      src={src}
      width={size}
      height={size}
      alt={fileTypeLabel(name)}
      style={{ display: 'block', flexShrink: 0 }}
      draggable={false}
    />
  );
}
