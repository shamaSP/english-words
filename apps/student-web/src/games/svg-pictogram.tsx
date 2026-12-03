import { useId } from 'react';

/**
 * Pen-піктограма всередині SVG гри (Catch §6.2, Pop Rush §9.1: modality = pictogram). Файл намальовано `currentColor`,
 * тому як `<image>` він був би чорним: зображення стає альфа-маскою, а колір — чорнило гри (DS §9A).
 */
export function SvgPictogram({
  href,
  x,
  y,
  size,
  fill,
}: {
  href: string;
  x: number;
  y: number;
  size: number;
  fill: string;
}) {
  const id = `pict-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <g data-pictogram={href} style={{ pointerEvents: 'none' }}>
      <mask
        id={id}
        maskUnits="userSpaceOnUse"
        x={x}
        y={y}
        width={size}
        height={size}
        style={{ maskType: 'alpha' }}
      >
        <image
          href={href}
          x={x}
          y={y}
          width={size}
          height={size}
          preserveAspectRatio="xMidYMid meet"
        />
      </mask>
      <rect x={x} y={y} width={size} height={size} fill={fill} mask={`url(#${id})`} />
    </g>
  );
}
