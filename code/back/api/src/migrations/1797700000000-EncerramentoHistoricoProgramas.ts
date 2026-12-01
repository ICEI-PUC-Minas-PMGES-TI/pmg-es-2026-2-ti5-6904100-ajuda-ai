import type { MigrationInterface, QueryRunner } from 'typeorm';

/** F35. Legado registra apenas o que ainda é conhecido, sem inventar versões perdidas. */
export class EncerramentoHistoricoProgramas1797700000000 implements MigrationInterface {
  name = 'EncerramentoHistoricoProgramas1797700000000';

  async up(qr: QueryRunner): Promise<void> {
    const schema = (qr.connection.options as { schema?: string }).schema ?? 'feed';
    const u = `"${schema.replaceAll('"', '""')}"`;
    await qr.query(`ALTER TABLE ${u}."programas" ADD COLUMN "encerrado_em" timestamptz`);
    // O instante original não foi gravado pelo legado. Atualizado_em é a melhor referência disponível.
    await qr.query(`UPDATE ${u}."programas" SET "encerrado_em" = "atualizado_em" WHERE "etapa_atual" = 'encerramento'`);
    await qr.query(`UPDATE ${u}."participacoes" p SET
      "status" = CASE WHEN p."status" = 'em_andamento' THEN 'concluido' ELSE p."status" END,
      "termino_em" = COALESCE(p."termino_em", g."encerrado_em")
      FROM ${u}."programas" g WHERE p."programa" = g."codigo" AND g."etapa_atual" = 'encerramento'`);


  }

  async down(): Promise<void> {
    throw new Error('Rollback recusado: F35 preserva encerramentos e versões históricas. Use uma migration corretiva sem descartar registros.');
  }
}
