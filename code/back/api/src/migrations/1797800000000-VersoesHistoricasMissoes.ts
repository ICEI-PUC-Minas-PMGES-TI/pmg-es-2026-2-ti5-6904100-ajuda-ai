import type { MigrationInterface, QueryRunner } from 'typeorm';
import { SCHEMA_GAMIFICACAO } from '../gamificacao/gamificacao.js';

/** F35: versões imutáveis das missões publicadas e vínculo com cada conclusão. */
export class VersoesHistoricasMissoes1797800000000 implements MigrationInterface {
  name = 'VersoesHistoricasMissoes1797800000000';

  async up(qr: QueryRunner): Promise<void> {
    const g = `"${SCHEMA_GAMIFICACAO}"`;
    await qr.query(`ALTER TABLE ${g}."missoes" ADD COLUMN "versao" integer NOT NULL DEFAULT 1 CHECK ("versao" > 0)`);
    await qr.query(`CREATE TABLE ${g}."missoes_versoes" (
      "missao_id" uuid NOT NULL REFERENCES ${g}."missoes"("id") ON DELETE RESTRICT,
      "versao" integer NOT NULL, "dados" jsonb NOT NULL,
      "registrada_em" timestamptz NOT NULL DEFAULT clock_timestamp(),
      "origem" varchar(20) NOT NULL CHECK ("origem" IN ('migracao', 'publicacao')),
      PRIMARY KEY ("missao_id", "versao"))`);
    await qr.query(`INSERT INTO ${g}."missoes_versoes" ("missao_id", "versao", "dados", "origem")
      SELECT m."id", 1, to_jsonb(m) - 'codigo' - 'codigo_liberado_ate', 'migracao'
      FROM ${g}."missoes" m WHERE m."publicada_em" IS NOT NULL`);
    await qr.query(`CREATE TABLE ${g}."missoes_conclusoes_versoes" (
      "conclusao_id" uuid PRIMARY KEY REFERENCES ${g}."missoes_conclusoes"("id") ON DELETE RESTRICT,
      "missao_id" uuid NOT NULL, "versao" integer NOT NULL,
      "reconstituida" boolean NOT NULL DEFAULT false,
      FOREIGN KEY ("missao_id", "versao") REFERENCES ${g}."missoes_versoes"("missao_id", "versao") ON DELETE RESTRICT)`);
    await qr.query(`INSERT INTO ${g}."missoes_conclusoes_versoes" ("conclusao_id", "missao_id", "versao", "reconstituida")
      SELECT c."id", c."missao_id", 1, true FROM ${g}."missoes_conclusoes" c`);

    await qr.query(`CREATE FUNCTION ${g}."versionar_missao_f35"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          NEW."versao" := OLD."versao";
          IF OLD."publicada_em" IS NOT NULL AND
            (to_jsonb(NEW) - ARRAY['atualizado_em','codigo_liberado_ate','codigo','versao']) IS DISTINCT FROM
            (to_jsonb(OLD) - ARRAY['atualizado_em','codigo_liberado_ate','codigo','versao']) THEN
            NEW."versao" := OLD."versao" + 1;
          END IF;
        ELSE NEW."versao" := 1;
        END IF;
        RETURN NEW;
      END $$`);
    await qr.query(`CREATE FUNCTION ${g}."gravar_versao_missao_f35"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."publicada_em" IS NOT NULL THEN
          INSERT INTO ${g}."missoes_versoes" ("missao_id", "versao", "dados", "origem")
          VALUES (NEW."id", NEW."versao", to_jsonb(NEW) - 'codigo' - 'codigo_liberado_ate', 'publicacao')
          ON CONFLICT DO NOTHING;
        END IF;
        RETURN NEW;
      END $$`);
    await qr.query(`CREATE FUNCTION ${g}."vincular_versao_conclusao_f35"() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE v integer;
      BEGIN
        SELECT "versao" INTO STRICT v FROM ${g}."missoes" WHERE "id" = NEW."missao_id" FOR SHARE;
        INSERT INTO ${g}."missoes_conclusoes_versoes" ("conclusao_id", "missao_id", "versao")
          VALUES (NEW."id", NEW."missao_id", v);
        RETURN NEW;
      END $$`);
    await qr.query(`CREATE TRIGGER "tg_missao_versionar_f35" BEFORE INSERT OR UPDATE ON ${g}."missoes" FOR EACH ROW EXECUTE FUNCTION ${g}."versionar_missao_f35"()`);
    await qr.query(`CREATE TRIGGER "tg_missao_gravar_versao_f35" AFTER INSERT OR UPDATE ON ${g}."missoes" FOR EACH ROW EXECUTE FUNCTION ${g}."gravar_versao_missao_f35"()`);
    await qr.query(`CREATE TRIGGER "tg_conclusao_versao_f35" AFTER INSERT ON ${g}."missoes_conclusoes" FOR EACH ROW EXECUTE FUNCTION ${g}."vincular_versao_conclusao_f35"()`);
    for (const tabela of ['missoes_versoes', 'missoes_conclusoes_versoes'])
      await qr.query(`CREATE TRIGGER "tg_${tabela}_imutavel" BEFORE UPDATE OR DELETE ON ${g}."${tabela}" FOR EACH ROW EXECUTE FUNCTION ${g}."somente_insercao"()`);
  }

  async down(): Promise<void> {
    throw new Error('Rollback recusado: versões de missões e suas conclusões são registros históricos. Use uma migration corretiva sem descartar registros.');
  }
}
