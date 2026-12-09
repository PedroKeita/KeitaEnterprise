// Acesso SOMENTE LEITURA ao código de projetos, para os departamentos de UX e QA revisarem.
// Raízes liberadas: a pasta do próprio Escritório IA e as de settings.projetosPermitidos (em data/empresa.json).
import fs from 'node:fs';
import path from 'node:path';
import { state } from './store.js';

const RAIZ_APP = path.resolve('.');
const IGNORAR = new Set(['node_modules', '.git', 'dist', 'data', 'logs', 'claude-workspace', '_to_delete', 'build', 'bin', 'obj', '.vs', '.idea', 'target']);
const SECRETO = /(^\.env)|(\.(pem|key|pfx|p12|crt|jks|keystore)$)|(^id_rsa)|(secret)|(credential)|(token)/i;
const BINARIO = /\.(png|jpe?g|gif|webp|ico|icns|zip|7z|rar|gz|tar|exe|dll|so|bin|class|jar|woff2?|ttf|otf|mp[34]|wav|mov|pdf|lock|bundle)$/i;
const MAX_ARQUIVO = 60 * 1024;

export function raizesProjetos() {
  const extras = Array.isArray(state.settings.projetosPermitidos) ? state.settings.projetosPermitidos : [];
  return [RAIZ_APP, ...extras.filter((p) => typeof p === 'string' && fs.existsSync(p)).map((p) => path.resolve(p))];
}

function resolver(caminho) {
  const raizes = raizesProjetos();
  const alvo = path.isAbsolute(caminho) ? path.resolve(caminho) : path.resolve(RAIZ_APP, caminho || '.');
  let real;
  try { real = fs.realpathSync(alvo); } catch { throw new Error(`Não existe: ${caminho}`); }
  const raiz = raizes.find((r) => {
    let rr = r; try { rr = fs.realpathSync(r); } catch { /* usa como está */ }
    const rel = path.relative(rr, real);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
  if (!raiz) throw new Error('Esse caminho não está liberado. Raízes liberadas: ' + raizes.join(' | '));
  const partes = path.relative(raiz, real).split(path.sep).filter(Boolean);
  if (partes.some((p) => IGNORAR.has(p) || SECRETO.test(p))) throw new Error('Esse caminho é bloqueado (segredos, dependências ou dados).');
  return { real, raiz };
}

export function listarProjeto(caminho) {
  if (!caminho) return 'Raízes liberadas:\n' + raizesProjetos().map((r) => `- ${r}`).join('\n');
  const { real } = resolver(caminho);
  if (!fs.statSync(real).isDirectory()) return 'Isso é um arquivo; use ler_projeto.';
  const itens = fs.readdirSync(real, { withFileTypes: true })
    .filter((d) => !IGNORAR.has(d.name) && !SECRETO.test(d.name))
    .map((d) => d.isDirectory() ? `📁 ${d.name}/` : `📄 ${d.name} (${Math.round(fs.statSync(path.join(real, d.name)).size / 1024 * 10) / 10} KB)`);
  return itens.length ? itens.join('\n') : '(vazia)';
}

export function lerProjeto(caminho) {
  const { real } = resolver(caminho);
  const st = fs.statSync(real);
  if (st.isDirectory()) return 'Isso é uma pasta; use listar_projeto.';
  if (BINARIO.test(real)) return 'Arquivo binário ou gerado: não é lido.';
  const txt = fs.readFileSync(real, 'utf8');
  const numerado = txt.slice(0, MAX_ARQUIVO).split('\n').map((l, i) => `${i + 1}: ${l}`).join('\n');
  return txt.length > MAX_ARQUIVO ? `${numerado}\n\n[…cortado: arquivo com ${Math.round(txt.length / 1024)} KB, mostrei os primeiros 60 KB]` : numerado;
}
