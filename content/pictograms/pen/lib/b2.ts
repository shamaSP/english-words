// Хелпери для піктограм пакета batch-002 (DS v1.3 §9A). Лише абсолютні команди M L H V C Q Z.
const f = (n: number) => +n.toFixed(2);
const K = 0.5523;

/** Овал як замкнений шлях з кривих Безьє. */
export const oval = (cx: number, cy: number, rx: number, ry = rx): string =>
  `M${f(cx - rx)} ${f(cy)} C${f(cx - rx)} ${f(cy - K * ry)} ${f(cx - K * rx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)} C${f(cx + K * rx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - K * ry)} ${f(cx + rx)} ${f(cy)} C${f(cx + rx)} ${f(cy + K * ry)} ${f(cx + K * rx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)} C${f(cx - K * rx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + K * ry)} ${f(cx - rx)} ${f(cy)} Z`;

/** Вежа з зубцями: n зубців між x0 і x1, верх зубців y, висота зубця h, низ bottom. */
export const tower = (x0: number, x1: number, y: number, h: number, n: number, bottom: number) => {
  const w = (x1 - x0) / (2 * n - 1);
  let d = `M${f(x0)} ${bottom} L${f(x0)} ${f(y - h)}`;
  for (let i = 0; i < n; i++) {
    const a = x0 + 2 * i * w;
    d += ` L${f(a + w)} ${f(y - h)}`;
    if (i < n - 1) d += ` L${f(a + w)} ${y} L${f(a + 2 * w)} ${y} L${f(a + 2 * w)} ${f(y - h)}`;
  }
  return `${d} L${f(x1)} ${bottom} Z`;
};
