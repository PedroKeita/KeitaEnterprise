// @ts-check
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

export function lerProjeto(caminho, de, ate) {
  const { real } = resolver(caminho);
  const st = fs.statSync(real);
  if (st.isDirectory()) return 'Isso é uma pasta; use listar_projeto.';
  if (BINARIO.test(real)) return 'Arquivo binário ou gerado: não é lido.';
  const linhas = fs.readFileSync(real, 'utf8').split('\n');
  const ini = Math.max(1, Math.floor(Number(de)) || 1);
  const fim = Math.min(linhas.length, Math.floor(Number(ate)) || linhas.length);
  let usado = 0, ultima = ini - 1;
  const out = [];
  for (let i = ini - 1; i < fim; i++) {
    const l = `${i + 1}: ${linhas[i]}`;
    if (usado + l.length > MAX_ARQUIVO) break;
    usado += l.length + 1; out.push(l); ultima = i + 1;
  }
  const rodape = ultima < linhas.length ? `\n\n[arquivo com ${linhas.length} linhas; mostrei ${ini} a ${ultima}. Para ver mais, chame ler_projeto de novo com de=${ultima + 1} e ate=...]` : '';
  return out.join('\n') + rodape;
}

/** Procura um texto (sem diferenciar maiúsculas) nos arquivos de código e devolve arquivo:linha. */
export function buscarProjeto(texto, caminho) {
  const termo = String(texto ?? '').trim().toLowerCase();
  if (termo.length < 2) return 'Informe um texto com pelo menos 2 caracteres.';
  const { real } = resolver(caminho || '.');
  const achados = [];
  const andar = (dir) => {
    let itens;
    try { itens = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // QA: pasta sem permissão não derruba a busca
    for (const d of itens) {
      if (achados.length >= 60) return;
      if (IGNORAR.has(d.name) || SECRETO.test(d.name)) continue;
      const f = path.join(dir, d.name);
      if (d.isDirectory()) { andar(f); continue; }
      if (BINARIO.test(d.name)) continue;
      let st; try { st = fs.statSync(f); } catch { continue; }
      if (st.size > 400 * 1024) continue;
      let linhas;
      try { linhas = fs.readFileSync(f, 'utf8').split('\n'); } catch { continue; } // arquivo travado: pula
      for (let i = 0; i < linhas.length && achados.length < 60; i++) {
        if (linhas[i].toLowerCase().includes(termo)) achados.push(`${path.relative(RAIZ_APP, f).split(path.sep).join('/')}:${i + 1}: ${linhas[i].trim().slice(0, 160)}`);
      }
    }
  };
  if (fs.statSync(real).isDirectory()) andar(real);
  else { const linhas = fs.readFileSync(real, 'utf8').split('\n'); linhas.forEach((l, i) => { if (l.toLowerCase().includes(termo)) achados.push(`${i + 1}: ${l.trim().slice(0, 160)}`); }); }
  return achados.length ? achados.join('\n') + (achados.length >= 60 ? '\n[…mostrei só os 60 primeiros]' : '') : 'Nada encontrado.';
}
