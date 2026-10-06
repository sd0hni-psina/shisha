import { describe, expect, it } from 'vitest';

// Vitest blanks CSS imports (even ?raw) unless css.include is set, so the files are read from disk.
// The app program has no Node types; this is the slice of node:fs the test needs.
type Fs = {
  readFileSync(path: URL, encoding: 'utf8'): string;
  readdirSync(path: URL, options: { recursive: true; encoding: 'utf8' }): string[];
};
const fsModule = 'node:fs';
const fs = (await import(/* @vite-ignore */ fsModule)) as unknown as Fs;

const srcDir = new URL('../', import.meta.url);
const tokensCss = fs.readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

// Expected values are copied by hand from tech.md §12 (v3), not from tokens.css.
const DARK_PALETTE: Record<string, string> = {
  '--bg': '#0B0D12',
  '--surf': '#12151C',
  '--surf2': '#191D27',
  '--line': '#262B38',
  '--tx': '#EEF1F7',
  '--mu': '#8C95A8',
  '--ac': '#8B9BFF',
  '--acink': '#0B0D12',
  '--gr': '#4FD1A5',
  '--ye': '#F2C94C',
  '--re': '#FF6B81',
  '--reink': '#12040A',
  '--field': '#090B0F',
  '--wall': '#3A4256',
  '--tfree': '#12151C',
  '--tline': '#303749',
  '--scrim': 'rgb(0 0 0 / 0.6)',
};

const LIGHT_PALETTE: Record<string, string> = {
  '--bg': '#F4F5F9',
  '--surf': '#FFFFFF',
  '--surf2': '#EBEDF4',
  '--line': '#DADEE8',
  '--tx': '#14161C',
  '--mu': '#5B6478',
  '--ac': '#4353E0',
  '--acink': '#FFFFFF',
  '--gr': '#148F68',
  '--ye': '#9C7200',
  '--re': '#D0304F',
  '--reink': '#FFFFFF',
  '--field': '#FBFBFD',
  '--wall': '#B6BCCB',
  '--tfree': '#FFFFFF',
  '--tline': '#C7CCDA',
  '--scrim': 'rgb(20 22 28 / 0.32)',
};

// Same in both themes, so they live on :root only.
const SHARED: Record<string, string> = {
  '--r': '10px',
  '--rs': '8px',
  '--rp': '999px',
  '--lh': '1.25',
  '--sp1': '2px',
  '--sp2': '4px',
  '--sp3': '6px',
  '--sp4': '8px',
  '--sp5': '10px',
  '--sp6': '12px',
  '--sp7': '14px',
  '--sp8': '16px',
  '--sp9': '18px',
  '--sp10': '24px',
  '--fs10': '10px',
  '--fs11': '11px',
  '--fs12': '12px',
  '--fs13': '13px',
  '--fs14': '14px',
  '--fs15': '15px',
  '--fs16': '16px',
  '--fs17': '17px',
  '--fs18': '18px',
  '--fs20': '20px',
  '--fs44': '44px',
  '--h-lg': '52px',
  '--h-md': '46px',
  '--h-sm': '38px',
  '--ib': '44px',
  '--tabbar': '64px',
  '--cnt': '18px',
  '--task-w': '236px',
  '--task-h': '112px',
  '--ring': '196px',
  '--ring-w': '12px',
  '--label-min': '12px',
  '--target': '44px',
  // v5: the layout editor rail, its tool buttons and the inspector.
  '--rail': '58px',
  '--tool': '50px',
  '--insp': '224px',
};

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function stripComments(css: string): string {
  // Keep newlines so reported line numbers stay true.
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Returns the body of the first block whose prelude matches, searching balanced braces. */
function blockBody(css: string, prelude: RegExp): string | null {
  const match = prelude.exec(css);
  if (!match) {
    return null;
  }
  const open = css.indexOf('{', match.index + match[0].length - 1);
  if (open < 0) {
    return null;
  }
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(open + 1, i);
      }
    }
  }
  return null;
}

function customProperties(body: string): Map<string, string> {
  const props = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
    const name = m[1];
    const value = m[2];
    if (name !== undefined && value !== undefined) {
      props.set(name, normalize(value));
    }
  }
  return props;
}

function colorScheme(body: string): string | null {
  const m = /(?:^|[;{\s])color-scheme\s*:\s*([^;]+);/.exec(body);
  return m?.[1] !== undefined ? normalize(m[1]) : null;
}

const css = stripComments(tokensCss);

describe('tokens.css themes', () => {
  // The first ":root {" is the dark theme; the light ones carry an attribute or :not().
  const dark = blockBody(css, /(^|\n):root\s*\{/);
  const light = blockBody(css, /:root\[data-theme=['"]light['"]\]\s*\{/);
  const media = blockBody(css, /@media\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)\s*\{/);
  const system = media === null ? null : blockBody(media, /:root:not\(\[data-theme\]\)\s*\{/);

  it('defines the dark palette and every v3 token on :root', () => {
    expect(dark).not.toBeNull();
    const props = customProperties(dark ?? '');
    for (const [name, value] of Object.entries({ ...DARK_PALETTE, ...SHARED })) {
      expect(props.get(name), name).toBe(normalize(value));
    }
    expect(colorScheme(dark ?? '')).toBe('dark');
  });

  it('declares the font stacks with local families first and system fallbacks', () => {
    const props = customProperties(dark ?? '');
    expect(props.get('--fu')).toBe("'onest', system-ui, sans-serif");
    expect(props.get('--fm')).toBe("'ibm plex mono', ui-monospace, monospace");
  });

  it('defines the light palette and light scrim under data-theme="light"', () => {
    expect(light).not.toBeNull();
    const props = customProperties(light ?? '');
    for (const [name, value] of Object.entries(LIGHT_PALETTE)) {
      expect(props.get(name), name).toBe(normalize(value));
    }
    expect(colorScheme(light ?? '')).toBe('light');
  });

  it('applies the system light theme only while no theme is picked', () => {
    expect(system).not.toBeNull();
    const props = customProperties(system ?? '');
    for (const [name, value] of Object.entries(LIGHT_PALETTE)) {
      expect(props.get(name), name).toBe(normalize(value));
    }
    expect(colorScheme(system ?? '')).toBe('light');
  });

  it('keeps status colors different between the themes', () => {
    for (const name of ['--gr', '--ye', '--re']) {
      expect(DARK_PALETTE[name]).not.toBe(LIGHT_PALETTE[name]);
      expect(customProperties(dark ?? '').get(name)).not.toBe(customProperties(light ?? '').get(name));
    }
  });
});

// Every CSS module under src, read as text.
const modules: Record<string, string> = Object.fromEntries(
  fs
    .readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.module.css'))
    .sort()
    .map((path) => [`src/${path}`, fs.readFileSync(new URL(path, srcDir), 'utf8')]),
);

const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i;
const HEX_COLOR = /#[0-9a-f]{3,8}\b/i;
const NAMED_COLOR =
  /(?:^|[\s,(])(?:white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|navy|teal|maroon|olive|lime|aqua|cyan|magenta|fuchsia|brown|violet|indigo)(?=$|[\s,);])/i;
const COLOR_PROPERTY =
  /^(?:color|background(?:-color)?|border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|text-decoration(?:-color)?|--[\w-]+)$/i;
// Spacing, radius and type size must come from --spN, --r/--rs/--rp and --fsN.
const TOKEN_ONLY_PROPERTY =
  /^(?:padding(?:-[\w-]+)?|margin(?:-[\w-]+)?|gap|row-gap|column-gap|border(?:-[\w-]+)?-radius|font-size|font)$/i;
const NONZERO_LENGTH = /(?<![\w.-])(?:\d*\.)?\d+(?:px|rem|em|pt|pc|cm|mm|in|ch|ex|vh|vw|vmin|vmax|dvh|svh|lvh)\b/gi;
const PERCENT = /(?<![\w.-])(\d*\.?\d+)%/g;

type Violation = string;

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function scanModule(path: string, source: string): Violation[] {
  const text = stripComments(source);
  const found: Violation[] = [];
  for (const m of text.matchAll(/([\w-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const property = m[1] ?? '';
    const value = m[2] ?? '';
    const where = `${path}:${lineOf(text, m.index)}`;
    if (HEX_COLOR.test(value) || COLOR_FUNCTION.test(value)) {
      found.push(`${where} color literal in ${property}: ${value.trim()}`);
    }
    if (COLOR_PROPERTY.test(property) && NAMED_COLOR.test(value)) {
      found.push(`${where} named color in ${property}: ${value.trim()}`);
    }
    if (TOKEN_ONLY_PROPERTY.test(property)) {
      for (const len of value.matchAll(NONZERO_LENGTH)) {
        if (!/^0*\.?0+[a-z]+$/i.test(len[0])) {
          found.push(`${where} literal length ${len[0]} in ${property}; use a token`);
        }
      }
      for (const pct of value.matchAll(PERCENT)) {
        const isCircle = /radius/i.test(property) && Number(pct[1]) === 50;
        if (!isCircle && Number(pct[1]) !== 0) {
          found.push(`${where} literal ${pct[0]} in ${property}; only 50% radius for circles`);
        }
      }
    }
  }
  return found;
}

describe('CSS modules use tokens only', () => {
  it('finds the modules to scan', () => {
    expect(Object.keys(modules).length).toBeGreaterThan(0);
  });

  it('has no color literals and no literal spacing, radius or font size', () => {
    const violations = Object.entries(modules).flatMap(([path, source]) => scanModule(path, source));
    expect(violations, violations.join('\n')).toEqual([]);
  });

  it('the scanner catches each forbidden form', () => {
    const bad = [
      '.a { color: #fff; }',
      '.a { background: rgb(0 0 0 / 0.5); }',
      '.a { border-color: hsl(10 20% 30%); }',
      '.a { color: white; }',
      '.a { padding: 12px; }',
      '.a { margin: 0 4px; }',
      '.a { gap: 1rem; }',
      '.a { border-radius: 6px; }',
      '.a { border-top-left-radius: 20%; }',
      '.a { font-size: 13px; }',
      '.a { font: 600 14px/1.2 sans-serif; }',
      '.a { --x: #123456; }',
    ];
    for (const src of bad) {
      expect(scanModule('x.module.css', src), src).not.toEqual([]);
    }
  });

  it('the scanner allows tokens, zero, 50% circles and border widths', () => {
    const good = [
      '.a { padding: var(--sp4) var(--sp6); }',
      '.a { padding-bottom: calc(var(--sp6) + env(safe-area-inset-bottom, 0px)); }',
      '.a { margin: 0 auto; }',
      '.a { border-radius: 50%; }',
      '.a { border-radius: var(--rp); }',
      '.a { border: 1px solid var(--line); border-left: 4px solid var(--re); }',
      '.a { color: color-mix(in srgb, var(--re) 55%, var(--line)); }',
      '.a { background: transparent; color: currentColor; }',
      '.a { width: 28px; height: 28px; }',
      '.a:hover { font-size: var(--fs13); }',
      '@media (orientation: landscape) { .a { gap: var(--sp8); } }',
    ];
    for (const src of good) {
      expect(scanModule('x.module.css', src), src).toEqual([]);
    }
  });
});
