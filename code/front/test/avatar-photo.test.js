import assert from 'node:assert/strict';
import test from 'node:test';
import { criarControleFotoPerfil } from '../src/auth/avatarFoto.js';

test('upload and removal update the shared avatar while stale fetches are ignored', () => {
  let exibida = 'foto-antiga';
  const controle = criarControleFotoPerfil((url) => {
    exibida = url;
  });
  const consultaInicial = controle.iniciarConsulta();

  controle.atualizar('foto-enviada');
  assert.equal(exibida, 'foto-enviada');
  assert.equal(
    controle.atualizarSeAtual(consultaInicial, 'foto-desatualizada'),
    false,
  );
  assert.equal(exibida, 'foto-enviada');

  controle.atualizar(null);
  assert.equal(exibida, null);
});
