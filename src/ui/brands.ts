// Brand marks of the AIs and apps Keita connects to (Simple Icons, CC0; the rest in brandsExtra.ts). Used in AI chips, connector cards and
// the first run. A brand without a mark here falls back to its initials.
import { siClaude, siGooglegemini, siGithubcopilot, siOllama, siNotion, siFigma, siGithub, siGoogledrive, siObsidian, siMistralai, siOpenrouter, siDeepseek, siX, siNvidia, siAlibabacloud, siLmstudio } from 'simple-icons';
import { ANTIGRAVITY, EXTRA_BRANDS } from './brandsExtra.ts';

type Icon = { path: string; hex: string; title: string };
const BRANDS: Record<string, Icon> = {
  claude: siClaude, anthropic: siClaude, gemini: siGooglegemini, copilot: siGithubcopilot, ollama: siOllama,
  notion: siNotion, figma: siFigma, github: siGithub, gdrive: siGoogledrive, obsidian: siObsidian,
  mistral: siMistralai, openrouter: siOpenrouter, deepseek: siDeepseek, xai: siX, nvidia: siNvidia, qwen: siAlibabacloud, lmstudio: siLmstudio,
};

/** The brand key for a name or id ("Claude Pro · sonnet", "GitHub Copilot", "figma-desktop", "notion-token"…). */
export function brandOf(nameOrId: string): string | null {
  const n = String(nameOrId ?? '').toLowerCase().replace(/^[^a-z]+/, '');
  const keys = [...Object.keys(BRANDS), ...Object.keys(EXTRA_BRANDS)].sort((a, b) => b.length - a.length);
  if (/copilot/.test(n)) return 'copilot';
  if (/antigravity|^agy\b/.test(n)) return 'antigravity';
  if (/google drive|gdrive/.test(n)) return 'gdrive';
  if (/^x ?ai|grok/.test(n)) return 'xai';
  if (/^local/.test(n)) return 'ollama';
  if (/^lm ?studio/.test(n)) return 'lmstudio';
  return keys.find((k) => n.startsWith(k) || n.split(/[\s(·:-]/)[0] === k) ?? null;
}

/** An inline SVG of the brand mark, or null when there is none. */
export function brandSvg(nameOrId: string, size = 16): string | null {
  const key = brandOf(nameOrId);
  if (key === 'antigravity') return `<img class="brand-mark" width="${size}" height="${size}" src="${ANTIGRAVITY}" alt="">`;
  if (key && EXTRA_BRANDS[key]) return `<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${EXTRA_BRANDS[key]}</svg>`;
  const icon = key ? BRANDS[key] : null;
  if (!icon) return null;
  // very dark marks (GitHub, Notion, X) follow the text color so they stay visible in high contrast
  const dark = parseInt(icon.hex, 16) < 0x333333;
  return `<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path fill="${dark ? 'currentColor' : `#${icon.hex}`}" d="${icon.path}"/></svg>`;
}
