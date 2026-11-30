// F10 (#32): a grade dos seis cards do painel se adapta à largura da tela.
// Lê o dashboard.css real e aplica as regras na ordem da cascata, como o
// navegador: a última regra de `.dash-kpis` cuja @media vale para a largura
// define as colunas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = (await readFile(new URL('../src/dashboard.css', import.meta.url), 'utf8'))
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** Regras `{ media, corpo }` do seletor, na ordem do arquivo. */
function regrasDe(seletor, texto) {
  const regras = [];
  let i = 0;
  let media = null;
  let fimMedia = -1;
  while (i < texto.length) {
    if (media && i >= fimMedia) media = null;
    const m = /^@media\s*([^{]+)\{/.exec(texto.slice(i));
    if (m) {
      // Fim do bloco @media: fecha a chave correspondente.
      let nivel = 1;
      let j = i + m[0].length;
      for (; j < texto.length && nivel > 0; j++) {
        if (texto[j] === '{') nivel++;
        else if (texto[j] === '}') nivel--;
      }
      media = m[1].trim();
      fimMedia = j;
      i += m[0].length;
      continue;
    }
    const r = /^([^{}@]+)\{([^{}]*)\}/.exec(texto.slice(i));
    if (r) {
      const seletores = r[1].split(',').map((s) => s.trim());
      if (seletores.includes(seletor)) regras.push({ media, corpo: r[2] });
      i += r[0].length;
      continue;
    }
    i++;
  }
  return regras;
}

function vale(media, largura) {
  if (!media) return true;
  const max = /max-width:\s*(\d+)px/.exec(media);
  const min = /min-width:\s*(\d+)px/.exec(media);
  if (max && largura > Number(max[1])) return false;
  if (min && largura < Number(min[1])) return false;
  return Boolean(max || min);
}

function colunas(largura) {
  let valor = null;
  for (const { media, corpo } of regrasDe('.dash-kpis', css)) {
    const g = /grid-template-columns:\s*([^;]+)/.exec(corpo);
    if (g && vale(media, largura)) valor = g[1].trim();
  }
  assert.ok(valor, `nenhuma grade de .dash-kpis para ${largura}px`);
  const rep = /^repeat\((\d+),/.exec(valor);
  return rep ? Number(rep[1]) : valor.split(/\s+/).length;
}

test('painel: grade dos cards se adapta à largura (3 → 2 → 1 colunas)', () => {
  const esperado = [
    [1920, 3], // monitor grande
    [1440, 3], // notebook grande
    [1280, 3], // limite: ainda 3
    [1279, 2], // a partir daqui 2
    [1100, 2], // notebook pequeno
    [900, 2], // tablet deitado (menu lateral some)
    [768, 2], // tablet em pé
    [521, 2],
    [520, 1], // a partir daqui 1
    [414, 1], // celular grande
    [360, 1], // celular pequeno
  ];
  for (const [largura, n] of esperado) {
    assert.equal(colunas(largura), n, `${largura}px deveria ter ${n} coluna(s)`);
  }
});

test('painel: seis cards fecham linhas completas nas grades de 3 e de 2 colunas', () => {
  for (const largura of [1440, 1100, 360]) {
    assert.equal(6 % colunas(largura), 0, `${largura}px deixaria uma linha incompleta`);
  }
});
