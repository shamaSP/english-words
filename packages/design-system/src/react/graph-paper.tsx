/**
 * Папір у клітинку (§7.2–7.3): білий фон + блакитна сітка (крок — grid.step) з ледь помітною нерівністю ліній.
 * Плитка — SVG data-URI (повторюється), без CSS-градієнта ідеальних ліній. Генерується один раз на модуль.
 */
import type { CSSProperties, ReactNode } from 'react';
import { gridLines } from '../pen.ts';
import { color, grid } from '../tokens.ts';

const TILE = grid.step * 8; // 8 клітинок; кратне кроку — шви плитки не видно

export function graphPaperTileSvg(seed = 7): string {
  const lines = gridLines(TILE, TILE, grid.step, seed, grid.jitter * 2);
  const body = lines
    .map(
      (l) =>
        `<line x1="${l.x1.toFixed(2)}" y1="${l.y1.toFixed(2)}" x2="${l.x2.toFixed(2)}" y2="${l.y2.toFixed(2)}" stroke-opacity="${l.opacity.toFixed(2)}"/>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}"><g stroke="${color.grid}" stroke-width="${grid.stroke}" fill="none">${body}</g></svg>`;
}

const TILE_URL = `url("data:image/svg+xml,${encodeURIComponent(graphPaperTileSvg())}")`;

export const graphPaperStyle: CSSProperties = {
  backgroundColor: color.paper,
  backgroundImage: TILE_URL,
  backgroundSize: `${TILE}px ${TILE}px`,
};

export function GraphPaper({
  children,
  style,
  className,
}: {
  children?: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <div className={className} style={{ ...graphPaperStyle, ...style }}>
      {children}
    </div>
  );
}
