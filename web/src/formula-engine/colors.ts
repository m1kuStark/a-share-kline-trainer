/** One palette for syntax and painting. Hex tokens are TDX BGR, not CSS RGB. */
const colors: Record<string, string> = { RED: '#ff0000', GREEN: '#00ff00', BLUE: '#0000ff', YELLOW: '#ffff00', WHITE: '#ffffff', BLACK: '#000000', CYAN: '#00ffff', MAGENTA: '#ff00ff', GRAY: '#808080', LIGRAY: '#c0c0c0', LIGHTGRAY: '#c0c0c0', BROWN: '#a52a2a', LIRED: '#ff8282', LIGREEN: '#82ff82', LIBLUE: '#8282ff', LICYAN: '#82ffff', LIMAGENTA: '#ff82ff', PINK: '#ffc0cb' }
export function formulaColor(token: string): string | undefined {
  const name = token.toUpperCase().replace(/^COLOR/, '');
  if (/^[0-9A-F]{6}$/.test(name)) return '#' + name.slice(4) + name.slice(2, 4) + name.slice(0, 2);
  return Object.hasOwn(colors, name) ? colors[name] : undefined;
}
