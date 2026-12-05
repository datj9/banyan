interface Props {
  color?: string;
  size?: number;
  label?: string;
  className?: string;
}

export function CategoryChip({ color = '#94a3b8', size = 36, label, className }: Props) {
  const initial = (label ?? '?').trim().slice(0, 2).toUpperCase();
  return (
    <span
      aria-hidden={!label}
      className={[
        'inline-flex items-center justify-center rounded-lg text-[11px] font-bold text-white',
        className ?? '',
      ].join(' ')}
      style={{ width: size, height: size, background: color }}
    >
      {initial}
    </span>
  );
}
