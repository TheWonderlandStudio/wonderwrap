/** Colour helpers shared by config validation, asset generation and templates. */

export function normalizeHex(value, { field = 'color', allowAlpha = false } = {}) {
  if (typeof value !== 'string') throw new Error(`${field} must be a hex colour like "#4f46e5".`);
  let hex = value.trim().toLowerCase();
  if (!hex.startsWith('#')) hex = `#${hex}`;
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  const pattern = allowAlpha ? /^#[0-9a-f]{6}([0-9a-f]{2})?$/ : /^#[0-9a-f]{6}$/;
  if (!pattern.test(hex)) {
    throw new Error(`${field} must be a hex colour like "#4f46e5"${allowAlpha ? ' (3, 6 or 8 digits)' : ' (3 or 6 digits)'}.`);
  }
  return hex;
}

export function hexToRgb(hex) {
  const normalized = normalizeHex(hex);
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

export function rgbToHex({ r, g, b }) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Relative luminance (0 = black, 1 = white). */
export function luminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function isLight(hex) {
  return luminance(hex) > 0.45;
}

/** Mix `hex` toward `target` by `amount` (0..1). */
export function mix(hex, target, amount) {
  const a = hexToRgb(hex);
  const b = hexToRgb(target);
  return rgbToHex({
    r: a.r + (b.r - a.r) * amount,
    g: a.g + (b.g - a.g) * amount,
    b: a.b + (b.b - a.b) * amount,
  });
}

export function rgba(hex, alpha = 1) {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function androidColor(hex) {
  return `#ff${normalizeHex(hex).slice(1)}`;
}

export function xcodeColorComponents(hex) {
  const { r, g, b } = hexToRgb(hex);
  const byte = (n) => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;
  return { red: byte(r), green: byte(g), blue: byte(b), alpha: '0xFF' };
}

export function swiftUIColor(hex) {
  const { r, g, b } = hexToRgb(hex);
  return `UIColor(red: ${(r / 255).toFixed(4)}, green: ${(g / 255).toFixed(4)}, blue: ${(b / 255).toFixed(4)}, alpha: 1.0)`;
}
